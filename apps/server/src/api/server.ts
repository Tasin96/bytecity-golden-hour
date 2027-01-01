import fastifyCookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import { CityEventSchema, type BankId } from "@golden-hour/shared";
import Fastify, { type FastifyInstance } from "fastify";
import fs from "node:fs";
import path from "node:path";
import { verifyBearerCityKey } from "../auth/security.js";
import type { ByteCityClient } from "../city/client.js";
import type { DbPool } from "../db/pool.js";
import type { BankConnectTarget, InboxStore } from "../events/inbox.js";
import type { LlmProvider } from "../llm/provider.js";
import { logger } from "../records/logger.js";
import { registerPortalRoutes } from "./portalRoutes.js";

export type BankConnectClient = Pick<ByteCityClient, "connectBank">;

export interface CreateServerOptions {
  cityKey: string;
  cityUrl: string;
  inboxStore: InboxStore;
  cityClient?: BankConnectClient & Partial<ByteCityClient>;
  pool?: DbPool;
  sessionSecret?: string;
  llmProvider?: LlmProvider | null;
  staticDir?: string;
  onEventEnqueued?: () => void;
  onConnectionOrJoin?: () => void;
  connectRetryDelayMs?: number;
}

export interface ServerHandle {
  app: FastifyInstance;
  flushBackgroundTasks: () => Promise<void>;
}

async function connectBankWithRetry(
  client: BankConnectClient,
  inboxStore: InboxStore,
  target: BankConnectTarget,
  retryDelayMs: number
): Promise<void> {
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await client.connectBank(target.cityRunId, target.bank, target.token);
      await inboxStore.markBankConnected(target.runUid, res.bank);
      logger.info("city", "Connected bank for run", {
        runUid: target.runUid,
        cityRunId: target.cityRunId,
        bank: target.bank,
        connected: res.connected,
      });
      return;
    } catch (err) {
      logger.warn("city", "Bank connect attempt failed", {
        runUid: target.runUid,
        cityRunId: target.cityRunId,
        bank: target.bank,
        attempt,
        err,
      });
      if (attempt < maxAttempts) {
        const waitMs = Math.min(2500, retryDelayMs * Math.pow(2, attempt - 1));
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }
  logger.error("city", "Exhausted bank connect retries", {
    runUid: target.runUid,
    cityRunId: target.cityRunId,
    bank: target.bank as BankId,
  });
}

export function buildServer(options: CreateServerOptions): ServerHandle {
  // Disable Fastify built-in pino stdout logs so all logging passes through our masked logger.
  const app = Fastify({
    logger: false,
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  });

  const pendingTasks = new Set<Promise<void>>();
  const retryDelayMs = options.connectRetryDelayMs ?? 250;

  const trackBackgroundTask = (promise: Promise<void>) => {
    pendingTasks.add(promise);
    void promise.finally(() => {
      pendingTasks.delete(promise);
    });
  };

  app.setErrorHandler((err, _request, reply) => {
    const pgCode = (err as { code?: unknown }).code;
    if (pgCode === "22P02") {
      return reply.status(400).send({
        error: "INVALID_ID",
        message: "Malformed identifier syntax",
      });
    }
    const statusCode =
      typeof (err as { statusCode?: number }).statusCode === "number"
        ? (err as { statusCode: number }).statusCode
        : 500;
    const message = err instanceof Error ? err.message : "Internal server error";
    logger.error("http", "Unhandled request error", { statusCode, message });
    return reply.status(statusCode >= 400 && statusCode < 600 ? statusCode : 500).send({
      error: statusCode >= 400 && statusCode < 500 ? "BAD_REQUEST" : "INTERNAL_ERROR",
      message: statusCode >= 500 ? "Internal server error" : message,
    });
  });

  app.get("/health", async (_request, reply) => {
    let dbState: "connected" | "memory" | "error" = options.pool ? "connected" : "memory";
    if (options.pool) {
      try {
        await options.pool.query("SELECT 1");
      } catch (err) {
        dbState = "error";
        logger.error("http", "Healthcheck DB query failed", { err });
        return reply.status(503).send({
          ok: false,
          service: "golden-hour",
          db: dbState,
        });
      }
    }
    return reply.status(200).send({
      ok: true,
      service: "golden-hour",
      db: dbState,
      uptime_s: Math.floor(process.uptime()),
    });
  });

  app.post("/events", async (request, reply) => {
    if (!verifyBearerCityKey(request.headers.authorization, options.cityKey)) {
      logger.warn("events", "Rejected unauthorized POST /events call");
      return reply.status(401).send({
        error: "UNAUTHORIZED",
        message: "Missing or invalid Bearer CITY_KEY",
      });
    }

    const parsed = CityEventSchema.safeParse(request.body);
    if (!parsed.success) {
      logger.warn("events", "Rejected invalid event payload", {
        issues: parsed.error.issues.slice(0, 5),
      });
      return reply.status(400).send({
        error: "INVALID_EVENT",
        message: "Event body failed schema validation",
        issues: parsed.error.issues,
      });
    }

    const event = parsed.data;
    const result = await options.inboxStore.recordEvent(options.cityUrl, event, request.body);

    if (result.connectionCheck) {
      logger.info("events", "Handled CONNECTION_CHECK", {
        runId: event.run_id,
        n: event.n,
      });
      options.onConnectionOrJoin?.();
      return reply.status(200).send({
        ok: true,
        kind: event.kind,
        connection_check: true,
      });
    }

    logger.info("events", "Recorded City event", {
      kind: event.kind,
      cityRunId: event.run_id,
      runUid: result.runUid,
      n: event.n,
      deduplicated: result.deduplicated,
    });

    if (result.shouldConnectBank && options.cityClient) {
      options.onConnectionOrJoin?.();
      trackBackgroundTask(
        connectBankWithRetry(
          options.cityClient,
          options.inboxStore,
          result.shouldConnectBank,
          retryDelayMs
        )
      );
    }

    if (result.jobEnqueued) {
      options.onEventEnqueued?.();
    }

    return reply.status(200).send({
      ok: true,
      kind: event.kind,
      run_id: event.run_id,
      n: event.n,
      run_uid: result.runUid,
      deduplicated: result.deduplicated,
    });
  });

  if (options.pool && options.sessionSecret) {
    app.register(fastifyCookie);
    app.register(async (instance) => {
      await registerPortalRoutes(instance, {
        pool: options.pool!,
        sessionSecret: options.sessionSecret!,
        cityClient: options.cityClient as ByteCityClient | undefined,
        llmProvider: options.llmProvider ?? null,
      });
    });
  }

  if (options.staticDir && fs.existsSync(options.staticDir)) {
    const resolvedStatic = path.resolve(options.staticDir);
    app.register(fastifyStatic, {
      root: resolvedStatic,
      prefix: "/",
      wildcard: false,
    });

    app.setNotFoundHandler((request, reply) => {
      if (
        request.url.startsWith("/events") ||
        request.url.startsWith("/health") ||
        request.url.startsWith("/api/")
      ) {
        return reply.status(404).send({
          error: "NOT_FOUND",
          message: `Route ${request.method} ${request.url} not found`,
        });
      }
      const indexHtml = path.join(resolvedStatic, "index.html");
      if (fs.existsSync(indexHtml)) {
        return reply.sendFile("index.html");
      }
      return reply.status(404).send({ error: "NOT_FOUND" });
    });
  }

  return {
    app,
    async flushBackgroundTasks(): Promise<void> {
      while (pendingTasks.size > 0) {
        await Promise.allSettled([...pendingTasks]);
      }
    },
  };
}
