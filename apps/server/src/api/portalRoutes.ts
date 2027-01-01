import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { BankIdSchema, inferBankFromAccountId, type BankId } from "@golden-hour/shared";
import { z } from "zod";
import {
  ForbiddenPortalAccessError,
  assertPortalViewerAllowed,
  maskAccountForOtherBank,
  projectCaseForViewer,
  type PortalViewer,
  type RawCaseRecordForProjection,
} from "../auth/isolation.js";
import {
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  type SessionPayload,
} from "../auth/security.js";
import type { ByteCityClient } from "../city/client.js";
import type { DbPool } from "../db/pool.js";
import {
  appendCaseTimeline,
  findFreezeByCityId,
  getCaseByUid,
  updateCaseFields,
} from "../engine/caseStore.js";
import { submitCaseAction } from "../engine/outbox.js";
import { VERDICT_THRESHOLDS } from "../decide/thresholds.js";
import type { LlmProvider } from "../llm/provider.js";
import { logger, maskPhoneNumbers, sanitizeForLog } from "../records/logger.js";
import { validateBankNoticeSafe } from "../rules/notices.js";
import { syncCityDocuments } from "../rules/sync.js";

const SESSION_COOKIE = "gh_session";

export interface PortalRouteOptions {
  pool: DbPool;
  sessionSecret: string;
  cityClient?: ByteCityClient;
  llmProvider?: LlmProvider | null;
}

interface AuthedRequestContext {
  userId: string;
  email: string;
  displayName: string;
  viewer: PortalViewer;
}

async function resolveAuthContext(
  request: FastifyRequest,
  pool: DbPool,
  sessionSecret: string
): Promise<AuthedRequestContext | null> {
  const token = request.cookies?.[SESSION_COOKIE];
  if (!token) return null;
  const payload: SessionPayload | null = verifySessionToken(token, sessionSecret);
  if (!payload) return null;

  const userRes = await pool.query<{
    user_id: string;
    email: string;
    role: "admin" | "bank_officer";
    bank_id: BankId | null;
    display_name: string;
    bank_status: "pending" | "approved" | "suspended" | null;
  }>(
    `SELECT u.user_id, u.email, u.role, u.bank_id, u.display_name, b.status AS bank_status
     FROM portal_users u
     LEFT JOIN portal_banks b ON b.bank_id = u.bank_id
     WHERE u.user_id = $1`,
    [payload.userId]
  );
  const row = userRes.rows[0];
  if (!row) return null;

  return {
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name,
    viewer: {
      role: row.role,
      bankId: row.bank_id,
      bankStatus: row.bank_status ?? "approved",
    },
  };
}

function handleAuthError(
  reply: FastifyReply,
  err: unknown,
  viewer?: PortalViewer
): FastifyReply {
  if (err instanceof ForbiddenPortalAccessError) {
    const errorCode =
      viewer?.bankStatus === "pending"
        ? "BANK_PENDING"
        : viewer?.bankStatus === "suspended"
          ? "BANK_SUSPENDED"
          : "FORBIDDEN";
    return reply.status(403).send({
      error: errorCode,
      bankStatus: viewer?.bankStatus ?? null,
      bankId: viewer?.bankId ?? null,
      message: err.message,
    });
  }
  throw err;
}

const CODE_WEIGHT_MAP: Record<string, number> = {
  FAST_FORWARD_5M: VERDICT_THRESHOLDS.weights.fastForwardWithin5Min,
  FAST_FORWARD_15M: VERDICT_THRESHOLDS.weights.fastForwardWithin15Min,
  FAST_FORWARD_30M: VERDICT_THRESHOLDS.weights.fastForwardWithin30Min,
  HIGH_FORWARD_RATIO: VERDICT_THRESHOLDS.weights.highForwardRatio80Pct,
  MODERATE_FORWARD_RATIO: VERDICT_THRESHOLDS.weights.highForwardRatio50Pct,
  MULTIPLE_VICTIMS: VERDICT_THRESHOLDS.weights.multipleVictimsBonusPerVictim,
  NEW_OR_DORMANT: VERDICT_THRESHOLDS.weights.newOrDormantAccount,
  CASH_OUT_BEHAVIOUR: VERDICT_THRESHOLDS.weights.cashOutBehaviour,
  STORY_MATCHES: VERDICT_THRESHOLDS.weights.storyMatchesRecords,
  LONG_NORMAL_HISTORY: VERDICT_THRESHOLDS.weights.longNormalHistory,
  SIMILAR_PAST_PAYMENTS: VERDICT_THRESHOLDS.weights.similarPastPayments,
  MERCHANT_PATTERN: VERDICT_THRESHOLDS.weights.merchantPattern,
  PLAUSIBLE_TRADE: VERDICT_THRESHOLDS.weights.plausibleTrade,
  STORY_CONTRADICTS: VERDICT_THRESHOLDS.weights.storyContradictsRecords,
  COMMERCIAL_DISPUTE: VERDICT_THRESHOLDS.weights.commercialDisputeNotTheft,
};

function inferWeightForReasonCode(code: string, explanation: string): number {
  if (code in CODE_WEIGHT_MAP) return CODE_WEIGHT_MAP[code]!;
  if (code === "STATEMENT_CHECK") {
    return explanation.includes("true") ? -25 : 25;
  }
  if (code.startsWith("OFFICER_CORRECTION_")) {
    return /down|wrong/i.test(explanation)
      ? VERDICT_THRESHOLDS.weights.officerPriorWrongFreezePenalty
      : VERDICT_THRESHOLDS.weights.officerPriorFraudPenalty;
  }
  return 10;
}

function normalizeDecisionReasons(raw: unknown): Array<{ code: string; weight: number; explanation: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ code: string; weight: number; explanation: string }> = [];
  for (const item of raw) {
    if (item && typeof item === "object" && "code" in item && "explanation" in item) {
      const obj = item as { code?: unknown; weight?: unknown; explanation?: unknown };
      const code = String(obj.code ?? "SIGNAL");
      const explanation = maskPhoneNumbers(String(obj.explanation ?? ""));
      const weight =
        typeof obj.weight === "number" ? obj.weight : inferWeightForReasonCode(code, explanation);
      out.push({ code, weight, explanation });
    } else if (typeof item === "string") {
      const idx = item.indexOf(":");
      const code = idx > 0 ? item.slice(0, idx).trim() : "SIGNAL";
      const explanation = maskPhoneNumbers(idx > 0 ? item.slice(idx + 1).trim() : item);
      out.push({
        code,
        weight: inferWeightForReasonCode(code, explanation),
        explanation,
      });
    }
  }
  return out;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DUMMY_PASSWORD_HASH = "$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";

async function isBankInvolvedInCase(
  pool: DbPool,
  caseUid: string,
  bankId: BankId
): Promise<{ exists: boolean; involved: boolean }> {
  const res = await pool.query<{ involved: boolean }>(
    `SELECT (c.origin_bank_id = $2
             OR EXISTS (SELECT 1 FROM case_account_ledger l WHERE l.case_uid = c.case_uid AND l.bank_id = $2)
             OR EXISTS (SELECT 1 FROM case_transfers t WHERE t.case_uid = c.case_uid AND (t.from_bank = $2 OR t.to_bank = $2))) AS involved
     FROM cases c
     WHERE c.case_uid = $1`,
    [caseUid, bankId]
  );
  if (!res.rows[0]) {
    return { exists: false, involved: false };
  }
  return { exists: true, involved: res.rows[0].involved };
}

function safeDownloadFilename(rawId: string): string {
  return rawId.replace(/[^A-Za-z0-9._-]/g, "_") || "file";
}

async function resolveSelectedRunUid(pool: DbPool, requestedRunUid?: string): Promise<string | null> {
  if (requestedRunUid && UUID_RE.test(requestedRunUid)) {
    return requestedRunUid;
  }
  const latest = await pool.query<{ run_uid: string }>(
    `SELECT run_uid FROM runs ORDER BY created_at DESC LIMIT 1`
  );
  return latest.rows[0]?.run_uid ?? null;
}

function mapUnknownToBankText(
  value: unknown,
  viewerBank: BankId | null,
  isAdmin: boolean,
  restrictedBank?: BankId | null
): unknown {
  const sanitized = sanitizeForLog(value);
  if (sanitized && typeof sanitized === "object" && !Array.isArray(sanitized)) {
    const obj = sanitized as Record<string, unknown>;
    if ("token" in obj && typeof obj.token === "string") {
      obj.token = "[REDACTED]";
    }
  }
  if (isAdmin || !viewerBank) return sanitized;
  if (typeof sanitized === "string") {
    return maskPhoneNumbers(sanitized);
  }
  if (Array.isArray(sanitized)) {
    return sanitized.map((item) => mapUnknownToBankText(item, viewerBank, isAdmin, restrictedBank));
  }
  if (sanitized && typeof sanitized === "object") {
    const obj = sanitized as Record<string, unknown>;
    const stepBankRaw =
      typeof obj.bank === "string"
        ? obj.bank
        : typeof obj.bankId === "string"
          ? obj.bankId
          : typeof obj.account_id === "string"
            ? inferBankFromAccountId(obj.account_id)
            : restrictedBank ?? null;
    if (
      stepBankRaw &&
      BankIdSchema.safeParse(stepBankRaw).success &&
      stepBankRaw !== viewerBank &&
      ("action_id" in obj ||
        "freeze_id" in obj ||
        "basis" in obj ||
        "reason" in obj ||
        "message_id" in obj ||
        "message_to_caller" in obj ||
        "report_to_bank" in obj ||
        "extractedClaim" in obj)
    ) {
      return {
        restricted: true,
        restrictedToBank: stepBankRaw,
        account_id: typeof obj.account_id === "string" ? maskAccountForOtherBank(obj.account_id) : undefined,
        amount: typeof obj.amount === "number" ? obj.amount : undefined,
      };
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (
        (k === "account_id" ||
          k === "accountId" ||
          k === "from_account" ||
          k === "fromAccount" ||
          k === "to_account" ||
          k === "toAccount") &&
        typeof v === "string"
      ) {
        const b = inferBankFromAccountId(v);
        out[k] = b && b !== viewerBank ? maskAccountForOtherBank(v) : v;
      } else if (
        (k === "message_to_caller" || k === "report_to_bank" || k === "extractedClaim" || k === "text") &&
        restrictedBank &&
        restrictedBank !== viewerBank
      ) {
        out[k] = `[Restricted to ${restrictedBank}]`;
      } else {
        out[k] = mapUnknownToBankText(v, viewerBank, isAdmin, restrictedBank);
      }
    }
    return out;
  }
  return sanitized;
}

export async function registerPortalRoutes(
  app: FastifyInstance,
  options: PortalRouteOptions
): Promise<void> {
  const { pool, sessionSecret } = options;

  const requireViewer = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<AuthedRequestContext | null> => {
    const auth = await resolveAuthContext(request, pool, sessionSecret);
    if (!auth) {
      await reply.status(401).send({ error: "UNAUTHENTICATED", message: "Please sign in first." });
      return null;
    }
    try {
      assertPortalViewerAllowed(auth.viewer);
      return auth;
    } catch (err) {
      handleAuthError(reply, err, auth.viewer);
      return null;
    }
  };

  const requireAdmin = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<AuthedRequestContext | null> => {
    const auth = await requireViewer(request, reply);
    if (!auth) return null;
    if (auth.viewer.role !== "admin") {
      await reply.status(403).send({ error: "FORBIDDEN", message: "Admin privileges required." });
      return null;
    }
    return auth;
  };

  app.post("/api/auth/login", async (request, reply) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(1),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "INVALID_BODY", message: "Email and password required." });
    }

    const res = await pool.query<{
      user_id: string;
      email: string;
      password_hash: string;
      role: "admin" | "bank_officer";
      bank_id: BankId | null;
      display_name: string;
      bank_status: "pending" | "approved" | "suspended" | null;
    }>(
      `SELECT u.user_id, u.email, u.password_hash, u.role, u.bank_id, u.display_name, b.status AS bank_status
       FROM portal_users u
       LEFT JOIN portal_banks b ON b.bank_id = u.bank_id
       WHERE lower(u.email) = lower($1)`,
      [parsed.data.email]
    );

    const user = res.rows[0];
    if (!user) {
      await verifyPassword(parsed.data.password, DUMMY_PASSWORD_HASH);
      return reply.status(401).send({ error: "INVALID_CREDENTIALS", message: "Invalid email or password." });
    }
    if (!(await verifyPassword(parsed.data.password, user.password_hash))) {
      return reply.status(401).send({ error: "INVALID_CREDENTIALS", message: "Invalid email or password." });
    }

    const viewer: PortalViewer = {
      role: user.role,
      bankId: user.bank_id,
      bankStatus: user.bank_status ?? "approved",
    };
    try {
      assertPortalViewerAllowed(viewer);
    } catch (err) {
      return handleAuthError(reply, err, viewer);
    }

    const token = signSessionToken(
      {
        userId: user.user_id,
        email: user.email,
        role: user.role,
        bankId: user.bank_id,
        exp: Date.now() + 24 * 60 * 60 * 1000,
      },
      sessionSecret
    );

    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: request.protocol === "https",
      path: "/",
      maxAge: 24 * 60 * 60,
    });

    return reply.status(200).send({
      user: {
        userId: user.user_id,
        email: user.email,
        role: user.role,
        bankId: user.bank_id,
        bankStatus: viewer.bankStatus,
        displayName: user.display_name,
      },
    });
  });

  app.post("/api/auth/register-bank", async (request, reply) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(8),
      bankId: BankIdSchema,
      displayName: z.string().trim().min(2).max(80),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "INVALID_BODY", issues: parsed.error.issues });
    }

    const existing = await pool.query(`SELECT 1 FROM portal_users WHERE lower(email) = lower($1)`, [
      parsed.data.email,
    ]);
    if ((existing.rowCount ?? 0) > 0) {
      return reply.status(409).send({ error: "EMAIL_EXISTS", message: "Email is already registered." });
    }

    const bankRow = await pool.query<{ status: string }>(
      `SELECT status FROM portal_banks WHERE bank_id = $1`,
      [parsed.data.bankId]
    );
    const bankStatus = bankRow.rows[0]?.status ?? "pending";
    const passwordHash = await hashPassword(parsed.data.password);
    const userId = crypto.randomUUID();

    await pool.query(
      `INSERT INTO portal_users (user_id, email, password_hash, role, bank_id, display_name)
       VALUES ($1, lower($2), $3, 'bank_officer', $4, $5)`,
      [userId, parsed.data.email, passwordHash, parsed.data.bankId, parsed.data.displayName]
    );

    return reply.status(201).send({
      ok: true,
      bankStatus,
      message:
        bankStatus === "approved"
          ? "Account created and ready to sign in."
          : `Account created for ${parsed.data.bankId}. Access remains locked until Admin approves the bank.`,
    });
  });

  app.post("/api/auth/logout", async (request, reply) => {
    reply.clearCookie(SESSION_COOKIE, {
      httpOnly: true,
      sameSite: "lax",
      secure: request.protocol === "https",
      path: "/",
    });
    return reply.status(200).send({ ok: true });
  });

  app.get("/api/auth/me", async (request, reply) => {
    const auth = await resolveAuthContext(request, pool, sessionSecret);
    if (!auth) {
      return reply.status(401).send({ error: "UNAUTHENTICATED" });
    }
    return reply.status(200).send({
      user: {
        userId: auth.userId,
        email: auth.email,
        displayName: auth.displayName,
        role: auth.viewer.role,
        bankId: auth.viewer.bankId,
        bankStatus: auth.viewer.bankStatus,
      },
    });
  });

  // ---- Admin Bank Governance & Telemetry ----
  app.get("/api/admin/overview", async (request, reply) => {
    const auth = await requireAdmin(request, reply);
    if (!auth) return;

    const query = request.query as { runUid?: string };
    const runUid = await resolveSelectedRunUid(pool, query.runUid);
    if (!runUid) {
      return reply.status(200).send({
        run: null,
        metrics: {
          open_cases: 0,
          total_cases: 0,
          urgent_cases: 0,
          unsure_cases: 0,
          amount_frozen: 0,
          temp_frozen: 0,
          failed_actions: 0,
          total_llm_cost_usd: "0",
        },
        banks: [],
        activity: [],
      });
    }

    const [runRes, metricsRes, banksRes, activityRes] = await Promise.all([
      pool.query(
        `SELECT r.run_uid, r.city_run_id, r.status, r.starts_at, r.ends_at, r.seconds_per_minute, r.last_event_n,
                (SELECT max(ie.city_at) FROM inbox_events ie WHERE ie.run_uid = r.run_uid) AS latest_city_at
         FROM runs r WHERE r.run_uid = $1`,
        [runUid]
      ),
      pool.query(
        `SELECT
           (SELECT count(*)::int FROM cases c WHERE c.run_uid = $1 AND c.status <> 'closed') AS open_cases,
           (SELECT count(*)::int FROM cases c WHERE c.run_uid = $1) AS total_cases,
           (SELECT count(*)::int FROM cases c WHERE c.run_uid = $1 AND c.urgent = TRUE) AS urgent_cases,
           (SELECT count(*)::int FROM cases c WHERE c.run_uid = $1 AND c.unsure = TRUE) AS unsure_cases,
           COALESCE((SELECT sum(f.amount) FROM freezes f WHERE f.run_uid = $1 AND f.status = 'ACTIVE' AND f.kind = 'PERMANENT'), 0)::bigint AS amount_frozen,
           COALESCE((SELECT sum(f.amount) FROM freezes f WHERE f.run_uid = $1 AND f.status IN ('STARTING','ACTIVE','UNDER_REVIEW') AND f.kind = 'TEMPORARY'), 0)::bigint AS temp_frozen,
           ((SELECT count(*)::int FROM outbox_actions oa WHERE oa.run_uid = $1 AND oa.status IN ('failed','rejected','unknown'))
            + (SELECT count(*)::int FROM jobs j WHERE j.run_uid = $1 AND j.status = 'failed')) AS failed_actions,
           COALESCE((SELECT sum(l.cost_usd) FROM llm_calls l WHERE l.run_uid = $1), 0)::numeric(12,8)::text AS total_llm_cost_usd`,
        [runUid]
      ),
      pool.query(
        `SELECT b.bank_id, b.name, b.status, b.updated_at,
                COALESCE(rb.connected, FALSE) AS run_connected,
                rb.connected_at AS run_connected_at,
                (SELECT count(*)::int FROM portal_users u WHERE u.bank_id = b.bank_id) AS officer_count,
                (SELECT count(*)::int FROM freezes f WHERE f.run_uid = $1 AND f.bank_id = b.bank_id AND f.status IN ('ACTIVE','UNDER_REVIEW')) AS freeze_count,
                COALESCE((SELECT sum(f.amount) FROM freezes f WHERE f.run_uid = $1 AND f.bank_id = b.bank_id AND f.status = 'ACTIVE' AND f.kind = 'PERMANENT'), 0)::bigint AS frozen_total
         FROM portal_banks b
         LEFT JOIN run_banks rb ON rb.bank_id = b.bank_id AND rb.run_uid = $1
         ORDER BY b.bank_id ASC`,
        [runUid]
      ),
      pool.query(
        `SELECT oa.action_uid, oa.bank_id, oa.action_type, oa.status, oa.city_action_id,
                oa.error_code, oa.error_message, oa.request_payload, oa.updated_at,
                oa.case_uid, cs.city_case_id, r.city_run_id
         FROM outbox_actions oa
         JOIN runs r ON r.run_uid = oa.run_uid
         JOIN cases cs ON cs.case_uid = oa.case_uid
         WHERE oa.run_uid = $1
         ORDER BY oa.updated_at DESC
         LIMIT 40`,
        [runUid]
      ),
    ]);

    return reply.status(200).send({
      run: runRes.rows[0] ?? null,
      metrics: metricsRes.rows[0] ?? null,
      banks: banksRes.rows,
      activity: activityRes.rows.map((row) => ({
        ...row,
        error_message: typeof row.error_message === "string" ? maskPhoneNumbers(row.error_message) : null,
      })),
    });
  });

  app.get("/api/admin/banks", async (request, reply) => {
    const auth = await requireAdmin(request, reply);
    if (!auth) return;

    const query = request.query as { runUid?: string };
    const runUid = await resolveSelectedRunUid(pool, query.runUid);

    const [banksRes, officersRes] = await Promise.all([
      pool.query<{
        bank_id: BankId;
        name: string;
        status: string;
        updated_at: Date;
        officer_count: number;
        freeze_count: number;
        frozen_total: string | number;
        run_connected: boolean;
        run_connected_at: Date | null;
      }>(
        runUid
          ? `SELECT b.bank_id, b.name, b.status, b.updated_at,
                    COALESCE(rb.connected, FALSE) AS run_connected,
                    rb.connected_at AS run_connected_at,
                    (SELECT count(*)::int FROM portal_users u WHERE u.bank_id = b.bank_id) AS officer_count,
                    (SELECT count(*)::int FROM freezes f WHERE f.run_uid = $1 AND f.bank_id = b.bank_id AND f.status IN ('ACTIVE','UNDER_REVIEW')) AS freeze_count,
                    COALESCE((SELECT sum(f.amount) FROM freezes f WHERE f.run_uid = $1 AND f.bank_id = b.bank_id AND f.status = 'ACTIVE' AND f.kind = 'PERMANENT'), 0) AS frozen_total
             FROM portal_banks b
             LEFT JOIN run_banks rb ON rb.bank_id = b.bank_id AND rb.run_uid = $1
             ORDER BY b.bank_id ASC`
          : `SELECT b.bank_id, b.name, b.status, b.updated_at,
                    FALSE AS run_connected,
                    NULL::timestamptz AS run_connected_at,
                    (SELECT count(*)::int FROM portal_users u WHERE u.bank_id = b.bank_id) AS officer_count,
                    (SELECT count(*)::int FROM freezes f WHERE f.bank_id = b.bank_id AND f.status IN ('ACTIVE','UNDER_REVIEW')) AS freeze_count,
                    COALESCE((SELECT sum(f.amount) FROM freezes f WHERE f.bank_id = b.bank_id AND f.status = 'ACTIVE' AND f.kind = 'PERMANENT'), 0) AS frozen_total
             FROM portal_banks b
             ORDER BY b.bank_id ASC`,
        runUid ? [runUid] : []
      ),
      pool.query<{
        user_id: string;
        email: string;
        bank_id: BankId;
        display_name: string;
        created_at: Date;
      }>(
        `SELECT user_id, email, bank_id, display_name, created_at
         FROM portal_users
         WHERE role = 'bank_officer' AND bank_id IS NOT NULL
         ORDER BY created_at DESC`
      ),
    ]);

    const officersByBank = new Map<string, Array<{ user_id: string; email: string; display_name: string; created_at: Date }>>();
    for (const o of officersRes.rows) {
      const list = officersByBank.get(o.bank_id) ?? [];
      list.push({
        user_id: o.user_id,
        email: o.email,
        display_name: o.display_name,
        created_at: o.created_at,
      });
      officersByBank.set(o.bank_id, list);
    }

    return reply.status(200).send({
      runUid,
      banks: banksRes.rows.map((b) => ({
        ...b,
        officers: officersByBank.get(b.bank_id) ?? [],
      })),
    });
  });

  app.post("/api/admin/banks/:bankId/status", async (request, reply) => {
    const auth = await requireAdmin(request, reply);
    if (!auth) return;

    const paramsSchema = z.object({ bankId: BankIdSchema });
    const bodySchema = z.object({ status: z.enum(["pending", "approved", "suspended"]) });
    const p = paramsSchema.safeParse(request.params);
    const b = bodySchema.safeParse(request.body);
    if (!p.success || !b.success) {
      return reply.status(400).send({ error: "INVALID_BODY" });
    }

    await pool.query(
      `UPDATE portal_banks SET status = $2, updated_at = now() WHERE bank_id = $1`,
      [p.data.bankId, b.data.status]
    );
    logger.info("admin", "Updated portal bank status", {
      bankId: p.data.bankId,
      status: b.data.status,
      by: auth.email,
    });
    return reply.status(200).send({ ok: true, bank_id: p.data.bankId, status: b.data.status });
  });

  app.get("/api/admin/llm-usage", async (request, reply) => {
    const auth = await requireAdmin(request, reply);
    if (!auth) return;

    const query = request.query as { runUid?: string };
    const runUid = await resolveSelectedRunUid(pool, query.runUid);

    const whereRun = runUid ? `WHERE run_uid = $1` : "";
    const params = runUid ? [runUid] : [];

    const [totals, byPurpose, byModel, byCase] = await Promise.all([
      pool.query(
        `SELECT count(*)::int AS total_calls,
                COALESCE(SUM(prompt_tokens), 0)::bigint AS prompt_tokens,
                COALESCE(SUM(completion_tokens), 0)::bigint AS completion_tokens,
                COALESCE(SUM(total_tokens), 0)::bigint AS total_tokens,
                COALESCE(SUM(cost_usd), 0)::numeric(12,8)::text AS total_cost_usd
         FROM llm_calls
         ${whereRun}`,
        params
      ),
      pool.query(
        `SELECT purpose, model, count(*)::int AS calls,
                COALESCE(SUM(total_tokens), 0)::bigint AS tokens,
                COALESCE(SUM(cost_usd), 0)::numeric(12,8)::text AS cost_usd
         FROM llm_calls
         ${whereRun}
         GROUP BY purpose, model
         ORDER BY SUM(cost_usd) DESC`,
        params
      ),
      pool.query(
        `SELECT model, count(*)::int AS calls,
                COALESCE(SUM(prompt_tokens), 0)::bigint AS prompt_tokens,
                COALESCE(SUM(completion_tokens), 0)::bigint AS completion_tokens,
                COALESCE(SUM(total_tokens), 0)::bigint AS total_tokens,
                COALESCE(SUM(cost_usd), 0)::numeric(12,8)::text AS cost_usd
         FROM llm_calls
         ${whereRun}
         GROUP BY model
         ORDER BY SUM(cost_usd) DESC`,
        params
      ),
      pool.query(
        runUid
          ? `SELECT c.case_uid, c.city_case_id, c.origin_bank_id, c.status, c.outcome,
                    count(l.call_id)::int AS calls,
                    COALESCE(SUM(l.total_tokens), 0)::bigint AS total_tokens,
                    COALESCE(SUM(l.cost_usd), 0)::numeric(12,8)::text AS cost_usd
             FROM cases c
             LEFT JOIN llm_calls l ON l.case_uid = c.case_uid
             WHERE c.run_uid = $1
             GROUP BY c.case_uid, c.city_case_id, c.origin_bank_id, c.status, c.outcome
             ORDER BY SUM(l.cost_usd) DESC NULLS LAST, c.created_at DESC`
          : `SELECT c.case_uid, c.city_case_id, c.origin_bank_id, c.status, c.outcome,
                    count(l.call_id)::int AS calls,
                    COALESCE(SUM(l.total_tokens), 0)::bigint AS total_tokens,
                    COALESCE(SUM(l.cost_usd), 0)::numeric(12,8)::text AS cost_usd
             FROM cases c
             LEFT JOIN llm_calls l ON l.case_uid = c.case_uid
             GROUP BY c.case_uid, c.city_case_id, c.origin_bank_id, c.status, c.outcome
             ORDER BY SUM(l.cost_usd) DESC NULLS LAST
             LIMIT 100`,
        params
      ),
    ]);

    return reply.status(200).send({
      runUid,
      totals: totals.rows[0],
      byPurpose: byPurpose.rows,
      byModel: byModel.rows,
      byCase: byCase.rows,
    });
  });

  app.get("/api/admin/documents", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;

    const query = request.query as { runUid?: string };
    const runUid = query.runUid && UUID_RE.test(query.runUid) ? query.runUid : null;
    const filterBank = auth.viewer.role === "bank_officer" ? auth.viewer.bankId : null;

    const [docsRes, overridesRes] = await Promise.all([
      pool.query(
        filterBank
          ? `SELECT d.doc_id, d.issuer, d.is_authorized_issuer, d.title,
                    d.issued_date::text, d.effective_date::text, d.replaces_doc_id,
                    (SELECT d2.doc_id FROM bank_documents d2 WHERE d2.replaces_doc_id = d.doc_id LIMIT 1) AS replaced_by_doc_id,
                    d.format, d.body_text, d.extracted_text, (d.pdf_base64 IS NOT NULL) AS has_pdf,
                    COALESCE((SELECT json_agg(r.raw_card) FROM rule_cards r WHERE r.doc_id = d.doc_id), '[]'::json) AS cards
             FROM bank_documents d
             WHERE d.issuer IN ($1, 'CITY') OR d.is_authorized_issuer = FALSE
             ORDER BY d.issuer, d.doc_id`
          : `SELECT d.doc_id, d.issuer, d.is_authorized_issuer, d.title,
                    d.issued_date::text, d.effective_date::text, d.replaces_doc_id,
                    (SELECT d2.doc_id FROM bank_documents d2 WHERE d2.replaces_doc_id = d.doc_id LIMIT 1) AS replaced_by_doc_id,
                    d.format, d.body_text, d.extracted_text, (d.pdf_base64 IS NOT NULL) AS has_pdf,
                    COALESCE((SELECT json_agg(r.raw_card) FROM rule_cards r WHERE r.doc_id = d.doc_id), '[]'::json) AS cards
             FROM bank_documents d
             ORDER BY d.issuer, d.doc_id`,
        filterBank ? [filterBank] : []
      ),
      runUid
        ? pool.query<{ withdrawn_doc_id: string | null; new_doc_id: string; bank_id: string }>(
            `SELECT withdrawn_doc_id, new_doc_id, bank_id FROM run_document_overrides WHERE run_uid = $1`,
            [runUid]
          )
        : Promise.resolve({ rows: [] as Array<{ withdrawn_doc_id: string | null; new_doc_id: string; bank_id: string }> }),
    ]);

    const withdrawnSet = new Map<string, string>();
    for (const o of overridesRes.rows) {
      if (o.withdrawn_doc_id) {
        withdrawnSet.set(o.withdrawn_doc_id, o.new_doc_id);
      }
    }

    const docs = docsRes.rows.map((d) => ({
      ...d,
      withdrawn_by_doc_id: withdrawnSet.get(d.doc_id) ?? d.replaced_by_doc_id ?? null,
    }));

    return reply.status(200).send({ documents: docs });
  });

  app.get("/api/documents/:docId/pdf", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;
    const { docId } = request.params as { docId: string };

    const res = await pool.query<{
      doc_id: string;
      issuer: string;
      is_authorized_issuer: boolean;
      format: string;
      pdf_base64: string | null;
      extracted_text: string | null;
      body_text: string | null;
    }>(
      `SELECT doc_id, issuer, is_authorized_issuer, format, pdf_base64, extracted_text, body_text
       FROM bank_documents WHERE doc_id = $1`,
      [docId]
    );
    const doc = res.rows[0];
    if (!doc) return reply.status(404).send({ error: "DOCUMENT_NOT_FOUND" });

    if (
      auth.viewer.role === "bank_officer" &&
      doc.issuer !== auth.viewer.bankId &&
      doc.issuer !== "CITY" &&
      doc.is_authorized_issuer
    ) {
      return reply.status(403).send({ error: "FORBIDDEN", message: "Document belongs to another bank." });
    }

    if (doc.pdf_base64) {
      const buf = Buffer.from(doc.pdf_base64, "base64");
      return reply
        .header("Content-Type", "application/pdf")
        .header("Content-Disposition", `inline; filename="${safeDownloadFilename(doc.doc_id)}.pdf"`)
        .send(buf);
    }

    const text = doc.extracted_text ?? doc.body_text ?? "";
    return reply
      .header("Content-Type", "text/plain; charset=utf-8")
      .send(text);
  });

  app.get("/api/admin/activity", async (request, reply) => {
    const auth = await requireAdmin(request, reply);
    if (!auth) return;

    const query = request.query as { runUid?: string; failuresOnly?: string };
    const runUid = query.runUid && UUID_RE.test(query.runUid) ? query.runUid : null;
    const failuresOnly = query.failuresOnly === "true" || query.failuresOnly === "1";

    const actionConditions: string[] = [];
    const actionParams: unknown[] = [];
    if (runUid) {
      actionParams.push(runUid);
      actionConditions.push(`oa.run_uid = $${actionParams.length}`);
    }
    if (failuresOnly) {
      actionConditions.push(`oa.status IN ('failed', 'rejected', 'unknown')`);
    }
    const actionWhere = actionConditions.length > 0 ? `WHERE ${actionConditions.join(" AND ")}` : "";

    const jobConditions = [`(j.status = 'failed' OR j.last_error IS NOT NULL)`];
    const jobParams: unknown[] = [];
    if (runUid) {
      jobParams.push(runUid);
      jobConditions.push(`j.run_uid = $${jobParams.length}`);
    }
    const jobWhere = `WHERE ${jobConditions.join(" AND ")}`;

    const [actionsRes, failedJobsRes] = await Promise.all([
      pool.query(
        `SELECT oa.action_uid, oa.run_uid, oa.case_uid, oa.bank_id, oa.action_type, oa.status,
                oa.city_action_id, oa.request_payload, oa.error_code, oa.error_message,
                oa.created_at, oa.updated_at, r.city_run_id, cs.city_case_id,
                COALESCE((SELECT MAX(jj.attempts) FROM jobs jj WHERE jj.case_uid = oa.case_uid), 0)::int AS attempts
         FROM outbox_actions oa
         JOIN runs r ON r.run_uid = oa.run_uid
         JOIN cases cs ON cs.case_uid = oa.case_uid
         ${actionWhere}
         ORDER BY oa.updated_at DESC
         LIMIT 100`,
        actionParams
      ),
      pool.query(
        `SELECT j.job_id AS job_uid, j.run_uid, j.case_uid, cs.city_case_id,
                j.job_type, j.status, j.attempts, j.last_error, j.updated_at, r.city_run_id
         FROM jobs j
         LEFT JOIN runs r ON r.run_uid = j.run_uid
         LEFT JOIN cases cs ON cs.case_uid = j.case_uid
         ${jobWhere}
         ORDER BY j.updated_at DESC
         LIMIT 50`,
        jobParams
      ),
    ]);

    return reply.status(200).send({
      runUid,
      actions: actionsRes.rows.map((a) => ({
        ...a,
        error_message: typeof a.error_message === "string" ? maskPhoneNumbers(a.error_message) : null,
      })),
      failedJobs: failedJobsRes.rows.map((j) => ({
        ...j,
        last_error: typeof j.last_error === "string" ? maskPhoneNumbers(j.last_error) : null,
      })),
    });
  });

  app.post("/api/admin/documents/sync", async (request, reply) => {
    const auth = await requireAdmin(request, reply);
    if (!auth) return;
    if (!options.cityClient || !options.llmProvider) {
      return reply.status(503).send({ error: "UNAVAILABLE", message: "City client or LLM not configured." });
    }
    const summary = await syncCityDocuments({
      cityClient: options.cityClient,
      pool,
      llmProvider: options.llmProvider,
      concurrency: 4,
    });
    return reply.status(200).send({ ok: true, summary });
  });

  // ---- Runs & Live Dashboard Metrics ----
  app.get("/api/runs", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;

    const runsRes = await pool.query<{
      run_uid: string;
      city_run_id: string;
      status: string;
      starts_at: Date | null;
      ends_at: Date | null;
      latest_city_at: Date | null;
      seconds_per_minute: number | null;
      last_event_n: number;
      created_at: Date;
      case_count: number;
      open_case_count: number;
      urgent_count: number;
      unsure_count: number;
      stolen_total: string | number;
      perm_frozen_total: string | number;
      temp_frozen_total: string | number;
      llm_cost_usd: string;
    }>(
      `SELECT r.run_uid, r.city_run_id, r.status, r.starts_at, r.ends_at, r.seconds_per_minute, r.last_event_n, r.created_at,
              (SELECT max(ie.city_at) FROM inbox_events ie WHERE ie.run_uid = r.run_uid) AS latest_city_at,
              (SELECT count(*)::int FROM cases c WHERE c.run_uid = r.run_uid) AS case_count,
              (SELECT count(*)::int FROM cases c WHERE c.run_uid = r.run_uid AND c.status <> 'closed') AS open_case_count,
              (SELECT count(*)::int FROM cases c WHERE c.run_uid = r.run_uid AND c.urgent = TRUE) AS urgent_count,
              (SELECT count(*)::int FROM cases c WHERE c.run_uid = r.run_uid AND c.unsure = TRUE) AS unsure_count,
              COALESCE((SELECT sum(c.total_stolen_amount) FROM cases c WHERE c.run_uid = r.run_uid), 0) AS stolen_total,
              COALESCE((SELECT sum(f.amount) FROM freezes f WHERE f.run_uid = r.run_uid AND f.status = 'ACTIVE' AND f.kind = 'PERMANENT'), 0) AS perm_frozen_total,
              COALESCE((SELECT sum(f.amount) FROM freezes f WHERE f.run_uid = r.run_uid AND f.status IN ('STARTING','ACTIVE','UNDER_REVIEW') AND f.kind = 'TEMPORARY'), 0) AS temp_frozen_total,
              COALESCE((SELECT sum(l.cost_usd) FROM llm_calls l WHERE l.run_uid = r.run_uid), 0)::numeric(12,8)::text AS llm_cost_usd
       FROM runs r
       ORDER BY r.created_at DESC
       LIMIT 30`
    );

    return reply.status(200).send({ runs: runsRes.rows });
  });

  app.get("/api/runs/:runUid/stream", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;
    const { runUid } = request.params as { runUid: string };
    if (!UUID_RE.test(runUid)) {
      return reply.status(400).send({ error: "INVALID_ID", message: "Invalid runUid" });
    }

    const bankFilter = auth.viewer.role === "bank_officer" ? auth.viewer.bankId : null;
    const [eventsRes, freezesRes, ownMsgsRes] = await Promise.all([
      pool.query<{
        event_n: number;
        kind: string;
        city_at: Date;
        payload: unknown;
        received_at: Date;
      }>(
        `SELECT event_n, kind, city_at, payload, received_at
         FROM inbox_events
         WHERE run_uid = $1
         ORDER BY event_n DESC
         LIMIT 60`,
        [runUid]
      ),
      pool.query(
        bankFilter
          ? `SELECT city_freeze_id, case_uid, bank_id, account_id, amount, kind, basis_doc_id, status
             FROM freezes WHERE run_uid = $1 AND bank_id = $2 ORDER BY created_at DESC`
          : `SELECT city_freeze_id, case_uid, bank_id, account_id, amount, kind, basis_doc_id, status
             FROM freezes WHERE run_uid = $1 ORDER BY created_at DESC`,
        bankFilter ? [runUid, bankFilter] : [runUid]
      ),
      bankFilter
        ? pool.query<{ city_message_id: string }>(
            `SELECT city_message_id FROM case_messages WHERE run_uid = $1 AND bank_id = $2`,
            [runUid, bankFilter]
          )
        : Promise.resolve({ rows: [] as Array<{ city_message_id: string }> }),
    ]);

    const ownMessageIds = new Set(ownMsgsRes.rows.map((r) => r.city_message_id));

    const sanitizedEvents = eventsRes.rows.map((ev) => {
      const safePayload = sanitizeForLog(ev.payload) as Record<string, unknown>;
      if (ev.kind === "BANK_JOINED" && safePayload && typeof safePayload === "object") {
        safePayload.token = "[REDACTED]";
      }
      if (!bankFilter) {
        return { ...ev, payload: safePayload };
      }
      if (ev.kind === "MESSAGE") {
        const p = safePayload as { bank?: string; id?: string; at?: string };
        return {
          event_n: ev.event_n,
          kind: ev.kind,
          city_at: ev.city_at,
          payload:
            p.bank === bankFilter
              ? safePayload
              : { kind: "MESSAGE", id: p.id, bank: p.bank, at: p.at, redacted: true },
        };
      }
      if (ev.kind === "CALLER_UPDATE") {
        const p = safePayload as { message_id?: string; info?: string; at?: string };
        return {
          event_n: ev.event_n,
          kind: ev.kind,
          city_at: ev.city_at,
          payload:
            p.message_id && ownMessageIds.has(p.message_id)
              ? safePayload
              : { kind: "CALLER_UPDATE", message_id: p.message_id, info: p.info, at: p.at, redacted: true },
        };
      }
      if (ev.kind === "RULE_CHANGE") {
        const p = safePayload as { bank?: string; withdrawn?: string; at?: string };
        return {
          event_n: ev.event_n,
          kind: ev.kind,
          city_at: ev.city_at,
          payload:
            p.bank === bankFilter
              ? safePayload
              : { kind: "RULE_CHANGE", bank: p.bank, withdrawn: p.withdrawn, at: p.at, redacted: true },
        };
      }
      if (ev.kind === "FREEZE_LAPSED" || ev.kind === "TRANSFER_SEEN" || ev.kind === "ACTION_RESULT") {
        return {
          event_n: ev.event_n,
          kind: ev.kind,
          city_at: ev.city_at,
          payload: mapUnknownToBankText(safePayload, bankFilter, false, null),
        };
      }
      return {
        event_n: ev.event_n,
        kind: ev.kind,
        city_at: ev.city_at,
        payload: safePayload,
      };
    });

    return reply.status(200).send({ events: sanitizedEvents, freezes: freezesRes.rows });
  });

  // ---- Bank-Isolated Unified Freeze Table (Section 9A & Section 6 States) ----
  app.get("/api/freezes", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;

    const query = request.query as { runUid?: string; bankId?: string };
    const runUid = await resolveSelectedRunUid(pool, query.runUid);
    if (!runUid) {
      return reply.status(200).send({ runUid: null, freezes: [] });
    }

    const bankFilter =
      auth.viewer.role === "bank_officer"
        ? auth.viewer.bankId
        : query.bankId && BankIdSchema.safeParse(query.bankId).success
          ? (query.bankId as BankId)
          : null;

    const [freezesRes, outboxRes] = await Promise.all([
      pool.query<{
        freeze_uid: string;
        city_freeze_id: string;
        case_uid: string;
        city_case_id: string | null;
        bank_id: BankId;
        account_id: string;
        amount: string | number;
        kind: "TEMPORARY" | "PERMANENT";
        basis_doc_id: string;
        status: "STARTING" | "ACTIVE" | "UNDER_REVIEW" | "LAPSED" | "RELEASED";
        confirm_by: Date | null;
        created_at: Date;
        updated_at: Date;
      }>(
        bankFilter
          ? `SELECT f.freeze_uid, f.city_freeze_id, f.case_uid, c.city_case_id, f.bank_id, f.account_id,
                    f.amount, f.kind, f.basis_doc_id, f.status, f.confirm_by, f.created_at, f.updated_at
             FROM freezes f
             JOIN cases c ON c.case_uid = f.case_uid
             WHERE f.run_uid = $1 AND f.bank_id = $2
             ORDER BY f.updated_at DESC`
          : `SELECT f.freeze_uid, f.city_freeze_id, f.case_uid, c.city_case_id, f.bank_id, f.account_id,
                    f.amount, f.kind, f.basis_doc_id, f.status, f.confirm_by, f.created_at, f.updated_at
             FROM freezes f
             JOIN cases c ON c.case_uid = f.case_uid
             WHERE f.run_uid = $1
             ORDER BY f.updated_at DESC`,
        bankFilter ? [runUid, bankFilter] : [runUid]
      ),
      pool.query<{
        action_uid: string;
        case_uid: string;
        city_case_id: string | null;
        bank_id: BankId | null;
        action_type: string;
        request_payload: Record<string, unknown>;
        status: string;
        error_code: string | null;
        error_message: string | null;
        updated_at: Date;
      }>(
        bankFilter
          ? `SELECT oa.action_uid, oa.case_uid, c.city_case_id, oa.bank_id, oa.action_type,
                    oa.request_payload, oa.status, oa.error_code, oa.error_message, oa.updated_at
             FROM outbox_actions oa
             JOIN cases c ON c.case_uid = oa.case_uid
             WHERE oa.run_uid = $1
               AND oa.bank_id = $2
               AND oa.action_type IN ('REQUEST_FREEZE', 'CONFIRM_FREEZE', 'RELEASE_FREEZE')
               AND oa.status IN ('pending', 'submitted', 'rejected', 'unknown', 'failed')
             ORDER BY oa.updated_at DESC`
          : `SELECT oa.action_uid, oa.case_uid, c.city_case_id, oa.bank_id, oa.action_type,
                    oa.request_payload, oa.status, oa.error_code, oa.error_message, oa.updated_at
             FROM outbox_actions oa
             JOIN cases c ON c.case_uid = oa.case_uid
             WHERE oa.run_uid = $1
               AND oa.action_type IN ('REQUEST_FREEZE', 'CONFIRM_FREEZE', 'RELEASE_FREEZE')
               AND oa.status IN ('pending', 'submitted', 'rejected', 'unknown', 'failed')
             ORDER BY oa.updated_at DESC`,
        bankFilter ? [runUid, bankFilter] : [runUid]
      ),
    ]);

    const mappedFreezes = freezesRes.rows.map((f) => {
      const displayState =
        f.status === "STARTING"
          ? "REQUESTED"
          : f.status === "RELEASED"
            ? "RELEASED"
            : f.status === "LAPSED"
              ? "LAPSED"
              : f.kind === "PERMANENT"
                ? "CONFIRMED"
                : "TEMPORARY";
      return {
        row_id: f.freeze_uid,
        freeze_id: f.city_freeze_id,
        case_uid: f.case_uid,
        city_case_id: f.city_case_id,
        bank_id: f.bank_id,
        account_id: f.account_id,
        amount: Number(f.amount),
        kind: f.kind,
        display_state: displayState,
        raw_status: f.status,
        confirm_by: f.confirm_by,
        basis_doc_id: f.basis_doc_id,
        reason: f.status === "UNDER_REVIEW" ? "Under review after bank rule change" : null,
        updated_at: f.updated_at,
      };
    });

    const mappedActionRequests = outboxRes.rows.map((oa) => {
      const payload = oa.request_payload ?? {};
      const displayState =
        oa.status === "unknown"
          ? "UNKNOWN"
          : oa.status === "pending" || oa.status === "submitted"
            ? "REQUESTED"
            : "REJECTED";
      const reqAccount =
        typeof payload.account_id === "string"
          ? payload.account_id
          : typeof payload.freeze_id === "string"
            ? payload.freeze_id
            : "—";
      const reqAmount = typeof payload.amount === "number" ? payload.amount : 0;
      const reqBasis =
        typeof payload.basis === "string" ? payload.basis : "—";
      return {
        row_id: oa.action_uid,
        freeze_id:
          typeof payload.freeze_id === "string"
            ? payload.freeze_id
            : oa.action_uid.slice(0, 8),
        case_uid: oa.case_uid,
        city_case_id: oa.city_case_id,
        bank_id: oa.bank_id ?? "BCB",
        account_id: reqAccount,
        amount: reqAmount,
        kind: oa.action_type === "CONFIRM_FREEZE" ? "PERMANENT" : "TEMPORARY",
        display_state: displayState,
        raw_status: oa.status,
        confirm_by: null,
        basis_doc_id: reqBasis,
        reason:
          oa.error_code ??
          (typeof oa.error_message === "string" ? maskPhoneNumbers(oa.error_message) : null),
        updated_at: oa.updated_at,
      };
    });

    return reply.status(200).send({
      runUid,
      freezes: [...mappedFreezes, ...mappedActionRequests],
    });
  });

  // ---- Bank-Isolated Cases List & Case Detail / Money Map ----
  app.get("/api/cases", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;

    const query = request.query as { runUid?: string; status?: string };
    if (query.runUid && !UUID_RE.test(query.runUid)) {
      return reply.status(400).send({ error: "INVALID_ID", message: "Invalid runUid" });
    }
    const bankFilter = auth.viewer.role === "bank_officer" ? auth.viewer.bankId : null;

    const whereClauses: string[] = [];
    const params: unknown[] = [];

    if (query.runUid) {
      params.push(query.runUid);
      whereClauses.push(`c.run_uid = $${params.length}`);
    }
    if (query.status) {
      params.push(query.status);
      whereClauses.push(`c.status = $${params.length}`);
    }
    if (bankFilter) {
      params.push(bankFilter);
      const bIdx = params.length;
      whereClauses.push(
        `(c.origin_bank_id = $${bIdx} OR EXISTS (SELECT 1 FROM case_account_ledger l WHERE l.case_uid = c.case_uid AND l.bank_id = $${bIdx}) OR EXISTS (SELECT 1 FROM case_transfers t WHERE t.case_uid = c.case_uid AND (t.from_bank = $${bIdx} OR t.to_bank = $${bIdx})))`
      );
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    const casesRes = await pool.query<{
      case_uid: string;
      run_uid: string;
      city_run_id: string;
      city_case_id: string;
      origin_bank_id: BankId;
      status: string;
      outcome: string | null;
      report_to_bank: string | null;
      total_stolen_amount: string | number;
      urgent: boolean;
      unsure: boolean;
      total_llm_cost_usd: string;
      created_at: Date;
      updated_at: Date;
      closed_at: Date | null;
      perm_frozen_amount: string | number;
      temp_frozen_amount: string | number;
      traced_amount: string | number;
      confidence_tier: string | null;
      linked_count: number;
      involved_banks: BankId[];
    }>(
      `SELECT c.case_uid, c.run_uid, r.city_run_id, c.city_case_id, c.origin_bank_id,
              c.status, c.outcome, c.report_to_bank, c.total_stolen_amount, c.urgent, c.unsure,
              c.total_llm_cost_usd::text, c.created_at, c.updated_at, c.closed_at,
              COALESCE((SELECT sum(f.amount) FROM freezes f WHERE f.case_uid = c.case_uid AND f.status = 'ACTIVE' AND f.kind = 'PERMANENT'), 0) AS perm_frozen_amount,
              COALESCE((SELECT sum(f.amount) FROM freezes f WHERE f.case_uid = c.case_uid AND f.status IN ('STARTING','ACTIVE','UNDER_REVIEW') AND f.kind = 'TEMPORARY'), 0) AS temp_frozen_amount,
              GREATEST(
                c.total_stolen_amount,
                COALESCE((SELECT sum(GREATEST(l.still_present, l.already_frozen)) FROM case_account_ledger l WHERE l.case_uid = c.case_uid), 0)
              ) AS traced_amount,
              (SELECT d.tier FROM case_decisions d WHERE d.case_uid = c.case_uid ORDER BY d.real_time DESC LIMIT 1) AS confidence_tier,
              (SELECT count(*)::int FROM case_links lk WHERE lk.case_uid_a = c.case_uid OR lk.case_uid_b = c.case_uid) AS linked_count,
              ARRAY(
                SELECT DISTINCT b FROM (
                  SELECT c.origin_bank_id AS b
                  UNION SELECT bank_id FROM case_account_ledger l WHERE l.case_uid = c.case_uid
                  UNION SELECT to_bank FROM case_transfers t WHERE t.case_uid = c.case_uid AND t.to_bank <> 'CASH'
                ) sub
              ) AS involved_banks
       FROM cases c
       JOIN runs r ON r.run_uid = c.run_uid
       ${whereSql}
       ORDER BY c.urgent DESC, c.created_at DESC
       LIMIT 200`,
      params
    );

    const sanitizedCases = casesRes.rows.map((row) => {
      const canSeeCustomerSummary = !bankFilter || row.origin_bank_id === bankFilter;
      return {
        ...row,
        report_to_bank: canSeeCustomerSummary && row.report_to_bank
          ? maskPhoneNumbers(row.report_to_bank)
          : null,
      };
    });

    return reply.status(200).send({ cases: sanitizedCases });
  });

  app.get("/api/cases/:caseUid", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;
    const { caseUid } = request.params as { caseUid: string };
    if (!UUID_RE.test(caseUid)) {
      return reply.status(404).send({ error: "CASE_NOT_FOUND" });
    }

    const caseRes = await pool.query<{
      case_uid: string;
      run_uid: string;
      city_case_id: string | null;
      origin_bank_id: BankId;
      status: string;
      outcome: string | null;
      message_to_caller: string | null;
      report_to_bank: string | null;
      total_stolen_amount: string | number;
      urgent: boolean;
      unsure: boolean;
      total_llm_cost_usd: string;
      created_at: Date;
      updated_at: Date;
      closed_at: Date | null;
    }>(
      `SELECT case_uid, run_uid, city_case_id, origin_bank_id, status, outcome,
              message_to_caller, report_to_bank, total_stolen_amount, urgent, unsure,
              total_llm_cost_usd::text, created_at, updated_at, closed_at
       FROM cases WHERE case_uid = $1`,
      [caseUid]
    );
    const c = caseRes.rows[0];
    if (!c) {
      return reply.status(404).send({ error: "CASE_NOT_FOUND" });
    }

    const [msgsRes, evRes, ledgerRes, txRes, freezesRes, actionsRes, timelineRes, decsRes, llmRes, linksRes, runRes] =
      await Promise.all([
        pool.query(`SELECT city_message_id, customer_name, text, replied_text, bank_id, attachments, extracted_claim, city_at FROM case_messages WHERE case_uid = $1 ORDER BY city_at ASC`, [caseUid]),
        pool.query(`SELECT evidence_id, evidence_kind, source_message_id, account_id, text_content, file_meta FROM case_evidence WHERE case_uid = $1 ORDER BY id ASC`, [caseUid]),
        pool.query(`SELECT account_id, bank_id, account_view, available_balance, stolen_in, stolen_out, still_present, already_frozen, verdict_tier, verdict_score, verdict_reasons, unknowns FROM case_account_ledger WHERE case_uid = $1 ORDER BY stolen_in DESC`, [caseUid]),
        pool.query(`SELECT tx_ref, from_account, from_bank, to_account, to_bank, amount, memo, city_at FROM case_transfers WHERE case_uid = $1 ORDER BY city_at ASC`, [caseUid]),
        pool.query(`SELECT freeze_uid, city_freeze_id, bank_id, account_id, amount, kind, basis_doc_id, status, confirm_by, created_at, updated_at FROM freezes WHERE case_uid = $1 ORDER BY created_at ASC`, [caseUid]),
        pool.query(`SELECT action_uid, bank_id, action_type, request_payload, status, city_action_id, error_code, error_message, created_at, updated_at FROM outbox_actions WHERE case_uid = $1 ORDER BY created_at ASC`, [caseUid]),
        pool.query(`SELECT step_seq, step_type, city_time, real_time, input, result, status FROM case_timeline WHERE case_uid = $1 ORDER BY step_seq ASC`, [caseUid]),
        pool.query(`SELECT decision_id, account_id, bank_id, tier, score, reasons, doc_id, evidence_ids, confidence, unknowns, applied_correction_ids, city_time, real_time FROM case_decisions WHERE case_uid = $1 ORDER BY real_time DESC`, [caseUid]),
        pool.query(`SELECT call_id, purpose, model, prompt_tokens, completion_tokens, total_tokens, cost_usd::text, latency_ms, created_at FROM llm_calls WHERE case_uid = $1 ORDER BY created_at ASC`, [caseUid]),
        pool.query(
          `SELECT CASE WHEN kl.case_uid_a = $1 THEN kl.case_uid_b ELSE kl.case_uid_a END AS linked_case_uid,
                  kl.shared_account_id,
                  cs.city_case_id, cs.origin_bank_id, cs.status, cs.outcome, cs.total_stolen_amount
           FROM case_links kl
           JOIN cases cs ON cs.case_uid = (CASE WHEN kl.case_uid_a = $1 THEN kl.case_uid_b ELSE kl.case_uid_a END)
           WHERE kl.case_uid_a = $1 OR kl.case_uid_b = $1`,
          [caseUid]
        ),
        pool.query(`SELECT city_run_id, status, starts_at, ends_at FROM runs WHERE run_uid = $1`, [c.run_uid]),
      ]);

    const involvedBanksSet = new Set<BankId>([c.origin_bank_id]);
    for (const l of ledgerRes.rows as Array<{ bank_id: BankId }>) involvedBanksSet.add(l.bank_id);
    for (const t of txRes.rows as Array<{ from_bank: string; to_bank: string }>) {
      if (t.from_bank !== "CASH" && BankIdSchema.safeParse(t.from_bank).success) {
        involvedBanksSet.add(t.from_bank as BankId);
      }
      if (t.to_bank !== "CASH" && BankIdSchema.safeParse(t.to_bank).success) {
        involvedBanksSet.add(t.to_bank as BankId);
      }
    }

    const freezeSumByAcc = new Map<string, number>();
    for (const f of freezesRes.rows as Array<{ account_id: string; amount: string | number; status: string }>) {
      if (f.status === "ACTIVE" || f.status === "UNDER_REVIEW") {
        freezeSumByAcc.set(f.account_id, (freezeSumByAcc.get(f.account_id) ?? 0) + Number(f.amount));
      }
    }

    const rawRecord: RawCaseRecordForProjection = {
      caseUid: c.case_uid,
      originBankId: c.origin_bank_id,
      involvedBanks: Array.from(involvedBanksSet),
      status: c.status,
      outcome: c.outcome,
      totalStolenAmount: Number(c.total_stolen_amount),
      totalLlmCostUsd: Number(c.total_llm_cost_usd),
      urgent: c.urgent,
      unsure: c.unsure,
      customerMessage: msgsRes.rows.map((m) => maskPhoneNumbers(String(m.text ?? ""))).join("\n---\n") || null,
      files: (evRes.rows as Array<{ evidence_kind: string; evidence_id: string; text_content: string | null }>)
        .filter((e) => e.evidence_kind === "F")
        .map((e) => ({
          fileId: e.evidence_id,
          summary: e.text_content ? maskPhoneNumbers(e.text_content.slice(0, 200)) : undefined,
        })),
      accounts: (ledgerRes.rows as Array<{
        account_id: string;
        bank_id: BankId;
        stolen_in: string | number;
        stolen_out: string | number;
        still_present: string | number;
        verdict_tier: string | null;
      }>).map((l) => ({
        accountId: l.account_id,
        bankId: l.bank_id,
        stolenIn: Number(l.stolen_in),
        stolenOut: Number(l.stolen_out),
        stillPresent: Number(l.still_present),
        frozenAmount: freezeSumByAcc.get(l.account_id) ?? 0,
        verdict: l.verdict_tier,
      })),
      transfers: (txRes.rows as Array<{
        tx_ref: string;
        from_account: string;
        from_bank: string;
        to_account: string;
        to_bank: string;
        amount: string | number;
        city_at: Date;
        memo: string;
      }>).map((t) => ({
        txId: t.tx_ref,
        fromAccount: t.from_account,
        fromBankId: (t.from_bank === "CASH" || t.from_account === "CASH"
          ? "CASH"
          : BankIdSchema.safeParse(t.from_bank).success
            ? t.from_bank
            : "BCB") as BankId | "CASH",
        toAccount: t.to_account,
        toBankId: (t.to_bank === "CASH" || t.to_account === "CASH"
          ? "CASH"
          : BankIdSchema.safeParse(t.to_bank).success
            ? t.to_bank
            : "BCB") as BankId | "CASH",
        amount: Number(t.amount),
        cityTime: t.city_at.toISOString(),
        note: t.memo ? maskPhoneNumbers(t.memo) : null,
      })),
      actions: (actionsRes.rows as Array<{
        action_uid: string;
        bank_id: BankId | null;
        action_type: string;
        request_payload: Record<string, unknown>;
        status: string;
        error_code: string | null;
        created_at: Date;
      }>).map((a) => ({
        actionId: a.action_uid,
        bankId: a.bank_id ?? c.origin_bank_id,
        kind: a.action_type,
        accountId: typeof a.request_payload.account_id === "string" ? a.request_payload.account_id : null,
        amount: typeof a.request_payload.amount === "number" ? a.request_payload.amount : null,
        status: a.status,
        reason: a.error_code,
        docId: typeof a.request_payload.basis === "string" ? a.request_payload.basis : null,
        cityTime: a.created_at.toISOString(),
      })),
    };

    let projected: ReturnType<typeof projectCaseForViewer>;
    try {
      projected = projectCaseForViewer(rawRecord, auth.viewer);
    } catch (err) {
      return handleAuthError(reply, err, auth.viewer);
    }

    const viewerBank = auth.viewer.bankId;
    const isAdmin = auth.viewer.role === "admin";
    const isCustomerBank = isAdmin || c.origin_bank_id === viewerBank;

    const filteredFreezes = isAdmin
      ? freezesRes.rows
      : freezesRes.rows.filter((f) => f.bank_id === viewerBank);

    const freezeRequests = (actionsRes.rows as Array<{
      action_uid: string;
      bank_id: BankId | null;
      action_type: string;
      request_payload: Record<string, unknown>;
      status: string;
      error_code: string | null;
      error_message: string | null;
      created_at: Date;
      updated_at: Date;
    }>)
      .filter(
        (a) =>
          ["REQUEST_FREEZE", "CONFIRM_FREEZE", "RELEASE_FREEZE"].includes(a.action_type) &&
          (isAdmin || a.bank_id === viewerBank)
      )
      .map((a) => ({
        action_uid: a.action_uid,
        bank_id: a.bank_id ?? c.origin_bank_id,
        action_type: a.action_type,
        account_id: typeof a.request_payload.account_id === "string" ? a.request_payload.account_id : null,
        amount: typeof a.request_payload.amount === "number" ? a.request_payload.amount : null,
        basis: typeof a.request_payload.basis === "string" ? a.request_payload.basis : null,
        status: a.status,
        error_code: a.error_code,
        error_message: typeof a.error_message === "string" ? maskPhoneNumbers(a.error_message) : null,
        created_at: a.created_at,
        updated_at: a.updated_at,
      }));

    const correctionIds = Array.from(
      new Set(
        (decsRes.rows as Array<{ applied_correction_ids?: string[] }>).flatMap((d) =>
          Array.isArray(d.applied_correction_ids) ? d.applied_correction_ids : []
        )
      )
    );
    const corrMap = new Map<
      string,
      { correction_id: string; bank_id: string; account_id: string; suggested_adjustment: string; reason: string; created_at: Date }
    >();
    if (correctionIds.length > 0) {
      const corrRes = await pool.query<{
        correction_id: string;
        bank_id: string;
        account_id: string;
        suggested_adjustment: string;
        reason: string;
        created_at: Date;
      }>(
        `SELECT correction_id, bank_id, account_id, suggested_adjustment, reason, created_at
         FROM officer_corrections
         WHERE correction_id = ANY($1::uuid[])`,
        [correctionIds]
      );
      for (const row of corrRes.rows) {
        corrMap.set(row.correction_id, row);
      }
    }

    const freezeBasisByAccount = new Map<string, string>();
    for (const f of freezesRes.rows as Array<{ account_id: string; basis_doc_id: string; status: string }>) {
      if (f.account_id && f.basis_doc_id) {
        freezeBasisByAccount.set(f.account_id.toUpperCase(), f.basis_doc_id);
      }
    }
    for (const a of freezeRequests) {
      if (a.account_id && a.basis && !freezeBasisByAccount.has(a.account_id.toUpperCase())) {
        freezeBasisByAccount.set(a.account_id.toUpperCase(), a.basis);
      }
    }

    // Deduplicate to latest authoritative decision per account so multi-pass traces never spam 50+ repeated cards
    const latestDecisionByKey = new Map<string, (typeof decsRes.rows)[number] & { resolvedDocId: string | null }>();
    for (const d of decsRes.rows) {
      const key = d.account_id ? String(d.account_id).toUpperCase() : String(d.decision_id);
      const fallbackDoc =
        d.doc_id ??
        (d.account_id ? freezeBasisByAccount.get(String(d.account_id).toUpperCase()) ?? null : null);
      const existing = latestDecisionByKey.get(key);
      if (!existing) {
        latestDecisionByKey.set(key, { ...d, resolvedDocId: fallbackDoc });
      } else if (!existing.resolvedDocId && fallbackDoc) {
        existing.resolvedDocId = fallbackDoc;
      }
    }

    const filteredDecisions = Array.from(latestDecisionByKey.values()).map((d) => {
      const isOwnDecision = isAdmin || d.bank_id === viewerBank;
      const rawIds: string[] = Array.isArray(d.applied_correction_ids)
        ? d.applied_correction_ids
        : [];
      const resolvedCorrections = isOwnDecision
        ? rawIds
            .map((id) => corrMap.get(id))
            .filter((item): item is NonNullable<typeof item> => Boolean(item))
            .map((item) => ({
              correction_id: item.correction_id,
              suggested_adjustment: item.suggested_adjustment,
              reason: maskPhoneNumbers(item.reason),
              account_id: item.account_id,
            }))
        : [];

      if (!isOwnDecision) {
        return {
          decision_id: d.decision_id,
          bank_id: d.bank_id,
          account_id: d.account_id ? maskAccountForOtherBank(d.account_id) : null,
          tier: d.tier,
          score: d.score,
          confidence: d.confidence,
          reasons: [],
          doc_id: null,
          evidence_ids: [],
          unknowns: [],
          applied_corrections: [],
          restricted: true,
          restrictedToBank: d.bank_id,
          city_time: d.city_time,
          real_time: d.real_time,
        };
      }

      return {
        ...d,
        doc_id: d.resolvedDocId ?? d.doc_id,
        reasons: normalizeDecisionReasons(d.reasons),
        unknowns: Array.isArray(d.unknowns) ? sanitizeForLog(d.unknowns) : [],
        applied_corrections: resolvedCorrections,
        restricted: false,
        restrictedToBank: null,
      };
    });

    const filteredMessages = msgsRes.rows.map((m) => {
      const canReadMsg = isAdmin || m.bank_id === viewerBank || c.origin_bank_id === viewerBank;
      if (!canReadMsg) {
        return {
          city_message_id: m.city_message_id,
          bank_id: m.bank_id,
          customer_name: "Restricted",
          text: null,
          replied_text: null,
          attachments: [],
          extracted_claim: null,
          city_at: m.city_at,
          redacted: true,
          restrictedToBank: c.origin_bank_id,
        };
      }
      return {
        city_message_id: m.city_message_id,
        bank_id: m.bank_id,
        customer_name: maskPhoneNumbers(String(m.customer_name ?? "")),
        text: maskPhoneNumbers(String(m.text ?? "")),
        replied_text: m.replied_text ? maskPhoneNumbers(String(m.replied_text)) : null,
        attachments: Array.isArray(m.attachments) ? m.attachments : [],
        extracted_claim: m.extracted_claim ? sanitizeForLog(m.extracted_claim) : null,
        city_at: m.city_at,
        redacted: false,
        restrictedToBank: null,
      };
    });

    const evidenceFiles = isCustomerBank
      ? (evRes.rows as Array<{
          evidence_kind: string;
          evidence_id: string;
          source_message_id: string | null;
          text_content: string | null;
          file_meta: Record<string, unknown> | null;
        }>)
          .filter((e) => e.evidence_kind === "F")
          .map((e) => ({
            evidence_id: e.evidence_id,
            source_message_id: e.source_message_id,
            text_content: e.text_content ? maskPhoneNumbers(e.text_content) : null,
            file_meta: e.file_meta ? sanitizeForLog(e.file_meta) : null,
          }))
      : [];

    const sanitizeStep = (step: {
      step_seq: number;
      step_type: string;
      city_time: Date | null;
      real_time: Date;
      input: unknown;
      result: unknown;
      status: string;
    }) => {
      if (isAdmin) {
        return {
          ...step,
          input: sanitizeForLog(step.input),
          result: sanitizeForLog(step.result),
          restricted: false,
          restrictedToBank: null,
        };
      }
      const customerOnlyStep = /MESSAGE|CLAIM|CALLER|QA_REPLY|CASE_CLOSED/i.test(step.step_type);
      if (customerOnlyStep && !isCustomerBank) {
        return {
          step_seq: step.step_seq,
          step_type: step.step_type,
          city_time: step.city_time,
          real_time: step.real_time,
          status: step.status,
          input: { restricted: true, restrictedToBank: c.origin_bank_id },
          result: { restricted: true, restrictedToBank: c.origin_bank_id },
          restricted: true,
          restrictedToBank: c.origin_bank_id,
        };
      }
      return {
        step_seq: step.step_seq,
        step_type: step.step_type,
        city_time: step.city_time,
        real_time: step.real_time,
        status: step.status,
        input: mapUnknownToBankText(step.input, viewerBank, false, c.origin_bank_id),
        result: mapUnknownToBankText(step.result, viewerBank, false, c.origin_bank_id),
        restricted: false,
        restrictedToBank: null,
      };
    };

    const filteredLinks = (linksRes.rows as Array<{
      linked_case_uid: string;
      shared_account_id: string;
      city_case_id: string | null;
      origin_bank_id: BankId;
      status: string;
      outcome: string | null;
      total_stolen_amount: string | number;
    }>).map((lk) => {
      const bank = inferBankFromAccountId(lk.shared_account_id);
      return {
        linked_case_uid: lk.linked_case_uid,
        city_case_id: lk.city_case_id,
        origin_bank_id: lk.origin_bank_id,
        status: lk.status,
        outcome: lk.outcome,
        total_stolen_amount: Number(lk.total_stolen_amount),
        shared_account_id:
          isAdmin || bank === viewerBank
            ? lk.shared_account_id
            : maskAccountForOtherBank(lk.shared_account_id),
      };
    });

    const reportedAmount = Number(c.total_stolen_amount ?? 0);
    const ledgerTotal = (ledgerRes.rows as Array<{ still_present: string | number; already_frozen: string | number }>)
      .reduce((acc, l) => acc + Math.max(Number(l.still_present), Number(l.already_frozen)), 0);
    const tracedAmount = Math.max(reportedAmount, ledgerTotal);
    const frozenAmount = (freezesRes.rows as Array<{ amount: string | number; status: string; kind: string }>)
      .filter((f) => f.status === "ACTIVE" && f.kind === "PERMANENT")
      .reduce((acc, f) => acc + Number(f.amount), 0);
    const tempFrozenAmount = (freezesRes.rows as Array<{ amount: string | number; status: string; kind: string }>)
      .filter((f) => ["STARTING", "ACTIVE", "UNDER_REVIEW"].includes(f.status) && f.kind === "TEMPORARY")
      .reduce((acc, f) => acc + Number(f.amount), 0);

    const caseConfidence =
      decsRes.rows.some((d) => d.tier === "Uncertain") || c.unsure
        ? "Uncertain"
        : (decsRes.rows[0]?.tier ?? null);

    const permFreezesList = freezesRes.rows.filter((f) => f.status === "ACTIVE" && f.kind === "PERMANENT");
    const ownActiveFreezes = filteredFreezes.filter((f) => f.status === "ACTIVE");
    const ownActiveSum = ownActiveFreezes.reduce((s, f) => s + Number(f.amount), 0);
    const banksPathLabel = Array.from(involvedBanksSet).join(" -> ");
    const firstClaimSummary =
      msgsRes.rows
        .map((m) => (m.extracted_claim as { summary?: string } | null)?.summary)
        .find((s): s is string => Boolean(s)) ?? null;
    const safeFirstClaimSummary = firstClaimSummary ? maskPhoneNumbers(firstClaimSummary) : null;

    const plainSummary = isCustomerBank
      ? [
          safeFirstClaimSummary ? `${safeFirstClaimSummary}.` : null,
          `Trace across ${banksPathLabel}: ৳${frozenAmount.toLocaleString("en-US")} permanently frozen of ৳${reportedAmount.toLocaleString("en-US")} reported` +
            (permFreezesList.length > 0
              ? ` (${permFreezesList.map((f) => `${f.city_freeze_id} on ${f.account_id} under ${f.basis_doc_id}`).join(", ")}).`
              : "."),
          tempFrozenAmount > 0 ? `৳${tempFrozenAmount.toLocaleString("en-US")} currently in temporary hold.` : null,
          c.report_to_bank ? maskPhoneNumbers(c.report_to_bank) : null,
        ]
          .filter(Boolean)
          .join(" ")
      : `Cross-bank fraud trace from ${c.origin_bank_id} touching ${viewerBank}. Total reported: ৳${reportedAmount.toLocaleString("en-US")}; your bank holds ৳${ownActiveSum.toLocaleString("en-US")} frozen (${ownActiveFreezes.map((f) => `${f.city_freeze_id} on ${f.account_id} under ${f.basis_doc_id}`).join(", ") || "no active freeze"}). Customer messages & files restricted to ${c.origin_bank_id}.`;

    return reply.status(200).send({
      case: projected,
      meta: {
        cityCaseId: c.city_case_id,
        runUid: c.run_uid,
        cityRunId: runRes.rows[0]?.city_run_id ?? null,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
        closedAt: c.closed_at,
        reportedAmount,
        tracedAmount,
        frozenAmount,
        tempFrozenAmount,
        caseConfidence,
        summary: plainSummary,
        messageToCaller:
          isCustomerBank && c.message_to_caller ? maskPhoneNumbers(c.message_to_caller) : null,
        reportToBank:
          isCustomerBank && c.report_to_bank ? maskPhoneNumbers(c.report_to_bank) : null,
        filesRestrictedToBank: isCustomerBank ? null : c.origin_bank_id,
        extractedClaims: isCustomerBank
          ? msgsRes.rows.map((m) => sanitizeForLog(m.extracted_claim)).filter(Boolean)
          : [],
      },
      messages: filteredMessages,
      evidenceFiles,
      freezes: filteredFreezes,
      freezeRequests,
      decisions: filteredDecisions,
      timeline: timelineRes.rows.map(sanitizeStep),
      llmCalls: isAdmin ? llmRes.rows : [],
      linkedCases: filteredLinks,
    });
  });

  app.get("/api/cases/:caseUid/files/:fileId", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;
    const { caseUid, fileId } = request.params as { caseUid: string; fileId: string };
    if (!UUID_RE.test(caseUid)) {
      return reply.status(404).send({ error: "CASE_NOT_FOUND" });
    }

    const caseRow = await getCaseByUid(pool, caseUid);
    if (!caseRow) return reply.status(404).send({ error: "CASE_NOT_FOUND" });

    if (auth.viewer.role !== "admin" && auth.viewer.bankId !== caseRow.originBankId) {
      return reply.status(403).send({
        error: "FORBIDDEN",
        message: `Restricted to ${caseRow.originBankId}: only the customer's own bank can inspect attached files.`,
      });
    }

    const evRes = await pool.query<{ text_content: string | null; file_meta: Record<string, unknown> | null }>(
      `SELECT text_content, file_meta FROM case_evidence WHERE case_uid = $1 AND evidence_id = $2 LIMIT 1`,
      [caseUid, fileId]
    );

    const runRes = await pool.query<{ city_run_id: string }>(`SELECT city_run_id FROM runs WHERE run_uid = $1`, [
      caseRow.runUid,
    ]);
    const cityRunId = runRes.rows[0]?.city_run_id;

    if (options.cityClient && cityRunId) {
      try {
        const bytes = await options.cityClient.downloadRunFile(cityRunId, fileId);
        const contentType =
          typeof evRes.rows[0]?.file_meta?.content_type === "string"
            ? evRes.rows[0].file_meta.content_type
            : "application/pdf";
        return reply
          .header("Content-Type", contentType)
          .header("Content-Disposition", `inline; filename="${safeDownloadFilename(fileId)}"`)
          .send(Buffer.from(bytes));
      } catch {
        // Fallback to extracted text if Byte City file is unavailable or expired
      }
    }

    const fallbackText = evRes.rows[0]?.text_content;
    if (!fallbackText) {
      return reply.status(404).send({ error: "FILE_NOT_FOUND" });
    }
    return reply.header("Content-Type", "text/plain; charset=utf-8").send(maskPhoneNumbers(fallbackText));
  });

  // ---- Portal Actions: Flag Urgent/Unsure & Officer Manual Freeze Controls ----
  app.patch("/api/cases/:caseUid/flags", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;
    const { caseUid } = request.params as { caseUid: string };
    if (!UUID_RE.test(caseUid)) {
      return reply.status(404).send({ error: "CASE_NOT_FOUND" });
    }
    const body = z
      .object({
        urgent: z.boolean().optional(),
        unsure: z.boolean().optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID_BODY" });

    if (auth.viewer.role !== "admin") {
      const access = await isBankInvolvedInCase(pool, caseUid, auth.viewer.bankId!);
      if (!access.exists) return reply.status(404).send({ error: "CASE_NOT_FOUND" });
      if (!access.involved) {
        return reply.status(403).send({ error: "FORBIDDEN", message: "Case does not involve your bank." });
      }
    } else {
      const caseRow = await getCaseByUid(pool, caseUid);
      if (!caseRow) return reply.status(404).send({ error: "CASE_NOT_FOUND" });
    }

    await updateCaseFields(pool, caseUid, body.data);
    return reply.status(200).send({ ok: true });
  });

  app.post("/api/cases/:caseUid/manual-action", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;
    if (!options.cityClient) {
      return reply.status(503).send({ error: "CITY_CLIENT_UNAVAILABLE" });
    }
    const { caseUid } = request.params as { caseUid: string };
    if (!UUID_RE.test(caseUid)) {
      return reply.status(404).send({ error: "CASE_NOT_FOUND" });
    }
    const body = z
      .object({
        type: z.enum(["CONFIRM_FREEZE", "RELEASE_FREEZE"]),
        freezeId: z.string().min(1),
        basisOrReason: z.string().min(1),
        evidence: z.array(z.string()).default([]),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID_BODY" });

    const caseRow = await getCaseByUid(pool, caseUid);
    if (!caseRow || !caseRow.cityCaseId) {
      return reply.status(404).send({ error: "CASE_NOT_FOUND" });
    }
    const freeze = await findFreezeByCityId(pool, caseRow.runUid, body.data.freezeId);
    if (!freeze) {
      return reply.status(404).send({ error: "FREEZE_NOT_FOUND" });
    }
    if (auth.viewer.role !== "admin" && freeze.bankId !== auth.viewer.bankId) {
      return reply.status(403).send({ error: "FORBIDDEN", message: "Cannot act on another bank's freeze." });
    }

    const runRes = await pool.query<{ city_run_id: string }>(
      `SELECT city_run_id FROM runs WHERE run_uid = $1`,
      [caseRow.runUid]
    );
    const cityRunId = runRes.rows[0]?.city_run_id;
    if (!cityRunId) return reply.status(404).send({ error: "RUN_NOT_FOUND" });

    const action =
      body.data.type === "CONFIRM_FREEZE"
        ? {
            type: "CONFIRM_FREEZE" as const,
            freeze_id: freeze.cityFreezeId,
            basis: body.data.basisOrReason,
            evidence: body.data.evidence.length > 0 ? body.data.evidence : [freeze.accountId],
          }
        : {
            type: "RELEASE_FREEZE" as const,
            freeze_id: freeze.cityFreezeId,
            reason: body.data.basisOrReason,
            evidence: body.data.evidence.length > 0 ? body.data.evidence : [freeze.accountId],
          };

    const result = await submitCaseAction({
      pool,
      cityClient: options.cityClient,
      runUid: caseRow.runUid,
      cityRunId,
      caseUid,
      cityCaseId: caseRow.cityCaseId,
      bankId: freeze.bankId,
      action,
    });

    await appendCaseTimeline(pool, {
      runUid: caseRow.runUid,
      caseUid,
      stepType: `PORTAL_MANUAL_${body.data.type}`,
      input: { officer: auth.email, freezeId: freeze.cityFreezeId },
      result,
      status: result.outcome,
    });

    return reply.status(200).send({ ok: true, result });
  });

  // ---- Optional Task #4: Officer Verdict Corrections ----
  app.get("/api/corrections", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;

    const filterBank = auth.viewer.role === "bank_officer" ? auth.viewer.bankId : null;
    const res = await pool.query(
      filterBank
        ? `SELECT correction_id, case_uid, decision_id, bank_id, account_id, suggested_adjustment, reason, created_at
           FROM officer_corrections WHERE bank_id = $1 ORDER BY created_at DESC LIMIT 50`
        : `SELECT correction_id, case_uid, decision_id, bank_id, account_id, suggested_adjustment, reason, created_at
           FROM officer_corrections ORDER BY created_at DESC LIMIT 100`,
      filterBank ? [filterBank] : []
    );
    return reply.status(200).send({ corrections: res.rows });
  });

  app.post("/api/cases/:caseUid/corrections", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;
    const { caseUid } = request.params as { caseUid: string };
    if (!UUID_RE.test(caseUid)) {
      return reply.status(404).send({ error: "CASE_NOT_FOUND" });
    }
    const body = z
      .object({
        decisionId: z.string().uuid().optional(),
        accountId: z.string().min(2),
        bankId: BankIdSchema,
        suggestedAdjustment: z.enum(["up", "down"]),
        reason: z.string().trim().min(3).max(400),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID_BODY", issues: body.error.issues });

    if (auth.viewer.role !== "admin" && auth.viewer.bankId !== body.data.bankId) {
      return reply.status(403).send({ error: "FORBIDDEN", message: "Can only record corrections for your own bank." });
    }

    const access = await isBankInvolvedInCase(pool, caseUid, auth.viewer.bankId ?? body.data.bankId);
    if (!access.exists) {
      return reply.status(404).send({ error: "CASE_NOT_FOUND" });
    }
    if (auth.viewer.role !== "admin" && !access.involved) {
      return reply.status(403).send({ error: "FORBIDDEN", message: "Case does not involve your bank." });
    }

    let signalSignature: { accountId: string; tier?: string; reasonCodes: string[] } = {
      accountId: body.data.accountId,
      reasonCodes: [],
    };
    try {
      const decLookup = body.data.decisionId
        ? await pool.query<{ tier: string; reasons: unknown }>(
            `SELECT tier, reasons FROM case_decisions WHERE decision_id = $1 LIMIT 1`,
            [body.data.decisionId]
          )
        : await pool.query<{ tier: string; reasons: unknown }>(
            `SELECT tier, reasons FROM case_decisions WHERE case_uid = $1 AND account_id = $2 ORDER BY real_time DESC LIMIT 1`,
            [caseUid, body.data.accountId]
          );
      const decRow = decLookup.rows[0];
      if (decRow) {
        signalSignature = {
          accountId: body.data.accountId,
          tier: decRow.tier,
          reasonCodes: normalizeDecisionReasons(decRow.reasons)
            .map((r) => r.code)
            .filter((code) => !code.startsWith("OFFICER_CORRECTION_")),
        };
      }
    } catch {
      // keep minimal signature if lookup unavailable in mocks
    }

    const correctionId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO officer_corrections
         (correction_id, case_uid, decision_id, bank_id, account_id, signal_signature, verdict_was_wrong, suggested_adjustment, reason, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, TRUE, $7, $8, $9)`,
      [
        correctionId,
        caseUid,
        body.data.decisionId ?? null,
        body.data.bankId,
        body.data.accountId,
        JSON.stringify(signalSignature),
        body.data.suggestedAdjustment,
        body.data.reason,
        auth.userId,
      ]
    );

    return reply.status(201).send({ ok: true, correctionId });
  });

  // ---- Dynamic Bank Notices (Bank Portal) ----
  app.get("/api/notices", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;

    const filterBank = auth.viewer.role === "bank_officer" ? auth.viewer.bankId : null;
    const res = await pool.query(
      filterBank
        ? `SELECT notice_id, bank_id, title, body, active, created_at, updated_at FROM bank_notices WHERE bank_id = $1 ORDER BY created_at DESC`
        : `SELECT notice_id, bank_id, title, body, active, created_at, updated_at FROM bank_notices ORDER BY created_at DESC`,
      filterBank ? [filterBank] : []
    );
    return reply.status(200).send({ notices: res.rows });
  });

  app.post("/api/notices", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;

    const body = z
      .object({
        bankId: BankIdSchema,
        title: z.string().trim().min(2).max(120),
        body: z.string().trim().min(5).max(3000),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID_BODY", issues: body.error.issues });

    if (auth.viewer.role !== "admin" && auth.viewer.bankId !== body.data.bankId) {
      return reply.status(403).send({ error: "FORBIDDEN", message: "Can only publish notices for your own bank." });
    }

    const guard = validateBankNoticeSafe(body.data.title, body.data.body);
    if (!guard.safe) {
      return reply.status(400).send({
        error: "NOTICE_GUARDRAIL_BLOCKED",
        message: guard.reason ?? "Bank notices are informational only and cannot grant or alter freeze rules.",
      });
    }

    const noticeId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO bank_notices (notice_id, bank_id, title, body, active, created_by_user_id)
       VALUES ($1, $2, $3, $4, TRUE, $5)`,
      [noticeId, body.data.bankId, body.data.title, body.data.body, auth.userId]
    );

    return reply.status(201).send({ ok: true, noticeId });
  });

  app.patch("/api/notices/:noticeId", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;
    const { noticeId } = request.params as { noticeId: string };
    const body = z
      .object({
        active: z.boolean().optional(),
        title: z.string().trim().min(2).max(120).optional(),
        body: z.string().trim().min(5).max(3000).optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID_BODY" });

    const existing = await pool.query<{ bank_id: BankId; title: string; body: string }>(
      `SELECT bank_id, title, body FROM bank_notices WHERE notice_id = $1`,
      [noticeId]
    );
    const row = existing.rows[0];
    if (!row) return reply.status(404).send({ error: "NOTICE_NOT_FOUND" });

    if (auth.viewer.role !== "admin" && auth.viewer.bankId !== row.bank_id) {
      return reply.status(403).send({ error: "FORBIDDEN" });
    }

    if (body.data.title || body.data.body) {
      const guard = validateBankNoticeSafe(
        body.data.title ?? row.title,
        body.data.body ?? row.body
      );
      if (!guard.safe) {
        return reply.status(400).send({
          error: "NOTICE_GUARDRAIL_BLOCKED",
          message: guard.reason ?? "Bank notices cannot grant or override freeze authority.",
        });
      }
    }

    await pool.query(
      `UPDATE bank_notices
       SET active = COALESCE($2, active),
           title = COALESCE($3, title),
           body = COALESCE($4, body),
           updated_at = now()
       WHERE notice_id = $1`,
      [noticeId, body.data.active ?? null, body.data.title ?? null, body.data.body ?? null]
    );
    return reply.status(200).send({ ok: true });
  });

  app.delete("/api/notices/:noticeId", async (request, reply) => {
    const auth = await requireViewer(request, reply);
    if (!auth) return;
    const { noticeId } = request.params as { noticeId: string };
    const existing = await pool.query<{ bank_id: BankId }>(
      `SELECT bank_id FROM bank_notices WHERE notice_id = $1`,
      [noticeId]
    );
    const row = existing.rows[0];
    if (!row) return reply.status(404).send({ error: "NOTICE_NOT_FOUND" });
    if (auth.viewer.role !== "admin" && auth.viewer.bankId !== row.bank_id) {
      return reply.status(403).send({ error: "FORBIDDEN" });
    }
    await pool.query(`DELETE FROM bank_notices WHERE notice_id = $1`, [noticeId]);
    return reply.status(200).send({ ok: true });
  });
}
