# Golden Hour Architecture & Flow Diagrams

> Companion visual documentation for Byte City AI Hackathon — Mission 02 (**Team NSTU_Proloy**).

---

## 1. End-to-End System Topology & Data Isolation

```mermaid
flowchart LR
    BC["Byte City Server (Test Runner / Evaluator)"] -->|"POST /events (Bearer CITY_KEY, <5s ACK)"| API["Fastify 5 API (0.0.0.0:3000)"]
    API -->|"Deduplicate (run_uid, event_n)"| PG[(PostgreSQL 18)]
    PG -->|"SKIP LOCKED jobs + Case Lock"| W["Investigation Worker (4 loops + sweep timer)"]
    W -->|"Language Extraction / Vision OCR / Q&A"| LLM["OpenAI-Compatible LLM (Haiku / Sonnet)"]
    W -->|"FIFO Trace + Rule Cards + Verdict Scoring"| PG
    W -->|"Transactional Outbox (Idempotency-Key)"| BC
    SP["Bank Officers & SaaS Admin SPA (React 19)"] -->|"Cookie Auth + Cross-Bank Projection"| API
```

---

## 2. Asynchronous Event Pipeline & Transactional Outbox Recovery

```mermaid
sequenceDiagram
    participant City as Byte City API
    participant Webhook as POST /events
    participant DB as PostgreSQL (inbox/jobs/outbox)
    participant Worker as InvestigationWorker

    City->>Webhook: POST event (run_id, n, kind, at)
    Webhook->>DB: INSERT inbox_events ON CONFLICT DO NOTHING + enqueue job
    Webhook-->>City: 200 OK (immediate, <5s SLA)

    Worker->>DB: Claim job via FOR UPDATE SKIP LOCKED
    Worker->>DB: Acquire per-case Promise lock (case_uid)
    Worker->>City: Lookups (GET transfers, accounts, older history)
    Worker->>DB: Run FIFO tracer + RuleCard matcher + verdict scorer
    Worker->>DB: INSERT outbox_actions (status='pending', idempotency_key)
    Worker->>City: POST /cases/{id}/actions (Idempotency-Key)

    alt 200/202 Submitted
        City-->>Worker: { action_id, ready_at }
        Worker->>DB: UPDATE outbox_actions status='submitted'
    else 504 BANK_TIMEOUT
        City-->>Worker: 504 BANK_TIMEOUT (unknown outcome)
        Worker->>DB: UPDATE outbox_actions status='unknown'
        Worker->>City: Periodic sweep retries SAME Idempotency-Key + GET /actions/{id}
    else 503 BANK_UNAVAILABLE / 429
        City-->>Worker: 503 / 429 (safe retry)
        Worker->>DB: Circuit-breaker backoff & reschedule job
    end
```

---

## 3. Freeze Decision & Bank Rule Precedence State Machine

```mermaid
stateDiagram-v2
    [*] --> ExtractClaim: MESSAGE received (Bangla/Banglish/English/PDF)
    ExtractClaim --> QAReply: Non-theft Q&A / CN-02 privacy check
    ExtractClaim --> CommercialReject: Goods/delivery dispute (CN-03) -> REJECTED
    ExtractClaim --> ReleaseFlow: Frozen account holder request
    ExtractClaim --> TraceGraph: Theft/scam report

    TraceGraph --> ScoreAccounts: BFS (<=5 hops) + FIFO attribution + balance cap
    ScoreAccounts --> SkipInnocent: Contradicted or petty incidental merchant spill
    ScoreAccounts --> MatchRule: Strong / Uncertain mule candidate

    MatchRule --> Escalate: Above desk cap (e.g., BCB > 100k AP-)
    MatchRule --> AskCaller: Missing ST- / F- (e.g., SKY statement, NB > 25k GD)
    MatchRule --> TempFreeze: Fast-hold rule (NB-C14) -> renew or CONFIRM_FREEZE
    MatchRule --> PermFreeze: Rule satisfied -> REQUEST_FREEZE (NIGHT if OH-C07)

    TempFreeze --> PermFreeze: CONFIRM_FREEZE accepted
    PermFreeze --> UnderReview: RULE_CHANGE withdraws old doc
    UnderReview --> PermFreeze: Re-verify & CONFIRM_FREEZE under new rule
```

---

## 4. Portal Role & Cross-Bank Privacy Boundary

```mermaid
flowchart TD
    Auth["Cookie Session (httpOnly HMAC)"] --> CheckBank{"Bank Approved?"}
    CheckBank -->|"pending / suspended"| Deny["403 Forbidden (Portal Blocked, AI Still Runs)"]
    CheckBank -->|"approved (Officer)"| Isolate["Filter Cases Involving Bank"]
    CheckBank -->|"SaaS Admin"| AdminView["All Banks, Global Activity/Failures, LLM Cost, Rule Sync"]

    Isolate --> Project{"Origin Bank vs Counterparty Bank?"}
    Project -->|"Own Bank Account"| Full["Unmasked account ID, actions, freezes, Money Map"]
    Project -->|"Other Bank Counterparty"| Mask["Masked ID (DW-****123), transfer amount & time only, no foreign notes"]
```
