import type { BankId, VerdictTier } from "@golden-hour/shared";
import type { DecisionReason } from "../decide/verdict.js";
import type { LlmCallResult } from "../llm/provider.js";

export interface CaseTimelineStep {
  stepSeq: number;
  stepType: string;
  cityTime: string | null;
  realTimeIso: string;
  input: unknown;
  result: unknown;
  status: "ok" | "warn" | "error" | "pending" | "unknown";
}

export interface CaseDecisionRecord {
  decisionId: string;
  accountId: string | null;
  bankId: BankId | null;
  tier: VerdictTier;
  score: number;
  reasons: DecisionReason[];
  docId: string | null;
  evidenceIds: string[];
  confidence: number;
  unknowns: string[];
  appliedCorrectionIds: string[];
  cityTime: string | null;
  realTimeIso: string;
}

export interface CaseLlmUsageRecord {
  callId: string;
  purpose: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  latencyMs: number;
  createdAtIso: string;
}

export function toLlmUsageRecord(
  callId: string,
  purpose: string,
  result: LlmCallResult
): CaseLlmUsageRecord {
  return {
    callId,
    purpose,
    model: result.model,
    promptTokens: result.promptTokens,
    completionTokens: result.completionTokens,
    totalTokens: result.totalTokens,
    costUsd: result.costUsd,
    latencyMs: result.latencyMs,
    createdAtIso: new Date().toISOString(),
  };
}

export function sumCaseLlmCostUsd(calls: ReadonlyArray<{ costUsd: number }>): number {
  const total = calls.reduce((acc, c) => acc + c.costUsd, 0);
  return Number(total.toFixed(6));
}
