import crypto from "node:crypto";
import type {
  AccountSignals,
  BankId,
  CaseOutcome,
  CityTransfer,
  ExtractedClaim,
  FreezeKind,
  FreezeStatus,
  MessageEventSchema,
  VerdictTier,
} from "@golden-hour/shared";
import type { z } from "zod";
import type { DbPool } from "../db/pool.js";
import type { AccountLedgerEntry } from "../trace/ledger.js";
import {
  filterSimilarCorrections,
  type DecisionReason,
  type OfficerCorrectionHint,
} from "../decide/verdict.js";

export type CityMessageEvent = z.infer<typeof MessageEventSchema>;

export interface CaseRow {
  caseUid: string;
  runUid: string;
  cityCaseId: string | null;
  originBankId: BankId;
  victimCustomerId: string | null;
  victimAccountId: string | null;
  status: "open" | "awaiting_info" | "awaiting_action" | "closed";
  outcome: CaseOutcome | null;
  totalStolenAmount: number;
  lastMovedAt: string | null;
  urgent: boolean;
  unsure: boolean;
  closedAt: string | null;
}

export interface CaseEvidenceRow {
  evidenceId: string;
  evidenceKind: "TX" | "ACCOUNT" | "ST" | "AP" | "F";
  sourceMessageId: string | null;
  accountId: string | null;
  textContent: string | null;
  fileMeta: Record<string, unknown> | null;
}

export interface FreezeRow {
  freezeUid: string;
  caseUid: string;
  cityFreezeId: string;
  bankId: BankId;
  accountId: string;
  amount: number;
  kind: FreezeKind;
  basisDocId: string;
  status: FreezeStatus;
  confirmBy: string | null;
  updatedAt?: string;
}

function mapCaseRow(row: {
  case_uid: string;
  run_uid: string;
  city_case_id: string | null;
  origin_bank_id: BankId;
  victim_customer_id: string | null;
  victim_account_id: string | null;
  status: "open" | "awaiting_info" | "awaiting_action" | "closed";
  outcome: CaseOutcome | null;
  total_stolen_amount: string | number;
  last_moved_at: Date | null;
  urgent: boolean;
  unsure: boolean;
  closed_at: Date | null;
}): CaseRow {
  return {
    caseUid: row.case_uid,
    runUid: row.run_uid,
    cityCaseId: row.city_case_id,
    originBankId: row.origin_bank_id,
    victimCustomerId: row.victim_customer_id,
    victimAccountId: row.victim_account_id,
    status: row.status,
    outcome: row.outcome,
    totalStolenAmount: Number(row.total_stolen_amount),
    lastMovedAt: row.last_moved_at ? row.last_moved_at.toISOString() : null,
    urgent: row.urgent,
    unsure: row.unsure,
    closedAt: row.closed_at ? row.closed_at.toISOString() : null,
  };
}

export async function isBankConnectedInRun(
  pool: DbPool,
  runUid: string,
  bankId: BankId
): Promise<boolean> {
  const res = await pool.query<{ connected: boolean }>(
    `SELECT connected FROM run_banks WHERE run_uid = $1 AND bank_id = $2`,
    [runUid, bankId]
  );
  return res.rows[0]?.connected ?? false;
}

export async function getCaseByUid(pool: DbPool, caseUid: string): Promise<CaseRow | null> {
  const res = await pool.query(
    `SELECT case_uid, run_uid, city_case_id, origin_bank_id, victim_customer_id,
            victim_account_id, status, outcome, total_stolen_amount, last_moved_at,
            urgent, unsure, closed_at
     FROM cases WHERE case_uid = $1`,
    [caseUid]
  );
  const row = res.rows[0];
  return row ? mapCaseRow(row) : null;
}

export async function getCaseByCityId(
  pool: DbPool,
  runUid: string,
  cityCaseId: string
): Promise<CaseRow | null> {
  const res = await pool.query(
    `SELECT case_uid, run_uid, city_case_id, origin_bank_id, victim_customer_id,
            victim_account_id, status, outcome, total_stolen_amount, last_moved_at,
            urgent, unsure, closed_at
     FROM cases WHERE run_uid = $1 AND city_case_id = $2`,
    [runUid, cityCaseId]
  );
  const row = res.rows[0];
  return row ? mapCaseRow(row) : null;
}

export async function findCaseByMessageId(
  pool: DbPool,
  runUid: string,
  cityMessageId: string
): Promise<CaseRow | null> {
  const res = await pool.query(
    `SELECT c.case_uid, c.run_uid, c.city_case_id, c.origin_bank_id, c.victim_customer_id,
            c.victim_account_id, c.status, c.outcome, c.total_stolen_amount, c.last_moved_at,
            c.urgent, c.unsure, c.closed_at
     FROM case_messages m
     JOIN cases c ON c.case_uid = m.case_uid
     WHERE m.run_uid = $1 AND m.city_message_id = $2
     LIMIT 1`,
    [runUid, cityMessageId]
  );
  const row = res.rows[0];
  return row ? mapCaseRow(row) : null;
}

export async function createOrFindCaseForMessage(
  pool: DbPool,
  params: {
    runUid: string;
    cityCaseId: string;
    originBankId: BankId;
    victimCustomerId: string;
    victimAccountId: string | null;
    totalStolenAmount: number;
  }
): Promise<CaseRow> {
  const existing = await getCaseByCityId(pool, params.runUid, params.cityCaseId);
  if (existing) return existing;

  const caseUid = crypto.randomUUID();
  const res = await pool.query(
    `INSERT INTO cases
       (case_uid, run_uid, city_case_id, origin_bank_id, victim_customer_id, victim_account_id,
        status, total_stolen_amount)
     VALUES ($1, $2, $3, $4, $5, $6, 'open', $7)
     ON CONFLICT (run_uid, city_case_id) DO UPDATE SET updated_at = now()
     RETURNING case_uid, run_uid, city_case_id, origin_bank_id, victim_customer_id,
               victim_account_id, status, outcome, total_stolen_amount, last_moved_at,
               urgent, unsure, closed_at`,
    [
      caseUid,
      params.runUid,
      params.cityCaseId,
      params.originBankId,
      params.victimCustomerId,
      params.victimAccountId,
      Math.max(0, Math.round(params.totalStolenAmount)),
    ]
  );
  return mapCaseRow(res.rows[0]!);
}

export async function saveCaseMessage(
  pool: DbPool,
  params: {
    runUid: string;
    caseUid: string | null;
    event: CityMessageEvent;
    extractedClaim: ExtractedClaim | null;
    repliedText?: string | null;
  }
): Promise<void> {
  const { runUid, caseUid, event, extractedClaim, repliedText = null } = params;
  await pool.query(
    `INSERT INTO case_messages
       (run_uid, case_uid, city_message_id, bank_id, customer_id, customer_name,
        customer_accounts, text, transfer_ref, attachments, extracted_claim, city_at, replied_text)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::jsonb, $11::jsonb, $12, $13)
     ON CONFLICT (run_uid, city_message_id) DO UPDATE SET
       case_uid = COALESCE(EXCLUDED.case_uid, case_messages.case_uid),
       extracted_claim = COALESCE(EXCLUDED.extracted_claim, case_messages.extracted_claim),
       replied_text = COALESCE(EXCLUDED.replied_text, case_messages.replied_text)`,
    [
      runUid,
      caseUid,
      event.id,
      event.bank,
      event.customer.id,
      event.customer.name,
      JSON.stringify(event.customer.accounts),
      event.text,
      event.transfer_ref,
      JSON.stringify(event.attachments),
      extractedClaim ? JSON.stringify(extractedClaim) : null,
      event.at,
      repliedText,
    ]
  );
}

export async function recordCaseEvidence(
  pool: DbPool,
  params: {
    runUid: string;
    caseUid: string;
    evidenceId: string;
    evidenceKind: "TX" | "ACCOUNT" | "ST" | "AP" | "F";
    sourceMessageId?: string | null;
    accountId?: string | null;
    textContent?: string | null;
    fileMeta?: Record<string, unknown> | null;
  }
): Promise<void> {
  await pool.query(
    `INSERT INTO case_evidence
       (run_uid, case_uid, evidence_id, evidence_kind, source_message_id, account_id, text_content, file_meta)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
     ON CONFLICT (run_uid, case_uid, evidence_id) DO NOTHING`,
    [
      params.runUid,
      params.caseUid,
      params.evidenceId,
      params.evidenceKind,
      params.sourceMessageId ?? null,
      params.accountId ?? null,
      params.textContent ?? null,
      params.fileMeta ? JSON.stringify(params.fileMeta) : null,
    ]
  );
}

export async function listCaseEvidence(
  pool: DbPool,
  caseUid: string
): Promise<CaseEvidenceRow[]> {
  const res = await pool.query<{
    evidence_id: string;
    evidence_kind: "TX" | "ACCOUNT" | "ST" | "AP" | "F";
    source_message_id: string | null;
    account_id: string | null;
    text_content: string | null;
    file_meta: Record<string, unknown> | null;
  }>(
    `SELECT evidence_id, evidence_kind, source_message_id, account_id, text_content, file_meta
     FROM case_evidence
     WHERE case_uid = $1
     ORDER BY id ASC`,
    [caseUid]
  );
  return res.rows.map((r) => ({
    evidenceId: r.evidence_id,
    evidenceKind: r.evidence_kind,
    sourceMessageId: r.source_message_id,
    accountId: r.account_id,
    textContent: r.text_content,
    fileMeta: r.file_meta,
  }));
}

export async function upsertCaseTransfer(
  pool: DbPool,
  runUid: string,
  caseUid: string,
  transfer: CityTransfer
): Promise<void> {
  await pool.query(
    `INSERT INTO case_transfers
       (run_uid, case_uid, tx_ref, from_account, from_bank, to_account, to_bank, amount, memo, city_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (case_uid, tx_ref) DO NOTHING`,
    [
      runUid,
      caseUid,
      transfer.ref,
      transfer.from_account,
      transfer.from_bank,
      transfer.to_account,
      transfer.to_bank,
      transfer.amount,
      transfer.memo ?? "",
      transfer.at,
    ]
  );
}

export async function saveAccountLedgerEntry(
  pool: DbPool,
  params: {
    runUid: string;
    caseUid: string;
    state: AccountLedgerEntry;
    accountView: "FULL" | "LIMITED" | null;
    tier?: VerdictTier | null;
    score?: number | null;
    reasons?: string[];
    unknowns?: string[];
  }
): Promise<void> {
  const { runUid, caseUid, state, accountView } = params;
  await pool.query(
    `INSERT INTO case_account_ledger
       (case_uid, run_uid, account_id, bank_id, account_view, available_balance,
        stolen_in, stolen_out, still_present, already_frozen,
        verdict_tier, verdict_score, verdict_reasons, unknowns, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14::jsonb, now())
     ON CONFLICT (case_uid, account_id) DO UPDATE SET
       account_view = COALESCE(EXCLUDED.account_view, case_account_ledger.account_view),
       available_balance = COALESCE(EXCLUDED.available_balance, case_account_ledger.available_balance),
       stolen_in = EXCLUDED.stolen_in,
       stolen_out = EXCLUDED.stolen_out,
       still_present = EXCLUDED.still_present,
       already_frozen = EXCLUDED.already_frozen,
       verdict_tier = COALESCE(EXCLUDED.verdict_tier, case_account_ledger.verdict_tier),
       verdict_score = COALESCE(EXCLUDED.verdict_score, case_account_ledger.verdict_score),
       verdict_reasons = CASE WHEN EXCLUDED.verdict_tier IS NOT NULL THEN EXCLUDED.verdict_reasons ELSE case_account_ledger.verdict_reasons END,
       unknowns = CASE WHEN EXCLUDED.verdict_tier IS NOT NULL THEN EXCLUDED.unknowns ELSE case_account_ledger.unknowns END,
       updated_at = now()`,
    [
      caseUid,
      runUid,
      state.accountId,
      state.bankId,
      accountView,
      state.availableBalance,
      state.stolenIn,
      state.stolenOut,
      state.stillPresent,
      state.alreadyFrozen,
      params.tier ?? null,
      params.score ?? null,
      JSON.stringify(params.reasons ?? []),
      JSON.stringify(params.unknowns ?? []),
    ]
  );
}

export async function linkSharedAccountCases(
  pool: DbPool,
  runUid: string,
  accountId: string,
  newCaseUid: string
): Promise<string[]> {
  const peers = await pool.query<{ case_uid: string }>(
    `SELECT DISTINCT case_uid FROM case_account_ledger WHERE run_uid = $1 AND account_id = $2 AND case_uid <> $3`,
    [runUid, accountId, newCaseUid]
  );
  const linked: string[] = [];
  for (const row of peers.rows) {
    const [a, b] = newCaseUid < row.case_uid ? [newCaseUid, row.case_uid] : [row.case_uid, newCaseUid];
    await pool.query(
      `INSERT INTO case_links (run_uid, case_uid_a, case_uid_b, shared_account_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (run_uid, case_uid_a, case_uid_b, shared_account_id) DO NOTHING`,
      [runUid, a, b, accountId]
    );
    linked.push(row.case_uid);
  }
  return linked;
}

export async function findOpenCasesMatchingClaimOrAccount(
  pool: DbPool,
  params: {
    runUid: string;
    txRefs: string[];
    customerId: string;
    accountIds: string[];
    claimText?: string;
    claimAmount?: number | null;
  }
): Promise<{
  sameCallerOpenCase: CaseRow | null;
  duplicateTxCases: CaseRow[];
  sharedAccountCaseUids: string[];
  coCallerNamedCase: CaseRow | null;
}> {
  const sameCustomerRes = await pool.query(
    `SELECT case_uid, run_uid, city_case_id, origin_bank_id, victim_customer_id,
            victim_account_id, status, outcome, total_stolen_amount, last_moved_at,
            urgent, unsure, closed_at
     FROM cases
     WHERE run_uid = $1 AND victim_customer_id = $2 AND status <> 'closed'
     ORDER BY created_at DESC
     LIMIT 1`,
    [params.runUid, params.customerId]
  );

  const txCases: CaseRow[] = [];
  if (params.txRefs.length > 0) {
    const txRes = await pool.query(
      `SELECT DISTINCT c.case_uid, c.run_uid, c.city_case_id, c.origin_bank_id, c.victim_customer_id,
              c.victim_account_id, c.status, c.outcome, c.total_stolen_amount, c.last_moved_at,
              c.urgent, c.unsure, c.closed_at
       FROM cases c
       LEFT JOIN case_transfers t ON t.case_uid = c.case_uid
       LEFT JOIN case_evidence e ON e.case_uid = c.case_uid
       WHERE c.run_uid = $1 AND (t.tx_ref = ANY($2::text[]) OR e.evidence_id = ANY($2::text[]))`,
      [params.runUid, params.txRefs]
    );
    for (const r of txRes.rows) txCases.push(mapCaseRow(r));
  }

  const sharedAccountCaseUids: string[] = [];
  if (params.accountIds.length > 0) {
    const accRes = await pool.query<{ case_uid: string }>(
      `SELECT DISTINCT case_uid FROM case_account_ledger WHERE run_uid = $1 AND account_id = ANY($2::text[])`,
      [params.runUid, params.accountIds]
    );
    for (const r of accRes.rows) sharedAccountCaseUids.push(r.case_uid);
  }

  // Co-caller matching (e.g. daughter reporting theft for mother "Rahima Khatun" of same 85,000 Tk)
  let coCallerNamedCase: CaseRow | null = null;
  if (params.claimText) {
    const lowerText = params.claimText.toLowerCase();
    const openMsgsRes = await pool.query<{
      case_uid: string;
      run_uid: string;
      city_case_id: string | null;
      origin_bank_id: BankId;
      victim_customer_id: string | null;
      victim_account_id: string | null;
      status: "open" | "awaiting_info" | "awaiting_action" | "closed";
      outcome: CaseRow["outcome"];
      total_stolen_amount: string | number;
      last_moved_at: Date | null;
      urgent: boolean;
      unsure: boolean;
      closed_at: Date | null;
      customer_name: string;
    }>(
      `SELECT c.case_uid, c.run_uid, c.city_case_id, c.origin_bank_id, c.victim_customer_id,
              c.victim_account_id, c.status, c.outcome, c.total_stolen_amount, c.last_moved_at,
              c.urgent, c.unsure, c.closed_at, m.customer_name
       FROM cases c
       JOIN case_messages m ON m.case_uid = c.case_uid
       WHERE c.run_uid = $1 AND c.status <> 'closed'
       ORDER BY c.created_at DESC`,
      [params.runUid]
    );
    for (const r of openMsgsRes.rows) {
      const victimName = r.customer_name.trim().toLowerCase();
      if (victimName.length >= 4 && lowerText.includes(victimName)) {
        const amtOk =
          params.claimAmount === null ||
          params.claimAmount === undefined ||
          Number(r.total_stolen_amount) === 0 ||
          Math.abs(Number(r.total_stolen_amount) - params.claimAmount) <=
            Math.max(100, params.claimAmount * 0.05);
        if (amtOk) {
          coCallerNamedCase = mapCaseRow(r);
          break;
        }
      }
    }
  }

  return {
    sameCallerOpenCase: sameCustomerRes.rows[0] ? mapCaseRow(sameCustomerRes.rows[0]) : null,
    duplicateTxCases: txCases,
    sharedAccountCaseUids,
    coCallerNamedCase,
  };
}

export async function appendCaseTimeline(
  pool: DbPool,
  params: {
    runUid: string;
    caseUid: string;
    stepType: string;
    cityTime?: string | null;
    input?: unknown;
    result?: unknown;
    status: string;
  }
): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('timeline'), hashtext($1))`, [
      params.caseUid,
    ]);
    const nextRes = await client.query<{ next_seq: number }>(
      `SELECT COALESCE(MAX(step_seq), 0) + 1 AS next_seq FROM case_timeline WHERE case_uid = $1`,
      [params.caseUid]
    );
    const seq = nextRes.rows[0]?.next_seq ?? 1;
    await client.query(
      `INSERT INTO case_timeline (case_uid, run_uid, step_seq, step_type, city_time, input, result, status)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)`,
      [
        params.caseUid,
        params.runUid,
        seq,
        params.stepType,
        params.cityTime ?? null,
        JSON.stringify(params.input ?? {}),
        JSON.stringify(params.result ?? {}),
        params.status,
      ]
    );
    await client.query("COMMIT");
    return seq;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function recordCaseDecision(
  pool: DbPool,
  params: {
    caseUid: string;
    runUid: string;
    accountId: string | null;
    bankId: BankId | null;
    tier: VerdictTier;
    score: number;
    reasons: Array<DecisionReason | string>;
    docId: string | null;
    evidenceIds: string[];
    confidence: number;
    unknowns: string[];
    appliedCorrectionIds: string[];
    cityTime: string | null;
  }
): Promise<void> {
  if (params.accountId) {
    const prev = await pool.query<{
      tier: string;
      score: number;
      doc_id: string | null;
      applied_correction_ids: unknown;
    }>(
      `SELECT tier, score, doc_id, applied_correction_ids
       FROM case_decisions
       WHERE case_uid = $1 AND account_id = $2
       ORDER BY real_time DESC
       LIMIT 1`,
      [params.caseUid, params.accountId]
    );
    const last = prev.rows[0];
    if (
      last &&
      last.tier === params.tier &&
      last.score === params.score &&
      (last.doc_id ?? null) === (params.docId ?? null) &&
      JSON.stringify(last.applied_correction_ids ?? []) ===
        JSON.stringify(params.appliedCorrectionIds)
    ) {
      return;
    }
  }

  await pool.query(
    `INSERT INTO case_decisions
       (decision_id, case_uid, run_uid, account_id, bank_id, tier, score, reasons,
        doc_id, evidence_ids, confidence, unknowns, applied_correction_ids, city_time)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10::jsonb, $11, $12::jsonb, $13::jsonb, $14)`,
    [
      crypto.randomUUID(),
      params.caseUid,
      params.runUid,
      params.accountId,
      params.bankId,
      params.tier,
      params.score,
      JSON.stringify(params.reasons),
      params.docId,
      JSON.stringify(params.evidenceIds),
      params.confidence,
      JSON.stringify(params.unknowns),
      JSON.stringify(params.appliedCorrectionIds),
      params.cityTime,
    ]
  );
}

export async function loadOfficerCorrections(
  pool: DbPool,
  bankId: BankId,
  context?: { accountId?: string | null; signals?: AccountSignals }
): Promise<OfficerCorrectionHint[]> {
  const res = await pool.query<{
    correction_id: string;
    account_id: string | null;
    signal_signature: { accountId?: string; tier?: string; reasonCodes?: string[] } | null;
    verdict_was_wrong: boolean;
    suggested_adjustment: "up" | "down";
    reason: string;
  }>(
    `SELECT correction_id, account_id, signal_signature, verdict_was_wrong, suggested_adjustment, reason
     FROM officer_corrections
     WHERE bank_id = $1
     ORDER BY created_at DESC
     LIMIT 30`,
    [bankId]
  );
  const candidates = res.rows.map((r) => ({
    correctionId: r.correction_id,
    accountId: r.account_id,
    signalSignature: r.signal_signature,
    verdictWasWrong: r.verdict_was_wrong,
    suggestedAdjustment: r.suggested_adjustment,
    reason: r.reason,
  }));
  return context ? filterSimilarCorrections(candidates, context) : candidates.slice(0, 2);
}

export async function updateCaseFields(
  pool: DbPool,
  caseUid: string,
  fields: {
    status?: "open" | "awaiting_info" | "awaiting_action" | "closed";
    outcome?: CaseOutcome | null;
    messageToCaller?: string | null;
    reportToBank?: string | null;
    totalStolenAmount?: number;
    victimAccountId?: string | null;
    lastMovedAt?: string | null;
    urgent?: boolean;
    unsure?: boolean;
    closedAt?: string | null;
  }
): Promise<void> {
  await pool.query(
    `UPDATE cases SET
       status = COALESCE($2, status),
       outcome = COALESCE($3, outcome),
       message_to_caller = COALESCE($4, message_to_caller),
       report_to_bank = COALESCE($5, report_to_bank),
       total_stolen_amount = COALESCE($6, total_stolen_amount),
       victim_account_id = COALESCE($7, victim_account_id),
       last_moved_at = COALESCE($8, last_moved_at),
       urgent = COALESCE($9, urgent),
       unsure = COALESCE($10, unsure),
       closed_at = COALESCE($11, closed_at),
       updated_at = now()
     WHERE case_uid = $1`,
    [
      caseUid,
      fields.status ?? null,
      fields.outcome ?? null,
      fields.messageToCaller ?? null,
      fields.reportToBank ?? null,
      fields.totalStolenAmount !== undefined ? Math.max(0, Math.round(fields.totalStolenAmount)) : null,
      fields.victimAccountId ?? null,
      fields.lastMovedAt ?? null,
      fields.urgent ?? null,
      fields.unsure ?? null,
      fields.closedAt ?? null,
    ]
  );
}

export async function refreshCaseLlmCostTotal(pool: DbPool, caseUid: string): Promise<void> {
  await pool.query(
    `UPDATE cases SET
       total_llm_cost_usd = COALESCE((SELECT SUM(cost_usd) FROM llm_calls WHERE case_uid = $1), 0),
       updated_at = now()
     WHERE case_uid = $1`,
    [caseUid]
  );
}

export async function upsertFreeze(
  pool: DbPool,
  params: {
    runUid: string;
    caseUid: string;
    cityFreezeId: string;
    bankId: BankId;
    accountId: string;
    amount: number;
    kind: FreezeKind;
    basisDocId: string;
    status: FreezeStatus;
    confirmBy?: string | null;
  }
): Promise<void> {
  await pool.query(
    `INSERT INTO freezes
       (freeze_uid, run_uid, case_uid, city_freeze_id, bank_id, account_id, amount, kind, basis_doc_id, status, confirm_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (run_uid, city_freeze_id) DO UPDATE SET
       amount = EXCLUDED.amount,
       kind = EXCLUDED.kind,
       basis_doc_id = EXCLUDED.basis_doc_id,
       status = EXCLUDED.status,
       confirm_by = COALESCE(EXCLUDED.confirm_by, freezes.confirm_by),
       updated_at = now()`,
    [
      crypto.randomUUID(),
      params.runUid,
      params.caseUid,
      params.cityFreezeId,
      params.bankId,
      params.accountId,
      Math.round(params.amount),
      params.kind,
      params.basisDocId,
      params.status,
      params.confirmBy ?? null,
    ]
  );
}

export async function listCaseFreezes(pool: DbPool, caseUid: string): Promise<FreezeRow[]> {
  const res = await pool.query<{
    freeze_uid: string;
    case_uid: string;
    city_freeze_id: string;
    bank_id: BankId;
    account_id: string;
    amount: string | number;
    kind: FreezeKind;
    basis_doc_id: string;
    status: FreezeStatus;
    confirm_by: Date | null;
    updated_at: Date;
  }>(
    `SELECT freeze_uid, case_uid, city_freeze_id, bank_id, account_id, amount, kind, basis_doc_id, status, confirm_by, updated_at
     FROM freezes WHERE case_uid = $1 ORDER BY created_at ASC`,
    [caseUid]
  );
  return res.rows.map((r) => ({
    freezeUid: r.freeze_uid,
    caseUid: r.case_uid,
    cityFreezeId: r.city_freeze_id,
    bankId: r.bank_id,
    accountId: r.account_id,
    amount: Number(r.amount),
    kind: r.kind,
    basisDocId: r.basis_doc_id,
    status: r.status,
    confirmBy: r.confirm_by ? r.confirm_by.toISOString() : null,
    updatedAt: r.updated_at.toISOString(),
  }));
}

export async function findFreezeByCityId(
  pool: DbPool,
  runUid: string,
  cityFreezeId: string
): Promise<FreezeRow | null> {
  const res = await pool.query<{
    freeze_uid: string;
    case_uid: string;
    city_freeze_id: string;
    bank_id: BankId;
    account_id: string;
    amount: string | number;
    kind: FreezeKind;
    basis_doc_id: string;
    status: FreezeStatus;
    confirm_by: Date | null;
    updated_at: Date;
  }>(
    `SELECT freeze_uid, case_uid, city_freeze_id, bank_id, account_id, amount, kind, basis_doc_id, status, confirm_by, updated_at
     FROM freezes WHERE run_uid = $1 AND city_freeze_id = $2`,
    [runUid, cityFreezeId]
  );
  const r = res.rows[0];
  return r
    ? {
        freezeUid: r.freeze_uid,
        caseUid: r.case_uid,
        cityFreezeId: r.city_freeze_id,
        bankId: r.bank_id,
        accountId: r.account_id,
        amount: Number(r.amount),
        kind: r.kind,
        basisDocId: r.basis_doc_id,
        status: r.status,
        confirmBy: r.confirm_by ? r.confirm_by.toISOString() : null,
        updatedAt: r.updated_at.toISOString(),
      }
    : null;
}

export async function updateFreezeStatus(
  pool: DbPool,
  runUid: string,
  cityFreezeId: string,
  status: FreezeStatus,
  kind?: FreezeKind
): Promise<void> {
  await pool.query(
    `UPDATE freezes
     SET status = $3,
         kind = COALESCE($4, kind),
         updated_at = now()
     WHERE run_uid = $1 AND city_freeze_id = $2`,
    [runUid, cityFreezeId, status, kind ?? null]
  );
}

export async function upsertWatch(
  pool: DbPool,
  params: {
    runUid: string;
    caseUid: string;
    cityActionId: string | null;
    accountId: string;
    bankId: BankId;
    endsAt: string | null;
    active: boolean;
  }
): Promise<void> {
  await pool.query(
    `INSERT INTO watches (watch_uid, run_uid, case_uid, city_action_id, account_id, bank_id, ends_at, active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      crypto.randomUUID(),
      params.runUid,
      params.caseUid,
      params.cityActionId,
      params.accountId,
      params.bankId,
      params.endsAt,
      params.active,
    ]
  );
}

export async function deactivateCaseWatches(pool: DbPool, caseUid: string): Promise<void> {
  await pool.query(`UPDATE watches SET active = FALSE WHERE case_uid = $1 AND active = TRUE`, [
    caseUid,
  ]);
}

export async function listActiveCaseWatches(
  pool: DbPool,
  caseUid: string
): Promise<Array<{ accountId: string; endsAt: string | null }>> {
  const res = await pool.query<{ account_id: string; ends_at: Date | null }>(
    `SELECT account_id, ends_at FROM watches WHERE case_uid = $1 AND active = TRUE`,
    [caseUid]
  );
  return res.rows.map((r) => ({
    accountId: r.account_id,
    endsAt: r.ends_at ? r.ends_at.toISOString() : null,
  }));
}
