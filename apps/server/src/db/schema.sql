CREATE TABLE IF NOT EXISTS portal_banks (
  bank_id TEXT PRIMARY KEY CHECK (bank_id IN ('BCB', 'DOEL', 'NEON', 'OHB', 'SKY')),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'suspended')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS portal_users (
  user_id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'bank_officer')),
  bank_id TEXT REFERENCES portal_banks(bank_id) ON DELETE RESTRICT,
  display_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (role = 'admin' AND bank_id IS NULL) OR
    (role = 'bank_officer' AND bank_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS runs (
  run_uid UUID PRIMARY KEY,
  city_url TEXT NOT NULL,
  city_run_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('JOINING', 'RUNNING', 'ENDED')),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  seconds_per_minute INT,
  last_event_n INT NOT NULL DEFAULT 0,
  first_event_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_runs_city_lookup ON runs (city_url, city_run_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS run_banks (
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  bank_id TEXT NOT NULL CHECK (bank_id IN ('BCB', 'DOEL', 'NEON', 'OHB', 'SKY')),
  bank_name TEXT NOT NULL,
  join_token TEXT NOT NULL,
  connected BOOLEAN NOT NULL DEFAULT FALSE,
  connected_at TIMESTAMPTZ,
  PRIMARY KEY (run_uid, bank_id)
);

CREATE TABLE IF NOT EXISTS inbox_events (
  id BIGSERIAL PRIMARY KEY,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  event_n INT NOT NULL,
  kind TEXT NOT NULL,
  city_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_uid, event_n)
);
CREATE INDEX IF NOT EXISTS idx_inbox_events_run_kind ON inbox_events (run_uid, kind, event_n);

CREATE TABLE IF NOT EXISTS cases (
  case_uid UUID PRIMARY KEY,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  city_case_id TEXT,
  origin_bank_id TEXT NOT NULL CHECK (origin_bank_id IN ('BCB', 'DOEL', 'NEON', 'OHB', 'SKY')),
  victim_customer_id TEXT,
  victim_account_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('open', 'awaiting_info', 'awaiting_action', 'closed')),
  outcome TEXT CHECK (outcome IN ('RECOVERED', 'PARTIAL', 'LOST', 'REJECTED', 'DUPLICATE', 'RELEASED', 'RELEASE_REFUSED')),
  message_to_caller TEXT,
  report_to_bank TEXT,
  total_stolen_amount BIGINT NOT NULL DEFAULT 0,
  last_moved_at TIMESTAMPTZ,
  urgent BOOLEAN NOT NULL DEFAULT FALSE,
  unsure BOOLEAN NOT NULL DEFAULT FALSE,
  total_llm_cost_usd NUMERIC(12, 8) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  UNIQUE (run_uid, city_case_id)
);
CREATE INDEX IF NOT EXISTS idx_cases_run_status ON cases (run_uid, status, urgent, total_stolen_amount DESC);

CREATE TABLE IF NOT EXISTS case_messages (
  id BIGSERIAL PRIMARY KEY,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  case_uid UUID REFERENCES cases(case_uid) ON DELETE SET NULL,
  city_message_id TEXT NOT NULL,
  bank_id TEXT NOT NULL CHECK (bank_id IN ('BCB', 'DOEL', 'NEON', 'OHB', 'SKY')),
  customer_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_accounts JSONB NOT NULL,
  text TEXT NOT NULL,
  transfer_ref TEXT,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  extracted_claim JSONB,
  city_at TIMESTAMPTZ NOT NULL,
  replied_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_uid, city_message_id)
);
CREATE INDEX IF NOT EXISTS idx_case_messages_case ON case_messages (case_uid);

CREATE TABLE IF NOT EXISTS jobs (
  job_id UUID PRIMARY KEY,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  case_uid UUID REFERENCES cases(case_uid) ON DELETE CASCADE,
  job_type TEXT NOT NULL,
  priority_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'failed')),
  run_after TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempts INT NOT NULL DEFAULT 0,
  last_error TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_jobs_dequeue ON jobs (status, run_after, priority_score DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_jobs_case ON jobs (case_uid, status);

CREATE TABLE IF NOT EXISTS case_evidence (
  id BIGSERIAL PRIMARY KEY,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  case_uid UUID NOT NULL REFERENCES cases(case_uid) ON DELETE CASCADE,
  evidence_id TEXT NOT NULL,
  evidence_kind TEXT NOT NULL CHECK (evidence_kind IN ('TX', 'ACCOUNT', 'ST', 'AP', 'F')),
  source_message_id TEXT,
  account_id TEXT,
  text_content TEXT,
  file_meta JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_uid, case_uid, evidence_id)
);
CREATE INDEX IF NOT EXISTS idx_case_evidence_case ON case_evidence (case_uid);

CREATE TABLE IF NOT EXISTS case_transfers (
  id BIGSERIAL PRIMARY KEY,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  case_uid UUID NOT NULL REFERENCES cases(case_uid) ON DELETE CASCADE,
  tx_ref TEXT NOT NULL,
  from_account TEXT NOT NULL,
  from_bank TEXT NOT NULL,
  to_account TEXT NOT NULL,
  to_bank TEXT NOT NULL,
  amount BIGINT NOT NULL,
  memo TEXT NOT NULL DEFAULT '',
  city_at TIMESTAMPTZ NOT NULL,
  UNIQUE (case_uid, tx_ref)
);
CREATE INDEX IF NOT EXISTS idx_case_transfers_case_time ON case_transfers (case_uid, city_at ASC);

CREATE TABLE IF NOT EXISTS case_account_ledger (
  case_uid UUID NOT NULL REFERENCES cases(case_uid) ON DELETE CASCADE,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  bank_id TEXT NOT NULL,
  account_view TEXT CHECK (account_view IN ('FULL', 'LIMITED')),
  available_balance BIGINT,
  stolen_in BIGINT NOT NULL DEFAULT 0,
  stolen_out BIGINT NOT NULL DEFAULT 0,
  still_present BIGINT NOT NULL DEFAULT 0,
  already_frozen BIGINT NOT NULL DEFAULT 0,
  verdict_tier TEXT CHECK (verdict_tier IN ('Strong', 'Uncertain', 'Weak', 'Contradicted')),
  verdict_score INT,
  verdict_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  unknowns JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (case_uid, account_id)
);
CREATE INDEX IF NOT EXISTS idx_ledger_run_account ON case_account_ledger (run_uid, account_id);

CREATE TABLE IF NOT EXISTS outbox_actions (
  action_uid UUID PRIMARY KEY,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  case_uid UUID NOT NULL REFERENCES cases(case_uid) ON DELETE CASCADE,
  bank_id TEXT,
  action_type TEXT NOT NULL,
  idempotency_key UUID NOT NULL UNIQUE,
  request_payload JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'submitted', 'completed', 'rejected', 'unknown', 'failed')),
  city_action_id TEXT,
  ready_at TIMESTAMPTZ,
  response_payload JSONB,
  result_payload JSONB,
  error_code TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_outbox_case_status ON outbox_actions (case_uid, status);
CREATE INDEX IF NOT EXISTS idx_outbox_city_action ON outbox_actions (run_uid, city_action_id);

CREATE TABLE IF NOT EXISTS freezes (
  freeze_uid UUID PRIMARY KEY,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  case_uid UUID NOT NULL REFERENCES cases(case_uid) ON DELETE CASCADE,
  city_freeze_id TEXT NOT NULL,
  bank_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  amount BIGINT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('TEMPORARY', 'PERMANENT')),
  basis_doc_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('STARTING', 'ACTIVE', 'UNDER_REVIEW', 'LAPSED', 'RELEASED')),
  confirm_by TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_uid, city_freeze_id)
);
CREATE INDEX IF NOT EXISTS idx_freezes_bank_status ON freezes (bank_id, status);

CREATE TABLE IF NOT EXISTS watches (
  watch_uid UUID PRIMARY KEY,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  case_uid UUID NOT NULL REFERENCES cases(case_uid) ON DELETE CASCADE,
  city_action_id TEXT,
  account_id TEXT NOT NULL,
  bank_id TEXT NOT NULL,
  ends_at TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_watches_active ON watches (run_uid, active, account_id);

CREATE TABLE IF NOT EXISTS bank_documents (
  doc_id TEXT PRIMARY KEY,
  issuer TEXT NOT NULL,
  is_authorized_issuer BOOLEAN NOT NULL DEFAULT TRUE,
  title TEXT NOT NULL,
  issued_date DATE,
  effective_date DATE,
  replaces_doc_id TEXT,
  format TEXT NOT NULL CHECK (format IN ('TEXT', 'PDF')),
  body_text TEXT,
  pdf_base64 TEXT,
  extracted_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rule_cards (
  card_id UUID PRIMARY KEY,
  doc_id TEXT NOT NULL REFERENCES bank_documents(doc_id) ON DELETE CASCADE,
  issuer TEXT NOT NULL CHECK (issuer IN ('BCB', 'DOEL', 'NEON', 'OHB', 'SKY', 'CITY')),
  effective_from DATE,
  effective_to DATE,
  superseded_by_doc_id TEXT,
  is_fraud_rule BOOLEAN NOT NULL,
  action_allowed TEXT NOT NULL,
  requires_night_channel BOOLEAN NOT NULL DEFAULT FALSE,
  conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
  required_evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  approval_threshold_amount BIGINT,
  temp_freeze_minutes INT,
  max_freeze_amount BIGINT,
  source_quote TEXT NOT NULL DEFAULT '',
  raw_card JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rule_cards_lookup ON rule_cards (issuer, is_fraud_rule, action_allowed);

CREATE TABLE IF NOT EXISTS run_document_overrides (
  id BIGSERIAL PRIMARY KEY,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  bank_id TEXT NOT NULL CHECK (bank_id IN ('BCB', 'DOEL', 'NEON', 'OHB', 'SKY', 'CITY')),
  withdrawn_doc_id TEXT,
  new_doc_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  body_text TEXT,
  compiled_cards JSONB NOT NULL DEFAULT '[]'::jsonb,
  city_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_run_overrides_lookup ON run_document_overrides (run_uid, bank_id);

-- Idempotent column/constraint upgrades for previously created schemas
ALTER TABLE bank_documents ADD COLUMN IF NOT EXISTS is_authorized_issuer BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE bank_documents DROP CONSTRAINT IF EXISTS bank_documents_issuer_check;
ALTER TABLE rule_cards DROP CONSTRAINT IF EXISTS rule_cards_issuer_check;
ALTER TABLE rule_cards ADD CONSTRAINT rule_cards_issuer_check CHECK (issuer IN ('BCB', 'DOEL', 'NEON', 'OHB', 'SKY', 'CITY'));
ALTER TABLE run_document_overrides DROP CONSTRAINT IF EXISTS run_document_overrides_bank_id_check;
ALTER TABLE run_document_overrides ADD CONSTRAINT run_document_overrides_bank_id_check CHECK (bank_id IN ('BCB', 'DOEL', 'NEON', 'OHB', 'SKY', 'CITY'));

CREATE TABLE IF NOT EXISTS bank_notices (
  notice_id UUID PRIMARY KEY,
  bank_id TEXT NOT NULL CHECK (bank_id IN ('BCB', 'DOEL', 'NEON', 'OHB', 'SKY')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id UUID REFERENCES portal_users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bank_notices_active ON bank_notices (bank_id, active);

CREATE TABLE IF NOT EXISTS case_timeline (
  id BIGSERIAL PRIMARY KEY,
  case_uid UUID NOT NULL REFERENCES cases(case_uid) ON DELETE CASCADE,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  step_seq INT NOT NULL,
  step_type TEXT NOT NULL,
  city_time TIMESTAMPTZ,
  real_time TIMESTAMPTZ NOT NULL DEFAULT now(),
  input JSONB NOT NULL DEFAULT '{}'::jsonb,
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL,
  UNIQUE (case_uid, step_seq)
);
CREATE INDEX IF NOT EXISTS idx_case_timeline_case ON case_timeline (case_uid, step_seq);

CREATE TABLE IF NOT EXISTS case_decisions (
  decision_id UUID PRIMARY KEY,
  case_uid UUID NOT NULL REFERENCES cases(case_uid) ON DELETE CASCADE,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  account_id TEXT,
  bank_id TEXT,
  tier TEXT NOT NULL CHECK (tier IN ('Strong', 'Uncertain', 'Weak', 'Contradicted')),
  score INT NOT NULL,
  reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  doc_id TEXT,
  evidence_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  confidence DOUBLE PRECISION NOT NULL,
  unknowns JSONB NOT NULL DEFAULT '[]'::jsonb,
  applied_correction_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  city_time TIMESTAMPTZ,
  real_time TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_case_decisions_case ON case_decisions (case_uid, real_time);

CREATE TABLE IF NOT EXISTS llm_calls (
  call_id UUID PRIMARY KEY,
  run_uid UUID REFERENCES runs(run_uid) ON DELETE SET NULL,
  case_uid UUID REFERENCES cases(case_uid) ON DELETE SET NULL,
  purpose TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_tokens INT NOT NULL DEFAULT 0,
  completion_tokens INT NOT NULL DEFAULT 0,
  total_tokens INT NOT NULL DEFAULT 0,
  cost_usd NUMERIC(12, 8) NOT NULL DEFAULT 0,
  latency_ms INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_llm_calls_case ON llm_calls (case_uid);

CREATE TABLE IF NOT EXISTS officer_corrections (
  correction_id UUID PRIMARY KEY,
  case_uid UUID NOT NULL REFERENCES cases(case_uid) ON DELETE CASCADE,
  decision_id UUID REFERENCES case_decisions(decision_id) ON DELETE SET NULL,
  bank_id TEXT NOT NULL CHECK (bank_id IN ('BCB', 'DOEL', 'NEON', 'OHB', 'SKY')),
  account_id TEXT,
  signal_signature JSONB NOT NULL,
  verdict_was_wrong BOOLEAN NOT NULL DEFAULT TRUE,
  suggested_adjustment TEXT NOT NULL CHECK (suggested_adjustment IN ('up', 'down')),
  reason TEXT NOT NULL,
  created_by_user_id UUID REFERENCES portal_users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_officer_corrections_bank ON officer_corrections (bank_id, created_at DESC);

CREATE TABLE IF NOT EXISTS case_links (
  id BIGSERIAL PRIMARY KEY,
  run_uid UUID NOT NULL REFERENCES runs(run_uid) ON DELETE CASCADE,
  case_uid_a UUID NOT NULL REFERENCES cases(case_uid) ON DELETE CASCADE,
  case_uid_b UUID NOT NULL REFERENCES cases(case_uid) ON DELETE CASCADE,
  shared_account_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_uid, case_uid_a, case_uid_b, shared_account_id)
);
