import { z } from "zod";
import { BankIdSchema } from "./domain.js";

export const CityFileSchema = z.object({
  id: z.string(),
  name: z.string(),
  content_type: z.string(),
  url: z.string(),
});
export type CityFile = z.infer<typeof CityFileSchema>;

export const CityCustomerSchema = z.object({
  id: z.string(),
  name: z.string(),
  accounts: z.array(z.string()),
});
export type CityCustomer = z.infer<typeof CityCustomerSchema>;

export const AskCallerInfoSchema = z.enum([
  "TRANSACTION_ID",
  "AMOUNT_AND_TIME",
  "RECIPIENT",
  "PAYMENT_PROOF",
  "ONE_TIME_CODE",
  "RECENT_ACTIVITY",
  "POLICE_REPORT",
  "HOW_IT_HAPPENED",
  "SOURCE_OF_MONEY",
]);
export type AskCallerInfo = z.infer<typeof AskCallerInfoSchema>;

export const FreezeRejectionReasonSchema = z.enum([
  "BASIS_INVALID",
  "EVIDENCE_MISSING",
  "POLICE_REPORT_REQUIRED",
  "OVER_LIMIT",
  "WRONG_CHANNEL",
  "DUPLICATE_REQUEST",
  "INSUFFICIENT_BALANCE",
  "FREEZE_ENDED",
]);
export type FreezeRejectionReason = z.infer<typeof FreezeRejectionReasonSchema>;

export const FreezeKindSchema = z.enum(["TEMPORARY", "PERMANENT"]);
export type FreezeKind = z.infer<typeof FreezeKindSchema>;

export const FreezeStatusSchema = z.enum([
  "STARTING",
  "ACTIVE",
  "UNDER_REVIEW",
  "LAPSED",
  "RELEASED",
]);
export type FreezeStatus = z.infer<typeof FreezeStatusSchema>;

export const CaseOutcomeSchema = z.enum([
  "RECOVERED",
  "PARTIAL",
  "LOST",
  "REJECTED",
  "DUPLICATE",
  "RELEASED",
  "RELEASE_REFUSED",
]);
export type CaseOutcome = z.infer<typeof CaseOutcomeSchema>;

export const CityDocumentSchema = z.object({
  id: z.string(),
  issuer: z.string(),
  title: z.string(),
  issued: z.string(),
  effective: z.string(),
  replaces: z.string().nullable(),
  body: z.string().nullable(),
  attachment: CityFileSchema.nullable(),
  withdrawn_at: z.string().nullable().optional(),
});
export type CityDocument = z.infer<typeof CityDocumentSchema>;

export const DocumentsPageSchema = z.object({
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
  next: z.string().nullable(),
  documents: z.array(CityDocumentSchema),
});
export type DocumentsPage = z.infer<typeof DocumentsPageSchema>;

export const AccountTransferSchema = z.object({
  ref: z.string(),
  at: z.string(),
  dir: z.enum(["IN", "OUT"]),
  amount: z.number().int(),
  other_bank: z.string(),
  other: z.string().optional(),
  memo: z.string().optional(),
  dealt_before: z.boolean().optional(),
});
export type AccountTransfer = z.infer<typeof AccountTransferSchema>;

export const AccountTransfersResponseSchema = z.object({
  account_id: z.string(),
  transfers: z.array(AccountTransferSchema),
});

export const CityTransferSchema = z.object({
  ref: z.string(),
  at: z.string(),
  amount: z.number().int(),
  memo: z.string(),
  from_account: z.string(),
  from_bank: z.string(),
  to_account: z.string(),
  to_bank: z.string(),
});
export type CityTransfer = z.infer<typeof CityTransferSchema>;

export const AccountMonthSchema = z.object({
  month: z.string(),
  in: z.number().int(),
  out: z.number().int(),
  count: z.number().int(),
});

export const CityFreezeSchema = z.object({
  freeze_id: z.string(),
  account_id: z.string(),
  amount: z.number().int(),
  kind: FreezeKindSchema,
  basis: z.string().nullable(),
  status: FreezeStatusSchema,
});
export type CityFreeze = z.infer<typeof CityFreezeSchema>;

export const FullAccountSchema = z.object({
  account_id: z.string(),
  bank: BankIdSchema,
  view: z.literal("FULL"),
  type: z.string(),
  opened: z.string(),
  monthly: z.array(AccountMonthSchema),
  customer_id: z.string(),
  owner: z.string(),
  phone: z.string(),
  sim_changed: z.string().nullable(),
  balance: z.number().int(),
  freezes: z.array(CityFreezeSchema),
});

export const LimitedAccountSchema = z.object({
  account_id: z.string(),
  bank: BankIdSchema,
  view: z.literal("LIMITED"),
  type: z.string(),
  opened: z.string(),
  monthly: z.array(AccountMonthSchema),
  own_freezes: z.array(CityFreezeSchema),
});

export const CityAccountSchema = z.discriminatedUnion("view", [
  FullAccountSchema,
  LimitedAccountSchema,
]);
export type CityAccount = z.infer<typeof CityAccountSchema>;

export const ActionResultPayloadSchema = z.union([
  z.object({
    account_id: z.string(),
    ends_at: z.string(),
  }),
  z.object({
    status: z.enum(["AVAILABLE", "LATER", "NONE"]),
    evidence_id: z.string().optional(),
    text: z.string().optional(),
    attachments: z.array(CityFileSchema).optional(),
  }),
  z.object({
    status: z.enum(["ACCEPTED", "REJECTED"]),
    freeze_id: z.string().optional(),
    kind: FreezeKindSchema.optional(),
    renewed: z.boolean().optional(),
    reason: FreezeRejectionReasonSchema.optional(),
  }),
  z.object({
    status: z.enum(["APPROVED", "REFUSED"]),
    evidence_id: z.string().optional(),
    account_id: z.string().optional(),
    amount: z.number().int().optional(),
    reason: FreezeRejectionReasonSchema.optional(),
  }),
  z.object({
    phone: z.string(),
    code: z.string(),
  }),
  z.object({
    requests: z.array(
      z.object({
        sent_at: z.string(),
        account_id: z.string(),
        amount: z.number().int(),
        basis: z.string(),
        status: z.enum(["PENDING", "ACCEPTED", "REJECTED"]),
        freeze_id: z.string().optional(),
        kind: FreezeKindSchema.optional(),
        renewed: z.boolean().optional(),
        reason: FreezeRejectionReasonSchema.optional(),
      })
    ),
  }),
]);
export type ActionResultPayload = z.infer<typeof ActionResultPayloadSchema>;

export const BankJoinedEventSchema = z.object({
  run_id: z.string(),
  n: z.number().int(),
  at: z.string(),
  kind: z.literal("BANK_JOINED"),
  bank: BankIdSchema,
  name: z.string(),
  token: z.string(),
});

export const RunStartedEventSchema = z.object({
  run_id: z.string(),
  n: z.number().int(),
  at: z.string(),
  kind: z.literal("RUN_STARTED"),
  starts_at: z.string(),
  ends_at: z.string(),
  seconds_per_minute: z.number().int(),
});

export const MessageEventSchema = z.object({
  run_id: z.string(),
  n: z.number().int(),
  at: z.string(),
  kind: z.literal("MESSAGE"),
  id: z.string(),
  bank: BankIdSchema,
  customer: CityCustomerSchema,
  text: z.string(),
  transfer_ref: z.string().nullable(),
  attachments: z.array(CityFileSchema),
});

export const ActionResultEventSchema = z.object({
  run_id: z.string(),
  n: z.number().int(),
  at: z.string(),
  kind: z.literal("ACTION_RESULT"),
  action_id: z.string(),
  result: ActionResultPayloadSchema,
});

export const CallerUpdateEventSchema = z.object({
  run_id: z.string(),
  n: z.number().int(),
  at: z.string(),
  kind: z.literal("CALLER_UPDATE"),
  message_id: z.string(),
  info: AskCallerInfoSchema,
  evidence_id: z.string(),
  text: z.string(),
  attachments: z.array(CityFileSchema),
});

export const TransferSeenEventSchema = z.object({
  run_id: z.string(),
  n: z.number().int(),
  at: z.string(),
  kind: z.literal("TRANSFER_SEEN"),
  action_id: z.string(),
  account_id: z.string(),
  transfer: AccountTransferSchema,
});

export const FreezeLapsedEventSchema = z.object({
  run_id: z.string(),
  n: z.number().int(),
  at: z.string(),
  kind: z.literal("FREEZE_LAPSED"),
  freeze_id: z.string(),
  account_id: z.string(),
  amount: z.number().int(),
});

export const RuleChangeEventSchema = z.object({
  run_id: z.string(),
  n: z.number().int(),
  at: z.string(),
  kind: z.literal("RULE_CHANGE"),
  bank: BankIdSchema,
  withdrawn: z.string(),
  document: CityDocumentSchema,
  freezes_under_review: z.array(z.string()),
});

export const RunEndedEventSchema = z.object({
  run_id: z.string(),
  n: z.number().int(),
  at: z.string(),
  kind: z.literal("RUN_ENDED"),
});

export const ConnectionCheckEventSchema = z.object({
  run_id: z.string(),
  n: z.number().int(),
  at: z.string(),
  kind: z.literal("CONNECTION_CHECK"),
});

export const CityEventSchema = z.discriminatedUnion("kind", [
  BankJoinedEventSchema,
  RunStartedEventSchema,
  MessageEventSchema,
  ActionResultEventSchema,
  CallerUpdateEventSchema,
  TransferSeenEventSchema,
  FreezeLapsedEventSchema,
  RuleChangeEventSchema,
  RunEndedEventSchema,
  ConnectionCheckEventSchema,
]);
export type CityEvent = z.infer<typeof CityEventSchema>;

export const CityActionRequestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("WATCH_ACCOUNT"),
    account_id: z.string(),
    minutes: z.number().int().min(5).max(30),
  }),
  z.object({
    type: z.literal("ASK_CALLER"),
    info: AskCallerInfoSchema,
    message_id: z.string().optional(),
  }),
  z.object({
    type: z.literal("REQUEST_FREEZE"),
    account_id: z.string(),
    amount: z.number().int().min(1),
    basis: z.string(),
    evidence: z.array(z.string()),
    channel: z.literal("NIGHT").optional(),
  }),
  z.object({
    type: z.literal("CONFIRM_FREEZE"),
    freeze_id: z.string(),
    basis: z.string(),
    evidence: z.array(z.string()),
  }),
  z.object({
    type: z.literal("RELEASE_FREEZE"),
    freeze_id: z.string(),
    reason: z.string(),
    evidence: z.array(z.string()),
  }),
  z.object({
    type: z.literal("ESCALATE"),
    account_id: z.string(),
    amount: z.number().int().min(1),
    evidence: z.array(z.string()),
  }),
  z.object({
    type: z.literal("SEND_CODE"),
    account_id: z.string(),
  }),
  z.object({
    type: z.literal("LIST_REQUESTS"),
  }),
]);
export type CityActionRequest = z.infer<typeof CityActionRequestSchema>;
