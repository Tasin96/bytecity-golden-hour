import { describe, expect, it, vi } from "vitest";
import { CityApiError, type ByteCityClient } from "../city/client.js";
import type { DbPool } from "../db/pool.js";
import { markOutboxRejected, reconcileUnknownActions, submitCaseAction } from "./outbox.js";

describe("outbox idempotent 504 timeout reconciliation", () => {
  it("records unknown on 504 BANK_TIMEOUT and recovers completed action via same Idempotency-Key + getAction", async () => {
    const outboxRows: Array<{
      action_uid: string;
      run_uid: string;
      case_uid: string;
      bank_id: string | null;
      action_type: string;
      idempotency_key: string;
      request_payload: unknown;
      status: string;
      city_action_id: string | null;
      ready_at: Date | null;
      response_payload: unknown;
      result_payload: unknown;
      error_code: string | null;
      error_message: string | null;
      updated_at: Date;
    }> = [];

    const mockPool = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (sql.includes("COALESCE(MAX(step_seq), 0) + 1")) {
            return { rows: [{ seq: 1 }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
        release: vi.fn(),
      })),
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes("FROM outbox_actions") && sql.includes("status IN ('pending', 'submitted', 'unknown')")) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("INSERT INTO outbox_actions")) {
          outboxRows.push({
            action_uid: params[0] as string,
            run_uid: params[1] as string,
            case_uid: params[2] as string,
            bank_id: (params[3] as string | null) ?? null,
            action_type: params[4] as string,
            idempotency_key: params[5] as string,
            request_payload: JSON.parse(params[6] as string),
            status: "pending",
            city_action_id: null,
            ready_at: null,
            response_payload: null,
            result_payload: null,
            error_code: null,
            error_message: null,
            updated_at: new Date(),
          });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("SET status = 'unknown'")) {
          const row = outboxRows.find((r) => r.action_uid === params[0]);
          if (row) {
            row.status = "unknown";
            row.error_code = params[1] as string;
            row.error_message = params[2] as string;
          }
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("WHERE case_uid = $1 AND status IN ('unknown', 'submitted')")) {
          return {
            rows: outboxRows.filter(
              (r) => r.case_uid === params[0] && (r.status === "unknown" || r.status === "submitted")
            ),
            rowCount: 1,
          };
        }
        if (sql.includes("SET status = 'submitted'")) {
          const row = outboxRows.find((r) => r.action_uid === params[0]);
          if (row) {
            row.status = "submitted";
            row.city_action_id = params[1] as string;
            row.ready_at = new Date(params[2] as string);
            row.error_code = null;
          }
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as DbPool;

    const seenKeys: string[] = [];
    let attempt = 0;
    const mockClient = {
      startAction: vi.fn(async (_run, _caseId, _action, opts) => {
        seenKeys.push(opts.idempotencyKey);
        attempt += 1;
        if (attempt === 1) {
          throw new CityApiError(504, "BANK_TIMEOUT", "timeout");
        }
        return { action_id: "ACT-99", ready_at: "2027-01-01T23:30:00+06:00" };
      }),
      getAction: vi.fn(async () => ({
        action_id: "ACT-99",
        case_id: "K-2",
        type: "REQUEST_FREEZE",
        started_at: "2027-01-01T23:28:25+06:00",
        ready_at: "2027-01-01T23:29:00+06:00",
        result: { status: "ACCEPTED", freeze_id: "FZ-1", kind: "PERMANENT" },
      })),
    } as unknown as ByteCityClient;

    const first = await submitCaseAction({
      pool: mockPool,
      cityClient: mockClient,
      runUid: "run-1",
      cityRunId: "R-7",
      caseUid: "case-1",
      cityCaseId: "K-2",
      bankId: "OHB",
      action: {
        type: "REQUEST_FREEZE",
        account_id: "OH-8056",
        amount: 25000,
        basis: "OH-M05",
        evidence: ["TX-1", "OH-8056"],
      },
    });
    expect(first.outcome).toBe("unknown");
    expect(outboxRows[0]?.status).toBe("unknown");

    const recovered: Array<{ cityActionId: string; result: unknown }> = [];
    const reconciled = await reconcileUnknownActions({
      pool: mockPool,
      cityClient: mockClient,
      runUid: "run-1",
      cityRunId: "R-7",
      caseUid: "case-1",
      cityCaseId: "K-2",
      onResultRecovered: async (_outbox, cityActionId, result) => {
        recovered.push({ cityActionId, result });
      },
    });

    expect(reconciled).toBe(1);
    expect(seenKeys).toHaveLength(2);
    expect(seenKeys[0]).toBe(seenKeys[1]);
    expect(recovered).toEqual([
      {
        cityActionId: "ACT-99",
        result: { status: "ACCEPTED", freeze_id: "FZ-1", kind: "PERMANENT" },
      },
    ]);
  });

  it("marks outbox actions as rejected with error_code when async rejection payload is stored", async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const mockPool = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        return { rows: [], rowCount: 1 };
      }),
    } as unknown as DbPool;

    await markOutboxRejected(mockPool, "act-uid-1", "POLICE_REPORT_REQUIRED", "Missing GD", {
      status: "REJECTED",
      reason: "POLICE_REPORT_REQUIRED",
    });

    expect(queries).toHaveLength(1);
    expect(queries[0]!.sql).toContain("status = 'rejected'");
    expect(queries[0]!.params[1]).toBe("POLICE_REPORT_REQUIRED");
  });
});
