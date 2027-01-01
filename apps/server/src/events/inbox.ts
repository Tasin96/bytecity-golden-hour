import crypto from "node:crypto";
import type { BankId, CityEvent } from "@golden-hour/shared";
import { normalizeCityBaseUrl } from "../city/client.js";
import type { DbPool } from "../db/pool.js";

export type RunStatus = "JOINING" | "RUNNING" | "ENDED";

export interface RunRecord {
  runUid: string;
  cityUrl: string;
  cityRunId: string;
  status: RunStatus;
  startsAt: string | null;
  endsAt: string | null;
  secondsPerMinute: number | null;
  lastEventN: number;
  firstEventAt: string | null;
}

export interface BankConnectTarget {
  runUid: string;
  cityRunId: string;
  bank: BankId;
  name: string;
  token: string;
}

export interface RecordEventResult {
  ignored: boolean;
  connectionCheck: boolean;
  deduplicated: boolean;
  runUid: string | null;
  cityRunId: string;
  shouldConnectBank: BankConnectTarget | null;
  jobEnqueued: boolean;
}

export interface QueuedJob {
  jobId: string;
  runUid: string;
  caseUid: string | null;
  jobType: string;
  priorityScore: number;
  attempts: number;
  payload: Record<string, unknown>;
}

export interface InboxStore {
  recordEvent(
    cityUrl: string,
    event: CityEvent,
    rawPayload?: unknown
  ): Promise<RecordEventResult>;
  markBankConnected(runUid: string, bank: BankId): Promise<void>;
  getRun(runUid: string): Promise<RunRecord | null>;
  listRuns(cityUrl?: string): Promise<RunRecord[]>;
  listRunEventNumbers(runUid: string): Promise<number[]>;
  claimNextJob(now?: Date): Promise<QueuedJob | null>;
  completeJob(jobId: string): Promise<void>;
  failJob(jobId: string, errorMessage: string, retryAfterMs?: number): Promise<void>;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
    .join(",")}}`;
}

function priorityForEvent(kind: CityEvent["kind"]): number {
  switch (kind) {
    case "ACTION_RESULT":
    case "TRANSFER_SEEN":
    case "FREEZE_LAPSED":
      return 100;
    case "CALLER_UPDATE":
      return 90;
    case "RULE_CHANGE":
      return 85;
    case "MESSAGE":
      return 80;
    case "RUN_STARTED":
    case "RUN_ENDED":
      return 70;
    default:
      return 50;
  }
}

function shouldEnqueueJob(kind: CityEvent["kind"]): boolean {
  return kind !== "CONNECTION_CHECK" && kind !== "BANK_JOINED";
}

function isRestartTrigger(
  existing: { status: RunStatus; lastEventN: number },
  existingEventPayload: unknown | undefined,
  event: CityEvent,
  rawPayload: unknown
): boolean {
  if (existing.status === "ENDED") {
    if (event.kind === "BANK_JOINED" || event.kind === "RUN_STARTED" || event.n === 1) {
      return true;
    }
    if (existingEventPayload === undefined) {
      return false;
    }
    return stableStringify(existingEventPayload) !== stableStringify(rawPayload);
  }

  if (existingEventPayload !== undefined) {
    if (stableStringify(existingEventPayload) !== stableStringify(rawPayload)) {
      return true;
    }
    if (existing.status !== "JOINING" && (event.kind === "BANK_JOINED" || event.n === 1)) {
      return true;
    }
  }

  return false;
}

export class InMemoryInboxStore implements InboxStore {
  private readonly runs = new Map<string, RunRecord>();
  private readonly runOrder: string[] = [];
  private readonly runBanks = new Map<
    string,
    { bankId: BankId; name: string; token: string; connected: boolean }
  >();
  private readonly events = new Map<
    string,
    { eventN: number; kind: string; cityAt: string; payload: unknown }
  >();
  private readonly jobs: Array<{
    job: QueuedJob;
    status: "pending" | "processing" | "done" | "failed";
    runAfterMs: number;
    createdAtMs: number;
    lastError?: string;
  }> = [];

  private findLatestRun(cityUrl: string, cityRunId: string): RunRecord | null {
    const normalized = normalizeCityBaseUrl(cityUrl);
    for (let i = this.runOrder.length - 1; i >= 0; i -= 1) {
      const uid = this.runOrder[i]!;
      const run = this.runs.get(uid);
      if (run && run.cityUrl === normalized && run.cityRunId === cityRunId) {
        return run;
      }
    }
    return null;
  }

  async recordEvent(
    cityUrl: string,
    event: CityEvent,
    rawPayload: unknown = event
  ): Promise<RecordEventResult> {
    if (event.kind === "CONNECTION_CHECK") {
      return {
        ignored: true,
        connectionCheck: true,
        deduplicated: false,
        runUid: null,
        cityRunId: event.run_id,
        shouldConnectBank: null,
        jobEnqueued: false,
      };
    }

    const normalizedUrl = normalizeCityBaseUrl(cityUrl);
    let run = this.findLatestRun(normalizedUrl, event.run_id);

    if (run) {
      const evKey = `${run.runUid}:${event.n}`;
      const existingEv = this.events.get(evKey);
      if (isRestartTrigger(run, existingEv?.payload, event, rawPayload)) {
        run.status = "ENDED";
        run = null;
      } else if (existingEv) {
        return {
          ignored: false,
          connectionCheck: false,
          deduplicated: true,
          runUid: run.runUid,
          cityRunId: event.run_id,
          shouldConnectBank: null,
          jobEnqueued: false,
        };
      }
    }

    if (!run) {
      run = {
        runUid: crypto.randomUUID(),
        cityUrl: normalizedUrl,
        cityRunId: event.run_id,
        status: "JOINING",
        startsAt: null,
        endsAt: null,
        secondsPerMinute: null,
        lastEventN: 0,
        firstEventAt: event.at,
      };
      this.runs.set(run.runUid, run);
      this.runOrder.push(run.runUid);
    }

    this.events.set(`${run.runUid}:${event.n}`, {
      eventN: event.n,
      kind: event.kind,
      cityAt: event.at,
      payload: rawPayload,
    });
    run.lastEventN = Math.max(run.lastEventN, event.n);
    run.firstEventAt = run.firstEventAt ?? event.at;

    let shouldConnectBank: BankConnectTarget | null = null;
    if (event.kind === "BANK_JOINED") {
      const bankKey = `${run.runUid}:${event.bank}`;
      const existingBank = this.runBanks.get(bankKey);
      if (!existingBank) {
        this.runBanks.set(bankKey, {
          bankId: event.bank,
          name: event.name,
          token: event.token,
          connected: false,
        });
        shouldConnectBank = {
          runUid: run.runUid,
          cityRunId: event.run_id,
          bank: event.bank,
          name: event.name,
          token: event.token,
        };
      } else if (!existingBank.connected) {
        shouldConnectBank = {
          runUid: run.runUid,
          cityRunId: event.run_id,
          bank: event.bank,
          name: event.name,
          token: existingBank.token,
        };
      }
    } else if (event.kind === "RUN_STARTED") {
      run.status = "RUNNING";
      run.startsAt = event.starts_at;
      run.endsAt = event.ends_at;
      run.secondsPerMinute = event.seconds_per_minute;
    } else if (event.kind === "RUN_ENDED") {
      run.status = "ENDED";
      run.endsAt = run.endsAt ?? event.at;
    }

    let jobEnqueued = false;
    if (shouldEnqueueJob(event.kind)) {
      this.jobs.push({
        job: {
          jobId: crypto.randomUUID(),
          runUid: run.runUid,
          caseUid: null,
          jobType: `EVENT_${event.kind}`,
          priorityScore: priorityForEvent(event.kind),
          attempts: 0,
          payload: {
            run_uid: run.runUid,
            city_run_id: event.run_id,
            event_n: event.n,
            event,
          },
        },
        status: "pending",
        runAfterMs: 0,
        createdAtMs: Date.now(),
      });
      jobEnqueued = true;
    }

    return {
      ignored: false,
      connectionCheck: false,
      deduplicated: false,
      runUid: run.runUid,
      cityRunId: event.run_id,
      shouldConnectBank,
      jobEnqueued,
    };
  }

  async markBankConnected(runUid: string, bank: BankId): Promise<void> {
    const entry = this.runBanks.get(`${runUid}:${bank}`);
    if (entry) {
      entry.connected = true;
    }
  }

  async getRun(runUid: string): Promise<RunRecord | null> {
    const run = this.runs.get(runUid);
    return run ? { ...run } : null;
  }

  async listRuns(cityUrl?: string): Promise<RunRecord[]> {
    const normalized = cityUrl ? normalizeCityBaseUrl(cityUrl) : null;
    const out: RunRecord[] = [];
    for (const uid of this.runOrder) {
      const run = this.runs.get(uid);
      if (run && (!normalized || run.cityUrl === normalized)) {
        out.push({ ...run });
      }
    }
    return out;
  }

  async listRunEventNumbers(runUid: string): Promise<number[]> {
    const nums: number[] = [];
    const prefix = `${runUid}:`;
    for (const [k, ev] of this.events.entries()) {
      if (k.startsWith(prefix)) {
        nums.push(ev.eventN);
      }
    }
    return nums.sort((a, b) => a - b);
  }

  async claimNextJob(now: Date = new Date()): Promise<QueuedJob | null> {
    const nowMs = now.getTime();
    let bestIdx = -1;
    for (let i = 0; i < this.jobs.length; i += 1) {
      const entry = this.jobs[i]!;
      if (entry.status !== "pending" || entry.runAfterMs > nowMs) continue;
      if (bestIdx === -1) {
        bestIdx = i;
        continue;
      }
      const best = this.jobs[bestIdx]!;
      if (
        entry.job.priorityScore > best.job.priorityScore ||
        (entry.job.priorityScore === best.job.priorityScore &&
          entry.createdAtMs < best.createdAtMs)
      ) {
        bestIdx = i;
      }
    }
    if (bestIdx === -1) return null;
    const chosen = this.jobs[bestIdx]!;
    chosen.status = "processing";
    chosen.job.attempts += 1;
    return { ...chosen.job };
  }

  async completeJob(jobId: string): Promise<void> {
    const found = this.jobs.find((j) => j.job.jobId === jobId);
    if (found) found.status = "done";
  }

  async failJob(jobId: string, errorMessage: string, retryAfterMs?: number): Promise<void> {
    const found = this.jobs.find((j) => j.job.jobId === jobId);
    if (!found) return;
    found.lastError = errorMessage;
    if (retryAfterMs !== undefined && retryAfterMs >= 0) {
      found.status = "pending";
      found.runAfterMs = Date.now() + retryAfterMs;
    } else {
      found.status = "failed";
    }
  }
}

export class PgInboxStore implements InboxStore {
  constructor(private readonly pool: DbPool) {}

  async recordEvent(
    cityUrl: string,
    event: CityEvent,
    rawPayload: unknown = event
  ): Promise<RecordEventResult> {
    if (event.kind === "CONNECTION_CHECK") {
      return {
        ignored: true,
        connectionCheck: true,
        deduplicated: false,
        runUid: null,
        cityRunId: event.run_id,
        shouldConnectBank: null,
        jobEnqueued: false,
      };
    }

    const normalizedUrl = normalizeCityBaseUrl(cityUrl);
    const client = await this.pool.connect();

    try {
      await client.query("BEGIN");

      // Serialize run lookup/creation per (city_url, city_run_id) across concurrent webhook deliveries.
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
        [normalizedUrl, event.run_id]
      );

      const latestRunRes = await client.query<{
        run_uid: string;
        city_url: string;
        city_run_id: string;
        status: RunStatus;
        last_event_n: number;
      }>(
        `SELECT run_uid, city_url, city_run_id, status, last_event_n
         FROM runs
         WHERE city_url = $1 AND city_run_id = $2
         ORDER BY created_at DESC, run_uid DESC
         LIMIT 1
         FOR UPDATE`,
        [normalizedUrl, event.run_id]
      );

      let runUid: string | null = latestRunRes.rows[0]?.run_uid ?? null;
      const existingRun = latestRunRes.rows[0];

      if (existingRun) {
        const existingEvRes = await client.query<{ payload: unknown }>(
          `SELECT payload FROM inbox_events WHERE run_uid = $1 AND event_n = $2 LIMIT 1`,
          [existingRun.run_uid, event.n]
        );
        const existingPayload = existingEvRes.rows[0]?.payload;
        if (
          isRestartTrigger(
            { status: existingRun.status, lastEventN: existingRun.last_event_n },
            existingPayload,
            event,
            rawPayload
          )
        ) {
          if (existingRun.status !== "ENDED") {
            await client.query(
              `UPDATE runs SET status = 'ENDED', updated_at = now() WHERE run_uid = $1`,
              [existingRun.run_uid]
            );
          }
          runUid = null;
        } else if (existingPayload !== undefined) {
          await client.query("COMMIT");
          return {
            ignored: false,
            connectionCheck: false,
            deduplicated: true,
            runUid: existingRun.run_uid,
            cityRunId: event.run_id,
            shouldConnectBank: null,
            jobEnqueued: false,
          };
        }
      }

      if (!runUid) {
        runUid = crypto.randomUUID();
        await client.query(
          `INSERT INTO runs (run_uid, city_url, city_run_id, status, first_event_at, last_event_n)
           VALUES ($1, $2, $3, 'JOINING', $4, 0)`,
          [runUid, normalizedUrl, event.run_id, event.at]
        );
      }

      const insertEvRes = await client.query<{ id: string }>(
        `INSERT INTO inbox_events (run_uid, event_n, kind, city_at, payload)
         VALUES ($1, $2, $3, $4, $5::jsonb)
         ON CONFLICT (run_uid, event_n) DO NOTHING
         RETURNING id`,
        [runUid, event.n, event.kind, event.at, JSON.stringify(rawPayload)]
      );

      if (insertEvRes.rowCount === 0) {
        await client.query("COMMIT");
        return {
          ignored: false,
          connectionCheck: false,
          deduplicated: true,
          runUid,
          cityRunId: event.run_id,
          shouldConnectBank: null,
          jobEnqueued: false,
        };
      }

      await client.query(
        `UPDATE runs
         SET last_event_n = GREATEST(last_event_n, $2),
             first_event_at = COALESCE(first_event_at, $3),
             updated_at = now()
         WHERE run_uid = $1`,
        [runUid, event.n, event.at]
      );

      let shouldConnectBank: BankConnectTarget | null = null;
      if (event.kind === "BANK_JOINED") {
        await client.query(
          `INSERT INTO run_banks (run_uid, bank_id, bank_name, join_token, connected)
           VALUES ($1, $2, $3, $4, FALSE)
           ON CONFLICT (run_uid, bank_id) DO NOTHING`,
          [runUid, event.bank, event.name, event.token]
        );
        const bankRow = await client.query<{ join_token: string; connected: boolean }>(
          `SELECT join_token, connected FROM run_banks WHERE run_uid = $1 AND bank_id = $2`,
          [runUid, event.bank]
        );
        const row = bankRow.rows[0];
        if (row && !row.connected) {
          shouldConnectBank = {
            runUid,
            cityRunId: event.run_id,
            bank: event.bank,
            name: event.name,
            token: row.join_token,
          };
        }
      } else if (event.kind === "RUN_STARTED") {
        await client.query(
          `UPDATE runs
           SET status = 'RUNNING',
               starts_at = $2,
               ends_at = $3,
               seconds_per_minute = $4,
               updated_at = now()
           WHERE run_uid = $1`,
          [runUid, event.starts_at, event.ends_at, event.seconds_per_minute]
        );
      } else if (event.kind === "RUN_ENDED") {
        await client.query(
          `UPDATE runs
           SET status = 'ENDED',
               ends_at = COALESCE(ends_at, $2),
               updated_at = now()
           WHERE run_uid = $1`,
          [runUid, event.at]
        );
      }

      let jobEnqueued = false;
      if (shouldEnqueueJob(event.kind)) {
        await client.query(
          `INSERT INTO jobs (job_id, run_uid, case_uid, job_type, priority_score, payload)
           VALUES ($1, $2, NULL, $3, $4, $5::jsonb)`,
          [
            crypto.randomUUID(),
            runUid,
            `EVENT_${event.kind}`,
            priorityForEvent(event.kind),
            JSON.stringify({
              run_uid: runUid,
              city_run_id: event.run_id,
              event_n: event.n,
              event,
            }),
          ]
        );
        jobEnqueued = true;
      }

      await client.query("COMMIT");
      return {
        ignored: false,
        connectionCheck: false,
        deduplicated: false,
        runUid,
        cityRunId: event.run_id,
        shouldConnectBank,
        jobEnqueued,
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async markBankConnected(runUid: string, bank: BankId): Promise<void> {
    await this.pool.query(
      `UPDATE run_banks
       SET connected = TRUE,
           connected_at = COALESCE(connected_at, now())
       WHERE run_uid = $1 AND bank_id = $2`,
      [runUid, bank]
    );
  }

  async getRun(runUid: string): Promise<RunRecord | null> {
    const res = await this.pool.query<{
      run_uid: string;
      city_url: string;
      city_run_id: string;
      status: RunStatus;
      starts_at: Date | null;
      ends_at: Date | null;
      seconds_per_minute: number | null;
      last_event_n: number;
      first_event_at: Date | null;
    }>(
      `SELECT run_uid, city_url, city_run_id, status, starts_at, ends_at,
              seconds_per_minute, last_event_n, first_event_at
       FROM runs
       WHERE run_uid = $1`,
      [runUid]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      runUid: row.run_uid,
      cityUrl: row.city_url,
      cityRunId: row.city_run_id,
      status: row.status,
      startsAt: row.starts_at ? row.starts_at.toISOString() : null,
      endsAt: row.ends_at ? row.ends_at.toISOString() : null,
      secondsPerMinute: row.seconds_per_minute,
      lastEventN: row.last_event_n,
      firstEventAt: row.first_event_at ? row.first_event_at.toISOString() : null,
    };
  }

  async listRuns(cityUrl?: string): Promise<RunRecord[]> {
    const normalized = cityUrl ? normalizeCityBaseUrl(cityUrl) : null;
    const res = await this.pool.query<{
      run_uid: string;
      city_url: string;
      city_run_id: string;
      status: RunStatus;
      starts_at: Date | null;
      ends_at: Date | null;
      seconds_per_minute: number | null;
      last_event_n: number;
      first_event_at: Date | null;
    }>(
      normalized
        ? `SELECT run_uid, city_url, city_run_id, status, starts_at, ends_at,
                  seconds_per_minute, last_event_n, first_event_at
           FROM runs WHERE city_url = $1 ORDER BY created_at DESC`
        : `SELECT run_uid, city_url, city_run_id, status, starts_at, ends_at,
                  seconds_per_minute, last_event_n, first_event_at
           FROM runs ORDER BY created_at DESC`,
      normalized ? [normalized] : []
    );
    return res.rows.map((row) => ({
      runUid: row.run_uid,
      cityUrl: row.city_url,
      cityRunId: row.city_run_id,
      status: row.status,
      startsAt: row.starts_at ? row.starts_at.toISOString() : null,
      endsAt: row.ends_at ? row.ends_at.toISOString() : null,
      secondsPerMinute: row.seconds_per_minute,
      lastEventN: row.last_event_n,
      firstEventAt: row.first_event_at ? row.first_event_at.toISOString() : null,
    }));
  }

  async listRunEventNumbers(runUid: string): Promise<number[]> {
    const res = await this.pool.query<{ event_n: number }>(
      `SELECT event_n FROM inbox_events WHERE run_uid = $1 ORDER BY event_n ASC`,
      [runUid]
    );
    return res.rows.map((r) => r.event_n);
  }

  async claimNextJob(now: Date = new Date()): Promise<QueuedJob | null> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query<{
        job_id: string;
        run_uid: string;
        case_uid: string | null;
        job_type: string;
        priority_score: number;
        attempts: number;
        payload: Record<string, unknown>;
      }>(
        `SELECT job_id, run_uid, case_uid, job_type, priority_score, attempts, payload
         FROM jobs
         WHERE status = 'pending' AND run_after <= $1
         ORDER BY priority_score DESC, created_at ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
        [now.toISOString()]
      );
      const row = res.rows[0];
      if (!row) {
        await client.query("COMMIT");
        return null;
      }
      await client.query(
        `UPDATE jobs
         SET status = 'processing',
             attempts = attempts + 1,
             updated_at = now()
         WHERE job_id = $1`,
        [row.job_id]
      );
      await client.query("COMMIT");
      return {
        jobId: row.job_id,
        runUid: row.run_uid,
        caseUid: row.case_uid,
        jobType: row.job_type,
        priorityScore: row.priority_score,
        attempts: row.attempts + 1,
        payload: row.payload,
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async completeJob(jobId: string): Promise<void> {
    await this.pool.query(
      `UPDATE jobs SET status = 'done', updated_at = now() WHERE job_id = $1`,
      [jobId]
    );
  }

  async failJob(jobId: string, errorMessage: string, retryAfterMs?: number): Promise<void> {
    if (retryAfterMs !== undefined && retryAfterMs >= 0) {
      const nextRunAt = new Date(Date.now() + retryAfterMs).toISOString();
      await this.pool.query(
        `UPDATE jobs
         SET status = 'pending',
             last_error = $2,
             run_after = $3,
             updated_at = now()
         WHERE job_id = $1`,
        [jobId, errorMessage.slice(0, 1000), nextRunAt]
      );
      return;
    }
    await this.pool.query(
      `UPDATE jobs
       SET status = 'failed',
           last_error = $2,
           updated_at = now()
       WHERE job_id = $1`,
      [jobId, errorMessage.slice(0, 1000)]
    );
  }
}
