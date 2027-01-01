# Engineering & Architectural Decisions (`docs/DECISIONS.md`)

> Living log of design choices, rejected alternatives, assumptions, and known limits for Golden Hour (Byte City AI Hackathon, Mission 02).

---

## 1. Tech Stack & Monorepo Layout
- **Choice:** TypeScript (`pnpm` workspaces) with Fastify 5 (`apps/server`), React 19 + Vite + Tailwind (`apps/web`), shared Zod contracts (`packages/shared`), and PostgreSQL 18.
- **Rejected:** Python/FastAPI (stronger shared type safety across server, worker, and frontend using one Zod schema package in TypeScript) and Next.js / separate backend+frontend servers (single Fastify server serves both `/events`, `/api/*`, and the built Vite SPA cleanly on one port with zero CORS/proxy drift).
- **Queue & Concurrency:** PostgreSQL `FOR UPDATE SKIP LOCKED` job queue instead of Redis/BullMQ. Keeps deployment to a single database + single service, survives restarts natively, and supports per-case advisory/row locking (`case_uid`) while running independent cases concurrently.

## 2. Core AI Boundary ("LLM reads/writes language; Code decides/acts")
- **Choice:** Strict separation between language understanding/generation (`llm/`) and deterministic investigation, identity checks, tracing, rule matching, sizing, and API execution (`cases/`, `trace/`, `rules/`, `decide/`, `city/`).
- **Rejected:** Single autonomous LLM agent with tool-calling loop. Tool-calling agents are high-latency under 9 s/city-minute pressure, non-deterministic, vulnerable to prompt injection in customer messages/PDFs/payment notes, and hard to audit.
- **Prompt Injection Defense:** Customer messages, PDF contents, and payment notes are always passed inside explicit data delimiters and validated strictly against Zod schemas; the LLM never receives action-execution capabilities.

## 3. Run & Event Identity Isolation
- **Choice:** Internal surrogate UUID `run_uid` mapped uniquely to `(city_url, city_run_id, boot_epoch)` / active run lifecycle so restarted Test Runner or Evaluator `R-1` runs never collide with historical records. Event deduplication uses unique index `(run_uid, event_n)` — verified against `openapi.json` that only `MESSAGE` has `id` (`MSG-...`), whereas every webhook event carries integer sequence `n`. `CONNECTION_CHECK` (`run_id="R-0", n=0`) is acknowledged with `200` without creating run state.
- **Rejected:** Using raw `run_id` (`R-1`) as primary key. Would corrupt or mix records across Test Runner restarts and Evaluator switches.

## 4. Transactional Outbox & Unknown Action Reconciliation
- **Choice:** Every outbound action (`freeze`, `confirm`, `release`, `ask`, `watch`, `reply`, `close`, etc.) is persisted to an `outbox_actions` table *before* calling the Byte City API. Timeouts/5xx mark the action `unknown` and trigger reconciliation before any retry.
- **Rejected:** Fire-and-forget HTTP retries. In Byte City, an unanswered request *may or may not have succeeded*; blind retries risk double-freezing or invalid state transitions.

## 5. Money Tracing Model (FIFO Stolen-Money Attribution)
- **Choice:** Hop-by-hop outgoing trace after receipt timestamp with a per-account ledger (`stolen_in`, `stolen_out`, `still_present`), cycle detection, depth bound, and FIFO attribution ("stolen money leaves first" when commingled with clean funds).
- **Limits & Tradeoffs:** FIFO maximizes recovery urgency during the golden hour, whereas LIFO or pro-rata attribution would protect more pre-existing clean balance when accounts mix funds heavily. Therefore, trace confidence is paired with behavioral signals (`Strong`, `Uncertain`, `Weak`, `Contradicted`) and exact balance caps: `freeze_amount = min(stolen_still_present, available_balance) - already_frozen`.

## 6. Deployment & Database Access
- **Choice:** Single always-on host/container running Node.js (Fastify serving API + static SPA) + PostgreSQL, containerized with Docker Compose for portable VM deployment.
- **Rejected:** Serverless functions or sleeping free tiers (would drop background watches, miss 5 s `/events` SLA on cold starts, and lose in-flight timers).

## 7. Document Authority & Runtime Rule Precedence (`CN-01`)
- **Choice:** Compile all `/v1/documents` once into PostgreSQL `bank_documents` + `rule_cards` with explicit `is_authorized_issuer` check allowing only the 5 member banks (`BCB`, `DOEL`, `NEON`, `OHB`, `SKY`) and `CITY` (City Banking Office), automatically rejecting unauthorized decoy issuances (e.g., `FC-02`). Deterministic selection sorts `circular > manual`, enforces `effective_from <= run_date`, models `basisDocId` separately from `docId` (e.g., `OH-C07` local `23:30-06:00` `NIGHT` channel citing `OH-M05`), and scopes `RULE_CHANGE` withdrawals strictly per `run_uid`.
- **Rejected:** Prompt-stuffing raw text of 97 documents per case into the LLM, which fails determinism, inflates per-case LLM cost, and exposes freeze selection to decoy documents.

## 8. Portable Scanned-PDF Vision OCR (`ocr.ts`)
- **Choice:** Embedded raster extraction via `pdfjs-dist` operator list + pure Node.js `node:zlib` RGB PNG encoder feeding multimodal vision OCR cleanly.
- **Rejected:** Native `canvas` / `sharp` C++ addons or shell `poppler` binaries, which fail or diverge between Windows dev hosts and minimal Linux Docker images.

## 9. Behavioral Scoring Safeguards (`BC-C08`, `CN-03`, `DW-M02`)
- **Choice:** Distinguish `PERSONAL` wallets from explicit `MERCHANT`/`BUSINESS` and balanced two-way `AGENT` accounts, detect same-night rapid `CASH` drains before a second victim's funds leave, and suppress `LONG_NORMAL_HISTORY` innocence credits when `BC-C08` indicators appear (recent SIM swap or sudden multi-stranger volume spike with fast drain).
- **Tradeoff:** Protects long-standing legitimate merchants (`similarPastPayments`, `MEMO` trade cues, `commercial_goods_dispute` exits) while stopping sold/compromised personal wallets immediately.

## 10. Privacy, Masked Logging & Cross-Bank Isolation
- **Choice:** Fastify built-in HTTP logging is disabled in favor of a global masked logger redacting Bangladesh and international phone numbers; `CN-02` rules suppress victim balances/names/transfers when third-party callers report theft and disregard `ONE_TIME_CODE` alone if account SIM changed within 72 hours. Portal queries restrict officers to their bank with cross-bank counterparty masking (`isolation.ts`) and enforce guardrail blocks against prompt-injected bank notices.
