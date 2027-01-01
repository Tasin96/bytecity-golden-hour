# Byte City API Summary (Verified from `http://localhost:12027/openapi.json` & `/API.md`)

- **Base URL:** `CITY_URL` (`http://localhost:12027/v1` for Test Runner; emailed URL for Evaluator)
- **Auth:** `Authorization: Bearer <CITY_KEY>` on every API call AND every incoming webhook event to our `POST /events`.
- **Rate Limits:** 10 req/s per run, 10 req/s for `/v1/documents`, max 2 active runs, max 1 MB JSON body, `Content-Length` required (no chunked request bodies).

## 1. Endpoints (19 total)
- `GET /v1/documents` (`issuer`, `format=TEXT|PDF`, `limit<=50`, `offset`) & `GET /v1/documents/{document}/file`
- `POST /v1/runs`, `POST /v1/runs/{run}/stop` (Test Runner only; `403 ORGANIZERS_ONLY` on Evaluator)
- `POST /v1/runs/{run}/banks/{bank}/connect` (`{ token }`)
- `GET /v1/runs/{run}` (run status `JOINING|RUNNING|ENDED`, `at`, `ends_at`, `messages`, `cases`)
- `GET /v1/runs/{run}/inbox?after={n}` (missed events after sequence `n`)
- `GET /v1/runs/{run}/documents` (run-scoped documents including `withdrawn_at`)
- `GET /v1/runs/{run}/actions/{action}`, `GET /v1/runs/{run}/freezes/{freeze}`, `GET /v1/runs/{run}/files/{file}`
- `GET /v1/runs/{run}/transfers/{transfer}` (`CASH` means cash in/out)
- `GET /v1/runs/{run}/accounts/{account}` (`view=FULL` or `view=LIMITED` for unconnected banks)
- `GET /v1/runs/{run}/accounts/{account}/transfers` (`?from=&to=`, max 200; unconnected returns tonight only with `dealt_before` instead of `other`/`memo`)
- `POST /v1/runs/{run}/messages/{message}/reply` (`{ message }`)
- `POST /v1/runs/{run}/cases` (`{ message_ids }`), `POST /v1/runs/{run}/cases/{case}/messages` (`{ message_id }`)
- `POST /v1/runs/{run}/cases/{case}/actions` (accepts `Idempotency-Key` header; returns `202 { action_id, ready_at }`)
- `POST /v1/runs/{run}/cases/{case}/close` (`{ outcome, message_to_caller, report_to_bank, evidence }`)

## 2. Webhook Event Types (`POST /events`, answer `200` within 5 s)
`BANK_JOINED`, `RUN_STARTED`, `MESSAGE`, `ACTION_RESULT`, `CALLER_UPDATE`, `TRANSFER_SEEN`, `FREEZE_LAPSED`, `RULE_CHANGE`, `RUN_ENDED`, `CONNECTION_CHECK` (`run_id="R-0", n=0`).

## 3. Action Durations (City Minutes)
- `WATCH_ACCOUNT`: 1 (watch window 5..30 mins)
- `ASK_CALLER`: 5 (`AVAILABLE | LATER | NONE`; `LATER` emits `CALLER_UPDATE`)
- `SEND_CODE`: 1
- `REQUEST_FREEZE`: Usually 6 (`ready_at` exact; optional `channel: "NIGHT"`)
- `CONFIRM_FREEZE`: 3
- `RELEASE_FREEZE`: 2
- `ESCALATE`: 8
- `LIST_REQUESTS`: 1

## 4. Nine Fixed `ASK_CALLER` Values
`TRANSACTION_ID`, `AMOUNT_AND_TIME`, `RECIPIENT`, `PAYMENT_PROOF`, `ONE_TIME_CODE`, `RECENT_ACTIVITY`, `POLICE_REPORT`, `HOW_IT_HAPPENED`, `SOURCE_OF_MONEY`.

## 5. Action Rejection Reasons
`BASIS_INVALID`, `EVIDENCE_MISSING`, `POLICE_REPORT_REQUIRED`, `OVER_LIMIT`, `WRONG_CHANNEL`, `DUPLICATE_REQUEST`, `INSUFFICIENT_BALANCE`, `FREEZE_ENDED`.

## 6. HTTP Errors
`400` (`INVALID_JSON`, `INVALID_BODY`, `MISSING_FIELD`, `UNKNOWN_FIELD`, `WRONG_TYPE`, `INVALID_VALUE`),
`401` (`MISSING_KEY`, `WRONG_KEY`),
`403` (`TOKEN_INVALID`, `BANK_NOT_CONNECTED`, `ORGANIZERS_ONLY`),
`404` (`PATH_NOT_FOUND`, `RUN_NOT_FOUND`, `BANK_NOT_FOUND`, `MESSAGE_NOT_FOUND`, `MESSAGE_NOT_IN_CASE`, `CASE_NOT_FOUND`, `ACTION_NOT_FOUND`, `FREEZE_NOT_FOUND`, `FILE_NOT_FOUND`, `ACCOUNT_NOT_FOUND`, `TRANSFER_NOT_FOUND`),
`405` (`METHOD_NOT_ALLOWED`),
`409` (`RUN_NOT_STARTED`, `RUN_FINISHED`, `CASE_CLOSED`, `MESSAGE_IN_CASE`, `KEY_REUSED`, `TOO_MANY_RUNS`),
`411` (`LENGTH_REQUIRED`), `413` (`BODY_TOO_LARGE`), `429` (`SLOW_DOWN`), `500` (`CITY_ERROR`), `503` (`BANK_UNAVAILABLE`), `504` (`BANK_TIMEOUT`).
