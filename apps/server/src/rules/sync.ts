import crypto from "node:crypto";
import type { BankId, CityDocument } from "@golden-hour/shared";
import type { ByteCityClient } from "../city/client.js";
import type { DbPool } from "../db/pool.js";
import type { LlmCallResult, LlmProvider } from "../llm/provider.js";
import { logger } from "../records/logger.js";
import { transcribeScannedPdfWithVision } from "./ocr.js";
import { extractPdfText } from "./pdf.js";
import {
  RuleCardSchema,
  compileDocumentToRuleCards,
  isAuthorizedIssuer,
  type RuleCard,
} from "./ruleCards.js";

export interface SyncDocumentsSummary {
  totalDocs: number;
  authorizedDocs: number;
  unauthorizedDocs: number;
  downloadedPdfs: number;
  ocrDocuments: number;
  compiledDocs: number;
  totalRuleCards: number;
  totalCostUsd: number;
}

export interface StoredDocumentRow {
  docId: string;
  issuer: string;
  isAuthorizedIssuer: boolean;
  title: string;
  issuedDate: string | null;
  effectiveDate: string | null;
  replacesDocId: string | null;
  format: "TEXT" | "PDF";
  extractedText: string;
}

export interface BankNoticeDoc {
  noticeId: string;
  bankId: BankId;
  title: string;
  body: string;
}

export async function recordLlmCall(
  pool: DbPool,
  params: {
    runUid?: string | null;
    caseUid?: string | null;
    purpose: string;
    llmCall: LlmCallResult;
  }
): Promise<void> {
  if (params.llmCall.model === "none" || params.llmCall.totalTokens === 0) return;
  await pool.query(
    `INSERT INTO llm_calls
       (call_id, run_uid, case_uid, purpose, model, prompt_tokens, completion_tokens, total_tokens, cost_usd, latency_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      crypto.randomUUID(),
      params.runUid ?? null,
      params.caseUid ?? null,
      params.purpose,
      params.llmCall.model,
      params.llmCall.promptTokens,
      params.llmCall.completionTokens,
      params.llmCall.totalTokens,
      params.llmCall.costUsd,
      params.llmCall.latencyMs,
    ]
  );
}

async function extractTextFromCityDocument(params: {
  doc: CityDocument;
  cityClient: ByteCityClient;
  llmProvider: LlmProvider;
  runId?: string;
}): Promise<{
  format: "TEXT" | "PDF";
  text: string;
  pdfBase64: string | null;
  downloadedPdf: boolean;
  usedOcr: boolean;
  ocrCall: LlmCallResult | null;
}> {
  const { doc, cityClient, llmProvider, runId } = params;
  if (doc.body !== null) {
    return {
      format: "TEXT",
      text: doc.body,
      pdfBase64: null,
      downloadedPdf: false,
      usedOcr: false,
      ocrCall: null,
    };
  }

  const bucketKey = runId ? `run:${runId}` : "documents";
  const bytes = doc.attachment?.url
    ? await cityClient.downloadAttachmentUrl(doc.attachment.url, bucketKey)
    : await cityClient.downloadDocumentFile(doc.id);

  const pdfRes = await extractPdfText(bytes);
  let text = pdfRes.text;
  let usedOcr = false;
  let ocrCall: LlmCallResult | null = null;

  if (pdfRes.isScannedLikely) {
    usedOcr = true;
    const ocr = await transcribeScannedPdfWithVision(bytes, llmProvider, doc.id);
    text = ocr.text || "[Scanned PDF: vision transcription returned empty]";
    ocrCall = ocr.llmCall;
  }

  return {
    format: "PDF",
    text,
    pdfBase64: Buffer.from(bytes).toString("base64"),
    downloadedPdf: true,
    usedOcr,
    ocrCall,
  };
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>
): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (index < items.length) {
      const current = items[index]!;
      index += 1;
      await fn(current);
    }
  });
  await Promise.all(workers);
}

/**
 * Syncs all official /v1/documents into PostgreSQL bank_documents and compiles rule_cards
 * cleanly for authorized issuers (BCB, DOEL, NEON, OHB, SKY, CITY).
 * Documents already stored & compiled are reused at zero LLM cost.
 */
export async function syncCityDocuments(params: {
  cityClient: ByteCityClient;
  pool: DbPool;
  llmProvider: LlmProvider;
  forceRecompile?: boolean;
  concurrency?: number;
}): Promise<SyncDocumentsSummary> {
  const { cityClient, pool, llmProvider, forceRecompile = false, concurrency = 4 } = params;
  const docs = await cityClient.listAllDocuments();

  const existingDocsRes = await pool.query<{
    doc_id: string;
    extracted_text: string | null;
    format: "TEXT" | "PDF";
  }>(`SELECT doc_id, extracted_text, format FROM bank_documents`);
  const existingDocs = new Map(existingDocsRes.rows.map((r) => [r.doc_id, r]));

  const existingCardsRes = await pool.query<{ doc_id: string; cnt: number }>(
    `SELECT doc_id, count(*)::int AS cnt FROM rule_cards GROUP BY doc_id`
  );
  const compiledCountMap = new Map(existingCardsRes.rows.map((r) => [r.doc_id, r.cnt]));

  const summary: SyncDocumentsSummary = {
    totalDocs: docs.length,
    authorizedDocs: 0,
    unauthorizedDocs: 0,
    downloadedPdfs: 0,
    ocrDocuments: 0,
    compiledDocs: 0,
    totalRuleCards: 0,
    totalCostUsd: 0,
  };

  await runWithConcurrency(docs, concurrency, async (doc) => {
    try {
      const authorized = isAuthorizedIssuer(doc.issuer);
      if (authorized) summary.authorizedDocs += 1;
      else summary.unauthorizedDocs += 1;

      const existing = existingDocs.get(doc.id);
      let extractedText = existing?.extracted_text ?? "";

      if (!existing || !extractedText || forceRecompile) {
        const extracted = await extractTextFromCityDocument({
          doc,
          cityClient,
          llmProvider,
        });
        extractedText = extracted.text;
        if (extracted.downloadedPdf) summary.downloadedPdfs += 1;
        if (extracted.usedOcr) summary.ocrDocuments += 1;
        if (extracted.ocrCall) {
          summary.totalCostUsd += extracted.ocrCall.costUsd;
          await recordLlmCall(pool, {
            purpose: `sync_ocr_${doc.id}`,
            llmCall: extracted.ocrCall,
          });
        }

        await pool.query(
          `INSERT INTO bank_documents
             (doc_id, issuer, is_authorized_issuer, title, issued_date, effective_date, replaces_doc_id, format, body_text, pdf_base64, extracted_text)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (doc_id) DO UPDATE SET
             issuer = EXCLUDED.issuer,
             is_authorized_issuer = EXCLUDED.is_authorized_issuer,
             title = EXCLUDED.title,
             issued_date = EXCLUDED.issued_date,
             effective_date = EXCLUDED.effective_date,
             replaces_doc_id = EXCLUDED.replaces_doc_id,
             format = EXCLUDED.format,
             body_text = EXCLUDED.body_text,
             pdf_base64 = COALESCE(EXCLUDED.pdf_base64, bank_documents.pdf_base64),
             extracted_text = EXCLUDED.extracted_text`,
          [
            doc.id,
            doc.issuer,
            authorized,
            doc.title,
            doc.issued || null,
            doc.effective || null,
            doc.replaces || null,
            extracted.format,
            doc.body,
            extracted.pdfBase64,
            extractedText,
          ]
        );
      }

      if (!authorized) {
        return;
      }

      const existingCardCount = compiledCountMap.get(doc.id) ?? 0;
      if (existingCardCount > 0 && !forceRecompile) {
        summary.totalRuleCards += existingCardCount;
        return;
      }

      const compiled = await compileDocumentToRuleCards(
        {
          docId: doc.id,
          issuer: doc.issuer,
          title: doc.title,
          effectiveFrom: doc.effective || null,
          replacesDocId: doc.replaces || null,
          text: extractedText,
        },
        llmProvider
      );

      summary.compiledDocs += 1;
      summary.totalCostUsd += compiled.llmCall.costUsd;
      await recordLlmCall(pool, {
        purpose: `sync_compile_${doc.id}`,
        llmCall: compiled.llmCall,
      });

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(`DELETE FROM rule_cards WHERE doc_id = $1`, [doc.id]);
        for (const card of compiled.cards) {
          await client.query(
            `INSERT INTO rule_cards
               (card_id, doc_id, issuer, effective_from, effective_to, superseded_by_doc_id,
                is_fraud_rule, action_allowed, requires_night_channel, conditions, required_evidence,
                approval_threshold_amount, temp_freeze_minutes, max_freeze_amount, source_quote, raw_card)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13, $14, $15, $16::jsonb)`,
            [
              crypto.randomUUID(),
              card.docId,
              card.issuer,
              card.effectiveFrom || null,
              card.effectiveTo || null,
              card.supersededByDocId || null,
              card.isFraudRule,
              card.actionAllowed,
              card.requiresNightChannel,
              JSON.stringify(card.conditions),
              JSON.stringify(card.requiredEvidence),
              card.approvalThresholdAmount,
              card.tempFreezeMinutes,
              card.maxFreezeAmount,
              card.sourceQuote,
              JSON.stringify(card),
            ]
          );
        }
        await client.query("COMMIT");
        summary.totalRuleCards += compiled.cards.length;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    } catch (docErr) {
      logger.warn("rules", "Failed syncing individual document; continuing remaining docs", {
        docId: doc.id,
        error: docErr instanceof Error ? docErr.message : String(docErr),
      });
    }
  });

  logger.info("rules", "Completed Byte City document sync", summary);
  return summary;
}

const inFlightRuleSyncByPool = new WeakMap<DbPool, Promise<void>>();

/**
 * Ensures authorized /v1/documents are synced & compiled once into `rule_cards`,
 * sharing one in-flight promise per DbPool so concurrent RUN_STARTED / MESSAGE workers wait cleanly.
 */
export async function ensureRulesSynced(params: {
  cityClient: ByteCityClient;
  pool: DbPool;
  llmProvider: LlmProvider;
}): Promise<void> {
  const { cityClient, pool, llmProvider } = params;
  const check = await pool.query<{ has_cards: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM rule_cards) AS has_cards`
  );
  if (check.rows[0]?.has_cards) return;

  let inflight = inFlightRuleSyncByPool.get(pool);
  if (!inflight) {
    inflight = syncCityDocuments({
      cityClient,
      pool,
      llmProvider,
      concurrency: 4,
    })
      .then(() => undefined)
      .finally(() => {
        if (inFlightRuleSyncByPool.get(pool) === inflight) {
          inFlightRuleSyncByPool.delete(pool);
        }
      });
    inFlightRuleSyncByPool.set(pool, inflight);
  }
  await inflight;
}

/**
 * Compiles & stores a runtime RULE_CHANGE document scoped strictly to `runUid`.
 */
export async function applyRunRuleChange(params: {
  pool: DbPool;
  cityClient: ByteCityClient;
  llmProvider: LlmProvider;
  runUid: string;
  cityRunId: string;
  bankId: BankId;
  withdrawnDocId: string;
  document: CityDocument;
  cityAt: string;
}): Promise<RuleCard[]> {
  const { pool, cityClient, llmProvider, runUid, cityRunId, bankId, withdrawnDocId, document, cityAt } =
    params;

  const extracted = await extractTextFromCityDocument({
    doc: document,
    cityClient,
    llmProvider,
    runId: cityRunId,
  });

  if (extracted.ocrCall) {
    await recordLlmCall(pool, {
      runUid,
      purpose: `run_rule_ocr_${document.id}`,
      llmCall: extracted.ocrCall,
    });
  }

  let compiledCards: RuleCard[] = [];
  if (isAuthorizedIssuer(document.issuer)) {
    const compiled = await compileDocumentToRuleCards(
      {
        docId: document.id,
        issuer: document.issuer,
        title: document.title,
        effectiveFrom: document.effective || null,
        replacesDocId: document.replaces || null,
        text: extracted.text,
      },
      llmProvider
    );
    compiledCards = compiled.cards;
    await recordLlmCall(pool, {
      runUid,
      purpose: `run_rule_compile_${document.id}`,
      llmCall: compiled.llmCall,
    });
  }

  await pool.query(
    `INSERT INTO run_document_overrides
       (run_uid, bank_id, withdrawn_doc_id, new_doc_id, title, body_text, compiled_cards, city_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
    [
      runUid,
      bankId,
      withdrawnDocId,
      document.id,
      document.title,
      extracted.text,
      JSON.stringify(compiledCards),
      cityAt,
    ]
  );

  return compiledCards;
}

export interface RunRuleContext {
  cards: RuleCard[];
  runOverrides: RuleCard[];
  withdrawnDocIds: Set<string>;
  replacedDocIds: Set<string>;
  docs: StoredDocumentRow[];
  notices: BankNoticeDoc[];
}

export async function loadRunRuleContext(
  pool: DbPool,
  runUid: string,
  asOfDateIso: string
): Promise<RunRuleContext> {
  const day = asOfDateIso.slice(0, 10);

  const [cardsRes, docsRes, overridesRes, noticesRes] = await Promise.all([
    pool.query<{ raw_card: unknown }>(`SELECT raw_card FROM rule_cards`),
    pool.query<{
      doc_id: string;
      issuer: string;
      is_authorized_issuer: boolean;
      title: string;
      issued_date: Date | null;
      effective_date: Date | null;
      replaces_doc_id: string | null;
      format: "TEXT" | "PDF";
      extracted_text: string | null;
    }>(
      `SELECT doc_id, issuer, is_authorized_issuer, title, issued_date, effective_date,
              replaces_doc_id, format, extracted_text
       FROM bank_documents
       WHERE is_authorized_issuer = TRUE`
    ),
    pool.query<{
      withdrawn_doc_id: string | null;
      new_doc_id: string;
      bank_id: string;
      title: string;
      body_text: string | null;
      compiled_cards: unknown;
    }>(
      `SELECT withdrawn_doc_id, new_doc_id, bank_id, title, body_text, compiled_cards
       FROM run_document_overrides
       WHERE run_uid = $1
       ORDER BY id ASC`,
      [runUid]
    ),
    pool.query<{ notice_id: string; bank_id: BankId; title: string; body: string }>(
      `SELECT notice_id, bank_id, title, body FROM bank_notices WHERE active = TRUE`
    ),
  ]);

  const withdrawnDocIds = new Set<string>();
  const runOverrides: RuleCard[] = [];
  const extraDocs = new Map<string, StoredDocumentRow>();

  for (const row of overridesRes.rows) {
    if (row.withdrawn_doc_id) withdrawnDocIds.add(row.withdrawn_doc_id);
    if (Array.isArray(row.compiled_cards)) {
      for (const c of row.compiled_cards) {
        const parsed = RuleCardSchema.safeParse(c);
        if (parsed.success) runOverrides.push(parsed.data);
      }
    }
    if (row.body_text) {
      extraDocs.set(row.new_doc_id, {
        docId: row.new_doc_id,
        issuer: row.bank_id,
        isAuthorizedIssuer: true,
        title: row.title,
        issuedDate: null,
        effectiveDate: day,
        replacesDocId: row.withdrawn_doc_id,
        format: "TEXT",
        extractedText: row.body_text,
      });
    }
  }

  const docs: StoredDocumentRow[] = [];
  const replacedDocIds = new Set<string>();

  for (const r of docsRes.rows) {
    if (withdrawnDocIds.has(r.doc_id)) continue;
    const effStr = r.effective_date ? r.effective_date.toISOString().slice(0, 10) : null;
    const effectiveAlready = !effStr || effStr <= day;
    if (r.replaces_doc_id && effectiveAlready) {
      replacedDocIds.add(r.replaces_doc_id);
    }
    if (!effectiveAlready) continue;

    if (!extraDocs.has(r.doc_id)) {
      docs.push({
        docId: r.doc_id,
        issuer: r.issuer,
        isAuthorizedIssuer: r.is_authorized_issuer,
        title: r.title,
        issuedDate: r.issued_date ? r.issued_date.toISOString().slice(0, 10) : null,
        effectiveDate: effStr,
        replacesDocId: r.replaces_doc_id,
        format: r.format,
        extractedText: r.extracted_text ?? "",
      });
    }
  }

  for (const d of extraDocs.values()) {
    docs.push(d);
    if (d.replacesDocId) replacedDocIds.add(d.replacesDocId);
  }

  const cards: RuleCard[] = [];
  for (const row of cardsRes.rows) {
    const parsed = RuleCardSchema.safeParse(row.raw_card);
    if (parsed.success) cards.push(parsed.data);
  }

  const activeDocs = docs.filter(
    (d) => !withdrawnDocIds.has(d.docId) && !replacedDocIds.has(d.docId)
  );

  return {
    cards,
    runOverrides,
    withdrawnDocIds,
    replacedDocIds,
    docs: activeDocs,
    notices: noticesRes.rows.map((r) => ({
      noticeId: r.notice_id,
      bankId: r.bank_id,
      title: r.title,
      body: r.body,
    })),
  };
}

const BANGLISH_DOC_SYNONYMS: Record<string, string[]> = {
  robibar: ["sunday", "রবিবার", "hours", "branch", "new year"],
  rabibar: ["sunday", "রবিবার", "hours", "branch"],
  shombar: ["monday", "সোমবার", "hours"],
  sombar: ["monday", "সোমবার", "hours"],
  mongolbar: ["tuesday", "মঙ্গলবার", "hours"],
  budhbar: ["wednesday", "বুধবার", "hours"],
  brihospotibar: ["thursday", "বৃহস্পতিবার", "hours"],
  shukrobar: ["friday", "শুক্রবার", "weekend", "hours"],
  shonibar: ["saturday", "শনিবার", "weekend", "hours"],
  khola: ["open", "hours", "সময়সূচি", "খোলা"],
  khulbe: ["open", "hours", "সময়সূচি", "খোলা"],
  bondho: ["closed", "weekend", "বন্ধ", "hours"],
  koyta: ["hours", "am", "pm", "10:00", "সময়"],
  somoy: ["hours", "সময়", "সময়সূচি"],
  shakha: ["branch", "branches", "শাখা"],
  nominee: ["nominee", "death", "died", "succession"],
  mrito: ["died", "death", "nominee", "deceased"],
  mara: ["died", "death", "nominee", "deceased"],
  rin: ["loan", "borrow"],
  charge: ["charge", "fee", "schedule"],
  fee: ["fee", "charge", "schedule"],
  balance: ["balance", "privacy", "statement"],
  koto: ["balance", "charge", "fee", "limit"],
};

function tokenizeBilingual(text: string): string[] {
  const matches = text
    .toLowerCase()
    .match(/[\p{L}\p{N}-]{2,}/gu);
  const expanded = new Set<string>(matches ?? []);
  for (const tok of [...expanded]) {
    const syns = BANGLISH_DOC_SYNONYMS[tok];
    if (syns) {
      for (const s of syns) expanded.add(s);
    }
  }
  return Array.from(expanded);
}

export interface DocumentSearchHit {
  sourceType: "document" | "notice";
  id: string;
  issuer: string;
  title: string;
  snippet: string;
  score: number;
}

/**
 * Ranks active authorized bank documents and bank portal notices to answer general customer questions.
 */
export function searchDocsForQuestion(params: {
  docs: StoredDocumentRow[];
  notices?: BankNoticeDoc[];
  query: string;
  issuerHint?: string;
  limit?: number;
}): DocumentSearchHit[] {
  const queryTokens = tokenizeBilingual(params.query);
  const hits: DocumentSearchHit[] = [];

  for (const notice of params.notices ?? []) {
    const titleLower = notice.title.toLowerCase();
    const bodyLower = notice.body.toLowerCase();
    let tokenHits = 0;
    for (const tok of queryTokens) {
      if (tok === "bank") continue;
      if (titleLower.includes(tok)) tokenHits += 4;
      else if (bodyLower.includes(tok)) tokenHits += 1;
    }
    if (tokenHits > 0) {
      const bankBoost = notice.bankId === params.issuerHint ? 12 : 2;
      hits.push({
        sourceType: "notice",
        id: notice.noticeId,
        issuer: notice.bankId,
        title: notice.title,
        snippet: notice.body.slice(0, 1200),
        score: tokenHits + bankBoost,
      });
    }
  }

  for (const doc of params.docs) {
    const titleLower = doc.title.toLowerCase();
    const textLower = doc.extractedText.toLowerCase();
    let tokenScore = 0;
    for (const tok of queryTokens) {
      if (tok === "bank") continue;
      if (doc.docId.toLowerCase() === tok) tokenScore += 10;
      else if (titleLower.includes(tok)) tokenScore += 4;
      else if (textLower.includes(tok)) tokenScore += 1;
    }
    if (tokenScore > 0) {
      let score = tokenScore;
      if (doc.issuer === params.issuerHint) score += 4;
      if (doc.issuer === "CITY") score += 2;
      hits.push({
        sourceType: "document",
        id: doc.docId,
        issuer: doc.issuer,
        title: doc.title,
        snippet: doc.extractedText.slice(0, 1800),
        score,
      });
    }
  }

  return hits
    .sort((a, b) => b.score - a.score)
    .slice(0, params.limit ?? 5);
}
