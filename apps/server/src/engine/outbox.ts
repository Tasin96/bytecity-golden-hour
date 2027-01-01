import crypto from "node:crypto";
import type { BankId, CityActionRequest } from "@golden-hour/shared";
import { ByteCityClient, CityApiError } from "../city/client.js";
import type { DbPool } from "../db/pool.js";
import { logger } from "../records/logger.js";
import { appendCaseTimeline } from "./caseStore.js";

export interface OutboxSubmissionResult {
  outcome: "submitted" | "rejected" | "unknown" | "skipped_duplicate";
  actionUid: string;
  cityActionId?: string;
  readyAt?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface OutboxActionRow {
  actionUid: string;
  runUid: string;
  caseUid: string;
  bankId: string | null;
  actionType: string;
  idempotencyKey: string;
  requestPayload: CityActionRequest;
  status: "pending" | "submitted" | "completed" | "rejected" | "unknown" | "failed";
  cityActionId: string | null;
  readyAt: string | null;
  resultPayload: unknown;
  errorCode: string | null;
  updatedAt?: string;
}

export async function listCaseOutboxActions(
  pool: DbPool,
  caseUid: string
): Promise<OutboxActionRow[]> {
  const res = await pool.query<{
    action_uid: string;
    run_uid: string;
    case_uid: string;
    bank_id: string | null;
    action_type: string;
    idempotency_key: string;
    request_payload: CityActionRequest;
    status: OutboxActionRow["status"];
    city_action_id: string | null;
    ready_at: Date | null;
    result_payload: unknown;
    error_code: string | null;
    updated_at: Date;
  }>(
    `SELECT action_uid, run_uid, case_uid, bank_id, action_type, idempotency_key,
            request_payload, status, city_action_id, ready_at, result_payload, error_code, updated_at
     FROM outbox_actions
     WHERE case_uid = $1
     ORDER BY created_at ASC`,
    [caseUid]
  );
  return res.rows.map((r) => ({
    actionUid: r.action_uid,
    runUid: r.run_uid,
    caseUid: r.case_uid,
    bankId: r.bank_id,
    actionType: r.action_type,
    idempotencyKey: r.idempotency_key,
    requestPayload: r.request_payload,
    status: r.status,
    cityActionId: r.city_action_id,
    readyAt: r.ready_at ? r.ready_at.toISOString() : null,
    resultPayload: r.result_payload,
    errorCode: r.error_code,
    updatedAt: r.updated_at.toISOString(),
  }));
}

export async function findOutboxByCityActionId(
  pool: DbPool,
  runUid: string,
  cityActionId: string
): Promise<OutboxActionRow | null> {
  const res = await pool.query<{
    action_uid: string;
    run_uid: string;
    case_uid: string;
    bank_id: string | null;
    action_type: string;
    idempotency_key: string;
    request_payload: CityActionRequest;
    status: OutboxActionRow["status"];
    city_action_id: string | null;
    ready_at: Date | null;
    result_payload: unknown;
    error_code: string | null;
  }>(
    `SELECT action_uid, run_uid, case_uid, bank_id, action_type, idempotency_key,
            request_payload, status, city_action_id, ready_at, result_payload, error_code
     FROM outbox_actions
     WHERE run_uid = $1 AND city_action_id = $2
     LIMIT 1`,
    [runUid, cityActionId]
  );
  const r = res.rows[0];
  if (!r) return null;
  return {
    actionUid: r.action_uid,
    runUid: r.run_uid,
    caseUid: r.case_uid,
    bankId: r.bank_id,
    actionType: r.action_type,
    idempotencyKey: r.idempotency_key,
    requestPayload: r.request_payload,
    status: r.status,
    cityActionId: r.city_action_id,
    readyAt: r.ready_at ? r.ready_at.toISOString() : null,
    resultPayload: r.result_payload,
    errorCode: r.error_code,
  };
}

export async function markOutboxCompleted(
  pool: DbPool,
  actionUid: string,
  resultPayload: unknown
): Promise<void> {
  await pool.query(
    `UPDATE outbox_actions
     SET status = 'completed',
         result_payload = $2::jsonb,
         updated_at = now()
     WHERE action_uid = $1`,
    [actionUid, JSON.stringify(resultPayload)]
  );
}

export async function markOutboxRejected(
  pool: DbPool,
  actionUid: string,
  errorCode: string,
  errorMessage: string,
  resultPayload: unknown
): Promise<void> {
  await pool.query(
    `UPDATE outbox_actions
     SET status = 'rejected',
         error_code = $2,
         error_message = $3,
         result_payload = $4::jsonb,
         updated_at = now()
     WHERE action_uid = $1`,
    [actionUid, errorCode, errorMessage.slice(0, 500), JSON.stringify(resultPayload)]
  );
}

/**
 * Reconciles `unknown` outbox actions (from 504 BANK_TIMEOUT where no action_id returned)
 * by retrying the SAME Idempotency-Key and checking GET /runs/{run}/actions/{action_id}
 * for both newly recovered actions and overdue `submitted` actions whose ACTION_RESULT may have fired early.
 */
export async function reconcileUnknownActions(params: {
  pool: DbPool;
  cityClient: ByteCityClient;
  runUid: string;
  cityRunId: string;
  caseUid: string;
  cityCaseId: string;
  staleSubmittedMs?: number;
  onResultRecovered?: (
    outbox: OutboxActionRow,
    cityActionId: string,
    result: unknown
  ) => Promise<void>;
}): Promise<number> {
  const {
    pool,
    cityClient,
    runUid,
    cityRunId,
    caseUid,
    cityCaseId,
    staleSubmittedMs = 15_000,
    onResultRecovered,
  } = params;
  const res = await pool.query<{
    action_uid: string;
    run_uid: string;
    case_uid: string;
    bank_id: string | null;
    action_type: string;
    idempotency_key: string;
    request_payload: CityActionRequest;
    status: OutboxActionRow["status"];
    city_action_id: string | null;
    ready_at: Date | null;
    result_payload: unknown;
    error_code: string | null;
    updated_at: Date;
  }>(
    `SELECT action_uid, run_uid, case_uid, bank_id, action_type, idempotency_key,
            request_payload, status, city_action_id, ready_at, result_payload, error_code, updated_at
     FROM outbox_actions
     WHERE case_uid = $1 AND status IN ('unknown', 'submitted')
     ORDER BY created_at ASC`,
    [caseUid]
  );

  let reconciled = 0;
  for (const raw of res.rows) {
    const row: OutboxActionRow = {
      actionUid: raw.action_uid,
      runUid: raw.run_uid,
      caseUid: raw.case_uid,
      bankId: raw.bank_id,
      actionType: raw.action_type,
      idempotencyKey: raw.idempotency_key,
      requestPayload: raw.request_payload,
      status: raw.status,
      cityActionId: raw.city_action_id,
      readyAt: raw.ready_at ? raw.ready_at.toISOString() : null,
      resultPayload: raw.result_payload,
      errorCode: raw.error_code,
      updatedAt: raw.updated_at.toISOString(),
    };

    if (row.status === "submitted") {
      if (!row.cityActionId) continue;
      const ageMs = Date.now() - raw.updated_at.getTime();
      if (ageMs < staleSubmittedMs) continue;
      try {
        const state = await cityClient.getAction(cityRunId, row.cityActionId);
        if (state.result !== null && state.result !== undefined) {
          if (onResultRecovered) {
            await onResultRecovered(row, row.cityActionId, state.result);
          } else {
            await markOutboxCompleted(pool, row.actionUid, state.result);
          }
          reconciled += 1;
        }
      } catch (err) {
        logger.warn("outbox", "Stale submitted action check failed", {
          actionUid: row.actionUid,
          cityActionId: row.cityActionId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      continue;
    }

    try {
      const ack = await cityClient.startAction(cityRunId, cityCaseId, row.requestPayload, {
        idempotencyKey: row.idempotencyKey,
        bankHint: row.bankId ?? undefined,
      });
      await pool.query(
        `UPDATE outbox_actions
         SET status = 'submitted',
             city_action_id = $2,
             ready_at = $3,
             error_code = NULL,
             error_message = NULL,
             response_payload = $4::jsonb,
             updated_at = now()
         WHERE action_uid = $1`,
        [row.actionUid, ack.action_id, ack.ready_at, JSON.stringify(ack)]
      );
      await appendCaseTimeline(pool, {
        runUid,
        caseUid,
        stepType: "RECONCILE_UNKNOWN_ACTION",
        input: { actionUid: row.actionUid, actionType: row.actionType },
        result: ack,
        status: "submitted",
      });

      const updatedRow: OutboxActionRow = {
        ...row,
        status: "submitted",
        cityActionId: ack.action_id,
        readyAt: ack.ready_at,
        errorCode: null,
      };
      try {
        const state = await cityClient.getAction(cityRunId, ack.action_id);
        if (state.result !== null && state.result !== undefined) {
          if (onResultRecovered) {
            await onResultRecovered(updatedRow, ack.action_id, state.result);
          } else {
            await markOutboxCompleted(pool, row.actionUid, state.result);
          }
        }
      } catch (pollErr) {
        logger.warn("outbox", "Post-reconcile getAction check failed", {
          actionUid: row.actionUid,
          cityActionId: ack.action_id,
          error: pollErr instanceof Error ? pollErr.message : String(pollErr),
        });
      }

      reconciled += 1;
    } catch (err) {
      if (err instanceof CityApiError && err.statusCode >= 400 && err.statusCode < 500 && err.statusCode !== 429) {
        await pool.query(
          `UPDATE outbox_actions
           SET status = 'rejected', error_code = $2, error_message = $3, updated_at = now()
           WHERE action_uid = $1`,
          [row.actionUid, err.errorCode, err.message]
        );
        reconciled += 1;
      } else {
        logger.warn("outbox", "Reconciliation attempt still unclear", {
          actionUid: row.actionUid,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }
  return reconciled;
}

/**
 * Persists an outbox entry BEFORE submitting to Byte City API so crashes or timeouts
 * never leave untracked freezes or duplicate requests.
 */
export async function submitCaseAction(params: {
  pool: DbPool;
  cityClient: ByteCityClient;
  runUid: string;
  cityRunId: string;
  caseUid: string;
  cityCaseId: string;
  bankId?: BankId | null;
  action: CityActionRequest;
  cityTime?: string | null;
}): Promise<OutboxSubmissionResult> {
  const { pool, cityClient, runUid, cityRunId, caseUid, cityCaseId, bankId = null, action, cityTime = null } =
    params;

  // Prevent issuing duplicate live requests of identical shape while already in-flight or unknown
  const existing = await pool.query<{ action_uid: string; status: string }>(
    `SELECT action_uid, status FROM outbox_actions
     WHERE case_uid = $1 AND action_type = $2
       AND request_payload = $3::jsonb
       AND status IN ('pending', 'submitted', 'unknown')
     LIMIT 1`,
    [caseUid, action.type, JSON.stringify(action)]
  );
  if (existing.rows[0]) {
    return {
      outcome: "skipped_duplicate",
      actionUid: existing.rows[0].action_uid,
    };
  }

  const actionUid = crypto.randomUUID();
  const idempotencyKey = crypto.randomUUID();

  await pool.query(
    `INSERT INTO outbox_actions
       (action_uid, run_uid, case_uid, bank_id, action_type, idempotency_key, request_payload, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'pending')`,
    [actionUid, runUid, caseUid, bankId, action.type, idempotencyKey, JSON.stringify(action)]
  );

  try {
    const ack = await cityClient.startAction(cityRunId, cityCaseId, action, {
      idempotencyKey,
      bankHint: bankId ?? undefined,
    });

    await pool.query(
      `UPDATE outbox_actions
       SET status = 'submitted',
           city_action_id = $2,
           ready_at = $3,
           response_payload = $4::jsonb,
           updated_at = now()
       WHERE action_uid = $1`,
      [actionUid, ack.action_id, ack.ready_at, JSON.stringify(ack)]
    );

    await appendCaseTimeline(pool, {
      runUid,
      caseUid,
      stepType: `ACTION_${action.type}`,
      cityTime,
      input: action,
      result: ack,
      status: "submitted",
    });

    return {
      outcome: "submitted",
      actionUid,
      cityActionId: ack.action_id,
      readyAt: ack.ready_at,
    };
  } catch (err) {
    if (err instanceof CityApiError) {
      // 504 BANK_TIMEOUT: request may or may not have succeeded, AND returns NO action_id
      if (err.statusCode === 504 || err.errorCode === "BANK_TIMEOUT") {
        await pool.query(
          `UPDATE outbox_actions
           SET status = 'unknown', error_code = $2, error_message = $3, updated_at = now()
           WHERE action_uid = $1`,
          [actionUid, err.errorCode, err.message]
        );
        await appendCaseTimeline(pool, {
          runUid,
          caseUid,
          stepType: `ACTION_${action.type}`,
          cityTime,
          input: action,
          result: { error: err.errorCode, message: err.message },
          status: "unknown",
        });
        return {
          outcome: "unknown",
          actionUid,
          errorCode: err.errorCode,
          errorMessage: err.message,
        };
      }

      if (err.statusCode === 503 || err.errorCode === "BANK_UNAVAILABLE" || err.errorCode === "CIRCUIT_OPEN") {
        await pool.query(
          `UPDATE outbox_actions
           SET status = 'failed', error_code = $2, error_message = $3, updated_at = now()
           WHERE action_uid = $1`,
          [actionUid, err.errorCode, err.message]
        );
        throw err;
      }

      await pool.query(
        `UPDATE outbox_actions
         SET status = 'rejected', error_code = $2, error_message = $3, updated_at = now()
         WHERE action_uid = $1`,
        [actionUid, err.errorCode, err.message]
      );
      await appendCaseTimeline(pool, {
        runUid,
        caseUid,
        stepType: `ACTION_${action.type}`,
        cityTime,
        input: action,
        result: { error: err.errorCode, message: err.message },
        status: "rejected",
      });
      return {
        outcome: "rejected",
        actionUid,
        errorCode: err.errorCode,
        errorMessage: err.message,
      };
    }

    await pool.query(
      `UPDATE outbox_actions
       SET status = 'failed', error_code = 'UNEXPECTED', error_message = $2, updated_at = now()
       WHERE action_uid = $1`,
      [actionUid, err instanceof Error ? err.message : String(err)]
    );
    throw err;
  }
}
