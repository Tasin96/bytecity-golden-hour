import { z } from "zod";

export const BankIdSchema = z.enum(["BCB", "DOEL", "NEON", "OHB", "SKY"]);
export type BankId = z.infer<typeof BankIdSchema>;

export interface BankMeta {
  id: BankId;
  name: string;
  accountPrefix: string;
}

export const BANKS: Record<BankId, BankMeta> = {
  BCB: { id: "BCB", name: "Byte City Bank", accountPrefix: "BC-" },
  DOEL: { id: "DOEL", name: "Doel Wallet", accountPrefix: "DW-" },
  NEON: { id: "NEON", name: "Neon Bank", accountPrefix: "NB-" },
  OHB: { id: "OHB", name: "Old Harbour Bank", accountPrefix: "OH-" },
  SKY: { id: "SKY", name: "Skyline Bank", accountPrefix: "SK-" },
};

export const ACCOUNT_PREFIX_TO_BANK: Record<string, BankId> = {
  "BC-": "BCB",
  "DW-": "DOEL",
  "NB-": "NEON",
  "OH-": "OHB",
  "SK-": "SKY",
};

export function inferBankFromAccountId(accountId: string): BankId | null {
  const normalized = accountId.trim().toUpperCase();
  for (const [prefix, bankId] of Object.entries(ACCOUNT_PREFIX_TO_BANK)) {
    if (normalized.startsWith(prefix)) {
      return bankId;
    }
  }
  return null;
}

export const MessageLanguageSchema = z.enum([
  "bn",
  "banglish",
  "en",
  "mixed",
  "unknown",
]);
export type MessageLanguage = z.infer<typeof MessageLanguageSchema>;

export const MessageIntentSchema = z.enum([
  "theft_report",
  "freeze_request",
  "release_request",
  "question",
  "spam",
  "other",
]);
export type MessageIntent = z.infer<typeof MessageIntentSchema>;

export const ClaimedRoleSchema = z.enum([
  "victim",
  "freeze_requester",
  "frozen_account_holder",
  "merchant",
  "inquirer",
  "unknown",
]);
export type ClaimedRole = z.infer<typeof ClaimedRoleSchema>;

export const ExtractedClaimSchema = z.object({
  language: MessageLanguageSchema,
  intent: MessageIntentSchema,
  transaction_ids: z.array(z.string()).default([]),
  account_ids: z.array(z.string()).default([]),
  amount: z.number().nonnegative().nullable().default(null),
  time_description: z.string().nullable().default(null),
  how_it_happened: z.string().nullable().default(null),
  claimed_role: ClaimedRoleSchema.default("unknown"),
  dispute_type: z
    .enum([
      "unauthorized_theft",
      "scam_or_tricked",
      "commercial_goods_dispute",
      "mistaken_freeze",
      "general_inquiry",
      "unknown",
    ])
    .default("unknown"),
  missing_fields: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1).default(0.5),
  summary: z.string().default(""),
});
export type ExtractedClaim = z.infer<typeof ExtractedClaimSchema>;

export const VerdictTierSchema = z.enum([
  "Strong",
  "Uncertain",
  "Weak",
  "Contradicted",
]);
export type VerdictTier = z.infer<typeof VerdictTierSchema>;

export const AccountSignalsSchema = z.object({
  fastForwardMinutes: z.number().nullable(),
  forwardRatio: z.number().min(0).max(1).nullable(),
  distinctVictimSenders: z.number().int().nonnegative(),
  isNewOrDormant: z.boolean(),
  cashOutDetected: z.boolean(),
  longNormalHistory: z.boolean(),
  similarPastPayments: z.boolean(),
  merchantPattern: z.boolean(),
  plausibleTrade: z.boolean(),
  storyMatchesRecords: z.boolean().nullable(),
  commercialDispute: z.boolean(),
});
export type AccountSignals = z.infer<typeof AccountSignalsSchema>;
