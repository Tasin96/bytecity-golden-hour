import {
  AccountTransfersResponseSchema,
  CityAccountSchema,
  CityDocumentSchema,
  CityTransferSchema,
  DocumentsPageSchema,
  type BankId,
  type CaseOutcome,
  type CityAccount,
  type CityActionRequest,
  type CityDocument,
  type CityTransfer,
  type DocumentsPage,
} from "@golden-hour/shared";
import { z } from "zod";
import { BankCircuitBreaker } from "../city/circuitBreaker.js";
import { logger } from "../records/logger.js";

export class CityApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly errorCode: string,
    message: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(`City API ${statusCode} (${errorCode}): ${message}`);
    this.name = "CityApiError";
  }

  get isTimeoutOrServerError(): boolean {
    return this.statusCode === 504 || this.statusCode === 503 || this.statusCode >= 500;
  }
}

class KeyedRateLimiter {
  private readonly timestamps = new Map<string, number[]>();

  constructor(private readonly maxPerSecond: number = 8) {}

  async waitTurn(bucketKey: string): Promise<void> {
    while (true) {
      const now = Date.now();
      const recent = (this.timestamps.get(bucketKey) ?? []).filter((t) => now - t < 1000);
      if (recent.length < this.maxPerSecond) {
        recent.push(now);
        this.timestamps.set(bucketKey, recent);
        if (this.timestamps.size > 64) {
          for (const [k, list] of this.timestamps.entries()) {
            if (k !== bucketKey && list.every((t) => now - t >= 1000)) {
              this.timestamps.delete(k);
            }
          }
        }
        return;
      }
      const oldest = recent[0]!;
      const waitMs = Math.max(50, 1020 - (now - oldest));
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

export function normalizeCityBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  return trimmed.endsWith("/v1") ? trimmed.slice(0, -3) : trimmed;
}

export interface CityClientConfig {
  cityUrl: string;
  cityKey: string;
  timeoutMs?: number;
  circuitBreaker?: BankCircuitBreaker;
}

export class ByteCityClient {
  private readonly baseUrl: string;
  private readonly cityKey: string;
  private readonly timeoutMs: number;
  private readonly rateLimiter = new KeyedRateLimiter(8);
  readonly circuitBreaker: BankCircuitBreaker;

  constructor(config: CityClientConfig) {
    this.baseUrl = normalizeCityBaseUrl(config.cityUrl);
    this.cityKey = config.cityKey;
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.circuitBreaker = config.circuitBreaker ?? new BankCircuitBreaker();
  }

  private async requestJson<T>(
    method: "GET" | "POST",
    path: string,
    options: {
      bucketKey: string;
      body?: unknown;
      idempotencyKey?: string;
      bankForCircuit?: string;
      schema?: z.ZodType<T>;
    }
  ): Promise<T> {
    const bank = options.bankForCircuit;
    if (bank && !this.circuitBreaker.canAttempt(bank)) {
      throw new CityApiError(
        503,
        "CIRCUIT_OPEN",
        `Circuit breaker is OPEN for bank ${bank}`
      );
    }

    let attempt = 0;
    while (attempt < 3) {
      attempt += 1;
      await this.rateLimiter.waitTurn(options.bucketKey);

      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.cityKey}`,
      };
      let rawBody: string | undefined;
      if (options.body !== undefined) {
        rawBody = JSON.stringify(options.body);
        headers["Content-Type"] = "application/json";
        headers["Content-Length"] = String(Buffer.byteLength(rawBody, "utf8"));
      }
      if (options.idempotencyKey) {
        headers["Idempotency-Key"] = options.idempotencyKey;
      }

      let res: Response;
      try {
        res = await fetch(`${this.baseUrl}${path}`, {
          method,
          headers,
          body: rawBody,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        if (bank) {
          this.circuitBreaker.recordFailure(bank, err instanceof Error ? err.message : String(err));
        }
        throw new CityApiError(
          504,
          "BANK_TIMEOUT",
          err instanceof Error ? err.message : "Network timeout calling Byte City"
        );
      }

      if (res.status === 429 && attempt < 3) {
        logger.warn("city", "Hit 429 SLOW_DOWN; backing off", { path, attempt });
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }

      const text = await res.text();
      let parsed: unknown = {};
      if (text.length > 0) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = { raw: text };
        }
      }

      if (!res.ok) {
        const errObj = parsed as { error?: string; message?: string };
        const code = errObj.error ?? `HTTP_${res.status}`;
        const msg = errObj.message ?? res.statusText;
        if (bank && (res.status === 503 || res.status === 504)) {
          this.circuitBreaker.recordFailure(bank, `${res.status}:${code}`);
        }
        throw new CityApiError(res.status, code, msg, parsed as Record<string, unknown>);
      }

      if (bank) {
        this.circuitBreaker.recordSuccess(bank);
      }

      return options.schema ? options.schema.parse(parsed) : (parsed as T);
    }

    throw new CityApiError(429, "SLOW_DOWN", "Exceeded retry attempts after 429");
  }

  private async downloadBinary(path: string, bucketKey: string): Promise<Uint8Array> {
    let attempt = 0;
    while (attempt < 3) {
      attempt += 1;
      await this.rateLimiter.waitTurn(bucketKey);
      let res: Response;
      try {
        res = await fetch(`${this.baseUrl}${path}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${this.cityKey}` },
          signal: AbortSignal.timeout(Math.max(this.timeoutMs, 15_000)),
        });
      } catch (err) {
        throw new CityApiError(
          504,
          "BANK_TIMEOUT",
          err instanceof Error ? err.message : "Network timeout downloading file"
        );
      }
      if ((res.status === 429 || res.status === 503) && attempt < 3) {
        logger.warn("city", "Transient error downloading binary; retrying", { path, status: res.status, attempt });
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
      if (!res.ok) {
        const errText = await res.text();
        throw new CityApiError(res.status, `HTTP_${res.status}`, errText.slice(0, 300));
      }
      const buf = await res.arrayBuffer();
      return new Uint8Array(buf);
    }
    throw new CityApiError(429, "SLOW_DOWN", "Exceeded binary download retries");
  }

  async listAllDocuments(): Promise<CityDocument[]> {
    const all: CityDocument[] = [];
    let nextPath: string | null = "/v1/documents?limit=50&offset=0";
    while (nextPath) {
      const page: DocumentsPage = await this.requestJson("GET", nextPath, {
        bucketKey: "documents",
        schema: DocumentsPageSchema,
      });
      all.push(...page.documents);
      nextPath = page.next;
    }
    return all;
  }

  async downloadDocumentFile(docId: string): Promise<Uint8Array> {
    return this.downloadBinary(`/v1/documents/${encodeURIComponent(docId)}/file`, "documents");
  }

  async downloadAttachmentUrl(attachmentUrl: string, bucketKey: string = "documents"): Promise<Uint8Array> {
    const trimmed = attachmentUrl.trim();
    let cleanPath: string;
    if (/^https?:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed);
      const expected = new URL(this.baseUrl);
      if (parsed.origin !== expected.origin) {
        throw new CityApiError(400, "UNTRUSTED_ATTACHMENT_ORIGIN", "Refusing attachment from external origin");
      }
      cleanPath = `${parsed.pathname}${parsed.search}`;
    } else {
      cleanPath = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    }
    if (cleanPath.startsWith("//") || cleanPath.includes("..")) {
      throw new CityApiError(400, "INVALID_ATTACHMENT_PATH", "Unsafe attachment path rejected");
    }
    return this.downloadBinary(cleanPath, bucketKey);
  }

  async connectBank(runId: string, bank: BankId, token: string): Promise<{ bank: BankId; connected: boolean }> {
    return this.requestJson("POST", `/v1/runs/${encodeURIComponent(runId)}/banks/${encodeURIComponent(bank)}/connect`, {
      bucketKey: `run:${runId}`,
      body: { token },
    });
  }

  async getRun(runId: string) {
    return this.requestJson<{
      run_id: string;
      status: "JOINING" | "RUNNING" | "ENDED";
      at: string;
      ends_at: string;
      messages: string[];
      cases: Array<{
        case_id: string;
        opened_at: string;
        closed_at: string | null;
        outcome: CaseOutcome | null;
        message_ids: string[];
        action_ids: string[];
        freeze_ids: string[];
      }>;
    }>("GET", `/v1/runs/${encodeURIComponent(runId)}`, {
      bucketKey: `run:${runId}`,
    });
  }

  async getInboxAfter(runId: string, afterN: number) {
    return this.requestJson<{ events: unknown[] }>(
      "GET",
      `/v1/runs/${encodeURIComponent(runId)}/inbox?after=${afterN}`,
      { bucketKey: `run:${runId}` }
    );
  }

  async listRunDocuments(runId: string) {
    const all: Array<CityDocument & { withdrawn_at?: string | null }> = [];
    let nextPath: string | null = `/v1/runs/${encodeURIComponent(runId)}/documents?limit=50&offset=0`;
    while (nextPath) {
      const page: { next: string | null; documents: Array<CityDocument & { withdrawn_at?: string | null }> } =
        await this.requestJson(
          "GET",
          nextPath,
          {
            bucketKey: `run:${runId}`,
            schema: z.object({
              total: z.number(),
              limit: z.number(),
              offset: z.number(),
              next: z.string().nullable(),
              documents: z.array(CityDocumentSchema),
            }),
          }
        );
      all.push(...page.documents);
      nextPath = page.next;
    }
    return all;
  }

  async downloadRunFile(runId: string, fileId: string): Promise<Uint8Array> {
    return this.downloadBinary(
      `/v1/runs/${encodeURIComponent(runId)}/files/${encodeURIComponent(fileId)}`,
      `run:${runId}`
    );
  }

  async getTransfer(runId: string, transferRef: string): Promise<CityTransfer> {
    return this.requestJson("GET", `/v1/runs/${encodeURIComponent(runId)}/transfers/${encodeURIComponent(transferRef)}`, {
      bucketKey: `run:${runId}`,
      schema: CityTransferSchema,
    });
  }

  async getAccount(runId: string, accountId: string, bankHint?: string): Promise<CityAccount> {
    return this.requestJson("GET", `/v1/runs/${encodeURIComponent(runId)}/accounts/${encodeURIComponent(accountId)}`, {
      bucketKey: `run:${runId}`,
      bankForCircuit: bankHint,
      schema: CityAccountSchema,
    });
  }

  async getAccountTransfers(
    runId: string,
    accountId: string,
    params?: { from?: string; to?: string; bankHint?: string }
  ) {
    const qs = new URLSearchParams();
    if (params?.from) qs.set("from", params.from);
    if (params?.to) qs.set("to", params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.requestJson(
      "GET",
      `/v1/runs/${encodeURIComponent(runId)}/accounts/${encodeURIComponent(accountId)}/transfers${suffix}`,
      {
        bucketKey: `run:${runId}`,
        bankForCircuit: params?.bankHint,
        schema: AccountTransfersResponseSchema,
      }
    );
  }

  async replyMessage(runId: string, messageId: string, message: string): Promise<{ message_id: string }> {
    return this.requestJson(
      "POST",
      `/v1/runs/${encodeURIComponent(runId)}/messages/${encodeURIComponent(messageId)}/reply`,
      {
        bucketKey: `run:${runId}`,
        body: { message },
      }
    );
  }

  async openCase(runId: string, messageIds: string[]): Promise<{ case_id: string }> {
    return this.requestJson("POST", `/v1/runs/${encodeURIComponent(runId)}/cases`, {
      bucketKey: `run:${runId}`,
      body: { message_ids: messageIds },
    });
  }

  async addMessageToCase(runId: string, caseId: string, messageId: string): Promise<{ case_id: string }> {
    return this.requestJson(
      "POST",
      `/v1/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/messages`,
      {
        bucketKey: `run:${runId}`,
        body: { message_id: messageId },
      }
    );
  }

  async startAction(
    runId: string,
    caseId: string,
    action: CityActionRequest,
    options?: { idempotencyKey?: string; bankHint?: string }
  ): Promise<{ action_id: string; ready_at: string }> {
    return this.requestJson(
      "POST",
      `/v1/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/actions`,
      {
        bucketKey: `run:${runId}`,
        body: action,
        idempotencyKey: options?.idempotencyKey,
        bankForCircuit: options?.bankHint,
      }
    );
  }

  async getAction(runId: string, actionId: string) {
    return this.requestJson<{
      action_id: string;
      case_id: string;
      type: string;
      started_at: string;
      ready_at: string;
      result: unknown;
    }>("GET", `/v1/runs/${encodeURIComponent(runId)}/actions/${encodeURIComponent(actionId)}`, {
      bucketKey: `run:${runId}`,
    });
  }

  async getFreeze(runId: string, freezeId: string) {
    return this.requestJson<{
      freeze_id: string;
      account_id: string;
      amount: number;
      kind: "TEMPORARY" | "PERMANENT";
      basis: string | null;
      status: "STARTING" | "ACTIVE" | "UNDER_REVIEW" | "LAPSED" | "RELEASED";
    }>("GET", `/v1/runs/${encodeURIComponent(runId)}/freezes/${encodeURIComponent(freezeId)}`, {
      bucketKey: `run:${runId}`,
    });
  }

  async closeCase(
    runId: string,
    caseId: string,
    payload: {
      outcome: CaseOutcome;
      message_to_caller: string;
      report_to_bank: string;
      evidence: string[];
    }
  ): Promise<{ case_id: string; outcome: CaseOutcome }> {
    return this.requestJson(
      "POST",
      `/v1/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/close`,
      {
        bucketKey: `run:${runId}`,
        body: payload,
      }
    );
  }
}
