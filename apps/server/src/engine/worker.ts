import { CityEventSchema } from "@golden-hour/shared";
import { ByteCityClient, CityApiError } from "../city/client.js";
import type { DbPool } from "../db/pool.js";
import type { InboxStore } from "../events/inbox.js";
import type { LlmProvider } from "../llm/provider.js";
import { logger } from "../records/logger.js";
import {
  InFlightActionError,
  processQueuedJob,
  sweepTemporaryFreezes,
  type OrchestratorContext,
} from "./orchestrator.js";

export interface WorkerOptions {
  pool: DbPool;
  inboxStore: InboxStore;
  cityClient: ByteCityClient;
  llmProvider: LlmProvider | null;
  cityUrl: string;
  concurrency?: number;
  pollIntervalMs?: number;
}

/**
 * Durable background worker pulling PostgreSQL SKIP LOCKED jobs concurrently across cases
 * while serializing work per case lock key. Also handles startup recovery of missed City events.
 */
export class InvestigationWorker {
  private readonly concurrency: number;
  private readonly pollIntervalMs: number;
  private readonly ctx: OrchestratorContext;
  private readonly caseLocks = new Map<string, Promise<unknown>>();
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;
  private activeLoops: Promise<void>[] = [];
  private wakeResolvers: Array<() => void> = [];

  constructor(private readonly options: WorkerOptions) {
    this.concurrency = options.concurrency ?? 4;
    this.pollIntervalMs = options.pollIntervalMs ?? 1200;
    this.ctx = {
      pool: options.pool,
      cityClient: options.cityClient,
      llmProvider: options.llmProvider,
    };
  }

  private withCaseLock = async <T>(lockKey: string, fn: () => Promise<T>): Promise<T> => {
    const prev = this.caseLocks.get(lockKey) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    this.caseLocks.set(lockKey, run);
    try {
      return await run;
    } finally {
      if (this.caseLocks.get(lockKey) === run) {
        this.caseLocks.delete(lockKey);
      }
    }
  };

  async recoverOnStartup(): Promise<void> {
    // Release any jobs left in 'processing' if the server restarted mid-flight
    await this.options.pool.query(
      `UPDATE jobs SET status = 'pending', updated_at = now() WHERE status = 'processing'`
    );

    // Pull missed events for runs that were still active before restart
    const activeRuns = await this.options.pool.query<{
      run_uid: string;
      city_run_id: string;
      last_event_n: number;
    }>(`SELECT run_uid, city_run_id, last_event_n FROM runs WHERE status IN ('JOINING', 'RUNNING')`);

    for (const run of activeRuns.rows) {
      try {
        const inbox = await this.options.cityClient.getInboxAfter(
          run.city_run_id,
          run.last_event_n
        );
        for (const rawEv of inbox.events) {
          const parsed = CityEventSchema.safeParse(rawEv);
          if (!parsed.success) continue;
          const res = await this.options.inboxStore.recordEvent(
            this.options.cityUrl,
            parsed.data,
            rawEv
          );
          if (res.shouldConnectBank) {
            try {
              const conn = await this.options.cityClient.connectBank(
                res.shouldConnectBank.cityRunId,
                res.shouldConnectBank.bank,
                res.shouldConnectBank.token
              );
              await this.options.inboxStore.markBankConnected(res.runUid!, conn.bank);
            } catch (err) {
              logger.warn("worker", "Recovery connectBank failed", {
                bank: res.shouldConnectBank.bank,
                error: err instanceof Error ? err.message : String(err),
              });
            }
          }
        }
        if (inbox.events.length > 0) {
          logger.info("worker", "Recovered missed Byte City events", {
            cityRunId: run.city_run_id,
            count: inbox.events.length,
          });
        }
      } catch (err) {
        logger.warn("worker", "Failed inbox catch-up for run", {
          cityRunId: run.city_run_id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  start(): void {
    this.stopped = false;
    this.activeLoops = Array.from({ length: this.concurrency }, (_, idx) =>
      this.workerLoop(idx)
    );
    let tickCount = 0;
    let sweeping = false;
    this.timer = setInterval(() => {
      this.wakeUp();
      tickCount += 1;
      if (tickCount % 2 === 0 && !sweeping && !this.stopped) {
        sweeping = true;
        sweepTemporaryFreezes(this.ctx, this.withCaseLock)
          .catch((err) =>
            logger.warn("worker", "Temporary freeze sweep failed", {
              error: err instanceof Error ? err.message : String(err),
            })
          )
          .finally(() => {
            sweeping = false;
          });
      }
    }, this.pollIntervalMs);
  }

  wakeUp(): void {
    const waiters = this.wakeResolvers.splice(0, this.wakeResolvers.length);
    for (const resolve of waiters) resolve();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.wakeUp();
    await Promise.allSettled(this.activeLoops);
  }

  private waitForWake(): Promise<void> {
    return new Promise((resolve) => {
      this.wakeResolvers.push(resolve);
    });
  }

  private async workerLoop(workerIdx: number): Promise<void> {
    while (!this.stopped) {
      try {
        const job = await this.options.inboxStore.claimNextJob();
        if (!job) {
          await this.waitForWake();
          continue;
        }

        try {
          await processQueuedJob(this.ctx, job, this.withCaseLock);
          await this.options.inboxStore.completeJob(job.jobId);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isTransient =
            err instanceof InFlightActionError ||
            (err instanceof CityApiError &&
              (err.statusCode === 503 ||
                err.statusCode === 504 ||
                err.statusCode === 429 ||
                err.errorCode === "CIRCUIT_OPEN" ||
                err.errorCode === "RUN_NOT_STARTED"));

          if (isTransient && job.attempts < 8) {
            const backoffMs =
              err instanceof InFlightActionError ? 800 : Math.min(15_000, 1000 * job.attempts);
            logger.warn("worker", "Transient error processing job; rescheduling", {
              workerIdx,
              jobId: job.jobId,
              jobType: job.jobType,
              attempt: job.attempts,
              backoffMs,
              error: msg,
            });
            await this.options.inboxStore.failJob(job.jobId, msg, backoffMs);
          } else {
            logger.error("worker", "Job failed permanently", {
              workerIdx,
              jobId: job.jobId,
              jobType: job.jobType,
              attempts: job.attempts,
              error: msg,
            });
            await this.options.inboxStore.failJob(job.jobId, msg);
          }
        }
      } catch (loopErr) {
        logger.error("worker", "Unexpected worker loop error", {
          workerIdx,
          error: loopErr instanceof Error ? loopErr.message : String(loopErr),
        });
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }
}
