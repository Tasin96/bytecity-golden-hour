# Golden Hour — Byte City Cross-Bank Fraud Response Platform

**Team:** NSTU_Proloy (Tasin Islam, Rajesh Mozumder Ranti, Ahosan Habib, MD. Abedul Haque Arif)  
**Track:** Byte City AI Hackathon — Mission 02 (Golden Hour)

Golden Hour is an event-driven cross-bank fraud investigation engine and multi-bank analyst/admin workbench for **BCB**, **DOEL**, **NEON**, **OHB**, and **SKY**.

---

## Architecture Overview

| Layer | Package / Directory | Responsibility |
|---|---|---|
| Shared Contracts | [`packages/shared`](packages/shared) | Strict Zod schemas & types for Byte City events, bank IDs, accounts, transfers, freeze actions, claims, and case verdicts. |
| Server & Worker | [`apps/server`](apps/server) | Fastify 5 HTTP API (`/events`, `/api/*`, static SPA), PostgreSQL 18 migrations & `SKIP LOCKED` job queue, rule compiler, scanned-PDF vision OCR, FIFO stolen-fund tracer, behavioral scoring engine, transactional outbox, and orchestrator. |
| Analyst & Admin UI | [`apps/web`](apps/web) | React 19 + Vite + Tailwind + React Router + TanStack Query console featuring 3s live polling, interactive React Flow `MoneyMap`, rule document Text/PDF side drawer, timeline/evidence audit, LLM spend telemetry, bank notice guardrails, and Admin bank access control. |
| Architecture Diagrams | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Mermaid system topology, outbox recovery sequence, rule precedence state machine, and RBAC boundary diagrams. |
| Engineering Log | [`docs/DECISIONS.md`](docs/DECISIONS.md) | Architectural decisions, threat boundaries, rule precedence (`CN-01`), and tracing tradeoffs. |

### Core Design Principles
- **5-second Event SLA & Crash Recovery:** `POST /events` verifies Bearer auth, persists & deduplicates events on `(run_uid, event_n)` in PostgreSQL, returns `200 OK` immediately, and dispatches asynchronous work via `jobs` (`FOR UPDATE SKIP LOCKED`) with per-case serialization and startup inbox catch-up (`GET /v1/runs/{run}/inbox?after={n}`).
- **Transactional Outbox & `504` Recovery:** All outbound freeze, escalation, watch, statement, release, and close actions are recorded in `outbox_actions` with an `Idempotency-Key` prior to calling Byte City, automatically reconciling `504 BANK_TIMEOUT` (`unknown`) actions via the same `Idempotency-Key` + `GET /v1/runs/{run}/actions/{action_id}`.
- **AI Boundary ("LLM reads/writes language; Code decides/acts"):** Claims (Bangla, Banglish, English), bank manuals/circulars, scanned PDFs (`ocr.ts` raster PNG extraction + vision), and release explanations are extracted inside untrusted delimiters into strict Zod contracts. Deterministically compiled `rule_cards`, authorized-issuer enforcement (`CN-01`), FIFO tracing (`trace/ledger.ts`), and threshold/evidence planners (`engine/freezePlanner.ts`) control every action.
- **Privacy & Cross-Bank Isolation:** Masked phone-number logging (`records/logger.ts`), `CN-02` non-owner privacy & 72-hour SIM-change checks, cross-bank counterparty redaction in analyst views (`auth/isolation.ts`), and prompt-injection validation on bank notices (`rules/notices.ts`).

---

## Quick Start (Local Development)

### Prerequisites
- Node.js `>= 22.0.0` and `pnpm` (`12.31.0`)
- PostgreSQL 17/18 running locally (database `golden_hour`)

### 1. Configure Environment
```bash
cp .env.example .env
```
Fill in:
- `DATABASE_URL` (e.g., `postgresql://postgres:<password>@localhost:5432/golden_hour`)
- `CITY_URL` and `CITY_KEY`
- `LLM_API_KEY`, `LLM_FAST_MODEL`, `LLM_STRONG_MODEL`
- `SESSION_SECRET` (32+ random characters) and hackathon demo portal seed credentials (`SEED_ADMIN_*`, `SEED_BCB_*`, `SEED_NEON_*`)

### 2. Install, Build & Test
```bash
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test
```

### 3. Run Server & Web Portal
```bash
pnpm start
```
The unified Fastify server listens on `http://0.0.0.0:3000`:
- `POST /events` — Byte City webhook receiver
- `GET /health` — PostgreSQL & service health check
- `GET /` — Multi-bank Officer & Admin Portal

---

## Docker Compose & Cloud Blueprint Deployment

Ensure `.env` sets `POSTGRES_PASSWORD`, `DATABASE_URL` (pointing to host `postgres` inside Compose), and Byte City / LLM credentials:

```bash
docker compose up -d --build
```
- Built-in `migrate.ts` idempotently initializes all PostgreSQL tables and seeds `portal_banks` (`BCB`, `NEON` approved; `DOEL`, `OHB`, `SKY` pending Admin approval) on startup.
- On startup, Golden Hour syncs authorized Byte City documents (`/v1/documents`) and compiles structured `rule_cards`.
- For Render cloud deployment, apply [`render.yaml`](render.yaml) (Docker web service + managed PostgreSQL with TLS auto-detection via `DATABASE_SSL=true`).
