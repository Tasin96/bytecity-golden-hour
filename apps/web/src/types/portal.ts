export type BankId = "BCB" | "DOEL" | "NEON" | "OHB" | "SKY";

export type BankPortalStatus = "pending" | "approved" | "suspended";

export interface BankMetaInfo {
  id: BankId;
  name: string;
  shortName: string;
  prefix: string;
}

export const BANK_CATALOG: Record<BankId, BankMetaInfo> = {
  BCB: { id: "BCB", name: "Byte City Bank", shortName: "BCB", prefix: "BC-" },
  DOEL: { id: "DOEL", name: "Doel Wallet", shortName: "Doel", prefix: "DW-" },
  NEON: { id: "NEON", name: "Neon Bank", shortName: "Neon", prefix: "NB-" },
  OHB: { id: "OHB", name: "Old Harbour Bank", shortName: "OHB", prefix: "OH-" },
  SKY: { id: "SKY", name: "Skyline Bank", shortName: "Skyline", prefix: "SK-" },
};

export interface PortalUser {
  userId: string;
  email: string;
  displayName: string;
  role: "admin" | "bank_officer";
  bankId: BankId | null;
  bankStatus: BankPortalStatus;
}

export interface RunSummary {
  run_uid: string;
  city_run_id: string;
  status: "JOINING" | "RUNNING" | "ENDED";
  starts_at: string | null;
  ends_at: string | null;
  latest_city_at: string | null;
  seconds_per_minute: number | null;
  last_event_n: number;
  created_at: string;
  case_count: number;
  open_case_count: number;
  urgent_count: number;
  unsure_count: number;
  stolen_total: string | number;
  perm_frozen_total: string | number;
  temp_frozen_total: string | number;
  llm_cost_usd: string;
}

export interface CaseListItem {
  case_uid: string;
  run_uid: string;
  city_run_id: string;
  city_case_id: string | null;
  origin_bank_id: BankId;
  status: "open" | "awaiting_info" | "awaiting_action" | "closed";
  outcome:
    | "RECOVERED"
    | "PARTIAL"
    | "LOST"
    | "REJECTED"
    | "DUPLICATE"
    | "RELEASED"
    | "RELEASE_REFUSED"
    | null;
  report_to_bank: string | null;
  total_stolen_amount: string | number;
  reported_amount?: string | number;
  traced_amount: string | number;
  perm_frozen_amount: string | number;
  temp_frozen_amount: string | number;
  urgent: boolean;
  unsure: boolean;
  confidence_tier: "Strong" | "Uncertain" | "Weak" | "Contradicted" | null;
  linked_count: number;
  total_llm_cost_usd: string;
  involved_banks: BankId[];
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}

export interface ProjectedAccountNode {
  bankId: BankId | "CASH";
  accountId: string;
  masked?: boolean;
  stolenIn: number;
  stolenOut: number;
  stillPresent: number;
  frozenAmount: number;
  verdict: string | null;
}

export interface ProjectedTransferEdge {
  txId: string;
  fromBankId: BankId | "CASH";
  fromAccount: string;
  toBankId: BankId | "CASH";
  toAccount: string;
  amount: number;
  cityTime: string | null;
  note: string | null;
}

export interface DecisionReasonItem {
  code: string;
  weight: number;
  explanation: string;
}

export interface AppliedCorrectionItem {
  correction_id: string;
  suggested_adjustment: "up" | "down";
  reason: string;
  account_id: string | null;
}

export interface CaseDecisionItem {
  decision_id: string;
  account_id: string | null;
  bank_id: BankId | null;
  tier: "Strong" | "Uncertain" | "Weak" | "Contradicted";
  score: number;
  reasons: DecisionReasonItem[];
  doc_id: string | null;
  evidence_ids: string[];
  confidence: number;
  unknowns: string[];
  applied_corrections: AppliedCorrectionItem[];
  restricted: boolean;
  restrictedToBank: BankId | null;
  city_time: string | null;
  real_time: string;
}

export interface CaseTimelineStep {
  step_seq: number;
  step_type: string;
  city_time: string | null;
  real_time: string;
  input: unknown;
  result: unknown;
  status: string;
  restricted: boolean;
  restrictedToBank: BankId | null;
}

export interface CaseMessageItem {
  city_message_id: string;
  bank_id: BankId;
  customer_name: string;
  text: string | null;
  replied_text: string | null;
  attachments: Array<{ id: string; name: string; content_type: string; url: string }>;
  extracted_claim: Record<string, unknown> | null;
  city_at: string;
  redacted: boolean;
  restrictedToBank: BankId | null;
}

export interface CaseEvidenceFile {
  evidence_id: string;
  source_message_id: string | null;
  text_content: string | null;
  file_meta: Record<string, unknown> | null;
}

export interface CaseFreezeRecord {
  freeze_uid: string;
  city_freeze_id: string;
  bank_id: BankId;
  account_id: string;
  amount: string | number;
  kind: "TEMPORARY" | "PERMANENT";
  basis_doc_id: string;
  status: "STARTING" | "ACTIVE" | "UNDER_REVIEW" | "LAPSED" | "RELEASED";
  confirm_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CaseFreezeRequestItem {
  action_uid: string;
  bank_id: BankId;
  action_type: string;
  account_id: string | null;
  amount: number | null;
  basis: string | null;
  status: string;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface CaseLlmCallItem {
  call_id: string;
  purpose: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd: string;
  latency_ms: number;
  created_at: string;
}

export interface LinkedCaseSummary {
  linked_case_uid: string;
  city_case_id: string | null;
  origin_bank_id: BankId;
  status: string;
  outcome: string | null;
  total_stolen_amount: number;
  shared_account_id: string;
}

export interface CaseDetailResponse {
  case: {
    caseUid: string;
    originBankId: BankId;
    involvedBanks: BankId[];
    status: "open" | "awaiting_info" | "awaiting_action" | "closed";
    outcome: CaseListItem["outcome"];
    totalStolenAmount: number | null;
    totalLlmCostUsd: number;
    urgent: boolean;
    unsure: boolean;
    customerMessage: string | null;
    accounts: ProjectedAccountNode[];
    transfers: ProjectedTransferEdge[];
    actions: Array<{
      actionId: string;
      bankId: BankId;
      kind: string;
      accountId: string | null;
      amount: number | null;
      status: string;
      reason: string | null;
      docId: string | null;
      cityTime: string | null;
    }>;
    redactedForBank: BankId | null;
  };
  meta: {
    cityCaseId: string | null;
    runUid: string;
    cityRunId: string | null;
    createdAt: string;
    updatedAt: string;
    closedAt: string | null;
    reportedAmount: number;
    tracedAmount: number;
    frozenAmount: number;
    tempFrozenAmount: number;
    caseConfidence: "Strong" | "Uncertain" | "Weak" | "Contradicted" | null;
    summary: string;
    messageToCaller: string | null;
    reportToBank: string | null;
    filesRestrictedToBank: BankId | null;
    extractedClaims: Array<Record<string, unknown>>;
  };
  messages: CaseMessageItem[];
  evidenceFiles: CaseEvidenceFile[];
  freezes: CaseFreezeRecord[];
  freezeRequests: CaseFreezeRequestItem[];
  decisions: CaseDecisionItem[];
  timeline: CaseTimelineStep[];
  llmCalls: CaseLlmCallItem[];
  linkedCases: LinkedCaseSummary[];
}

export interface FreezeListItem {
  row_id: string;
  freeze_id: string;
  case_uid: string;
  city_case_id: string | null;
  bank_id: BankId;
  account_id: string;
  amount: number;
  kind: "TEMPORARY" | "PERMANENT";
  display_state: "REQUESTED" | "TEMPORARY" | "CONFIRMED" | "RELEASED" | "REJECTED" | "UNKNOWN" | "LAPSED";
  raw_status: string;
  confirm_by: string | null;
  basis_doc_id: string;
  reason: string | null;
  updated_at: string;
}

export interface BankNoticeItem {
  notice_id: string;
  bank_id: BankId;
  title: string;
  body: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface BankDocumentItem {
  doc_id: string;
  issuer: string;
  is_authorized_issuer: boolean;
  title: string;
  issued_date: string | null;
  effective_date: string | null;
  replaces_doc_id: string | null;
  replaced_by_doc_id: string | null;
  withdrawn_by_doc_id?: string | null;
  format: "TEXT" | "PDF";
  body_text: string | null;
  extracted_text: string | null;
  has_pdf: boolean;
  cards: unknown[];
}

export interface AdminBankOfficer {
  user_id: string;
  email: string;
  display_name: string;
  created_at: string;
}

export interface AdminBankRow {
  bank_id: BankId;
  name: string;
  status: BankPortalStatus;
  updated_at: string;
  run_connected: boolean;
  run_connected_at: string | null;
  officer_count: number;
  freeze_count: number;
  frozen_total: string | number;
  officers: AdminBankOfficer[];
}

export interface AdminOverviewResponse {
  run: {
    run_uid: string;
    city_run_id: string;
    status: string;
    starts_at: string | null;
    ends_at: string | null;
    latest_city_at: string | null;
  } | null;
  metrics: {
    open_cases: number;
    total_cases: number;
    urgent_cases: number;
    unsure_cases: number;
    amount_frozen: string | number;
    temp_frozen: string | number;
    failed_actions: number;
    total_llm_cost_usd: string;
  };
  banks: Array<{
    bank_id: BankId;
    name: string;
    status: BankPortalStatus;
    run_connected: boolean;
    run_connected_at: string | null;
    officer_count: number;
    freeze_count: number;
    frozen_total: string | number;
  }>;
  activity: AdminActivityAction[];
}

export interface AdminActivityAction {
  action_uid: string;
  run_uid: string;
  case_uid: string;
  city_case_id: string | null;
  city_run_id: string;
  bank_id: BankId | null;
  action_type: string;
  status: string;
  city_action_id: string | null;
  request_payload: Record<string, unknown>;
  error_code: string | null;
  error_message: string | null;
  attempts?: number;
  created_at: string;
  updated_at: string;
}

export interface AdminFailedJob {
  job_uid: string;
  run_uid: string | null;
  case_uid: string | null;
  city_case_id: string | null;
  city_run_id: string | null;
  job_type: string;
  status: string;
  attempts: number;
  last_error: string | null;
  updated_at: string;
}

export interface AdminLlmUsageResponse {
  runUid: string | null;
  totals: {
    total_calls: number;
    prompt_tokens: string | number;
    completion_tokens: string | number;
    total_tokens: string | number;
    total_cost_usd: string;
  };
  byModel: Array<{
    model: string;
    calls: number;
    prompt_tokens: string | number;
    completion_tokens: string | number;
    total_tokens: string | number;
    cost_usd: string;
  }>;
  byPurpose: Array<{
    purpose: string;
    model: string;
    calls: number;
    tokens: string | number;
    cost_usd: string;
  }>;
  byCase: Array<{
    case_uid: string;
    city_case_id: string | null;
    origin_bank_id: BankId;
    status: string;
    outcome: string | null;
    calls: number;
    total_tokens: string | number;
    cost_usd: string;
  }>;
}
