import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildServer } from "./api/server.js";
import { ByteCityClient } from "./city/client.js";
import { isPlaceholderSecret, loadEnvFiles, parseConfig } from "./config.js";
import { buildSeedUsersFromEnv, runMigrations } from "./db/migrate.js";
import { createDbPool } from "./db/pool.js";
import { InvestigationWorker } from "./engine/worker.js";
import { PgInboxStore } from "./events/inbox.js";
import { OpenAiCompatibleLlmProvider } from "./llm/provider.js";
import { logger } from "./records/logger.js";
import { ensureRulesSynced } from "./rules/sync.js";

function resolveWebDistDir(): string | undefined {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "../../web/dist"),
    path.resolve(process.cwd(), "apps/web/dist"),
    path.resolve(process.cwd(), "../web/dist"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "index.html"))) {
      return candidate;
    }
  }
  return undefined;
}

async function main(): Promise<void> {
  loadEnvFiles();
  const config = parseConfig();

  if (isPlaceholderSecret(config.CITY_KEY)) {
    logger.warn("boot", "CITY_KEY is not configured yet (still placeholder); POST /events will reject real runs until set.");
  }
  if (config.NODE_ENV === "production" && isPlaceholderSecret(config.SESSION_SECRET)) {
    logger.error("boot", "SESSION_SECRET still uses placeholder in production; set a cryptographically strong secret.");
  }
  if (isPlaceholderSecret(config.DATABASE_URL) || config.DATABASE_URL.includes(":CHANGE_ME@")) {
    throw new Error(
      "DATABASE_URL in .env still uses placeholder password (CHANGE_ME). Set your PostgreSQL password and retry."
    );
  }

  const pool = createDbPool(config.DATABASE_URL);
  await runMigrations(pool, { seedUsers: buildSeedUsersFromEnv(config) });

  const inboxStore = new PgInboxStore(pool);
  const cityClient = new ByteCityClient({
    cityUrl: config.CITY_URL,
    cityKey: config.CITY_KEY,
  });

  const llmProvider = !isPlaceholderSecret(config.LLM_API_KEY)
    ? new OpenAiCompatibleLlmProvider({
        baseUrl: config.LLM_BASE_URL,
        apiKey: config.LLM_API_KEY,
        fastModel: config.LLM_FAST_MODEL,
        strongModel: config.LLM_STRONG_MODEL,
        timeoutMs: config.LLM_TIMEOUT_MS,
        maxConcurrency: config.LLM_MAX_CONCURRENCY,
      })
    : null;

  if (llmProvider) {
    void llmProvider.refreshPricing();
  } else {
    logger.warn("boot", "LLM_API_KEY missing; falling back to rules-only extraction");
  }

  const worker = new InvestigationWorker({
    pool,
    inboxStore,
    cityClient,
    llmProvider,
    cityUrl: config.CITY_URL,
    concurrency: 4,
  });

  const triggerBackgroundRuleSync = () => {
    if (isPlaceholderSecret(config.CITY_KEY) || !llmProvider) return;
    ensureRulesSynced({ cityClient, pool, llmProvider }).catch((err) => {
      logger.warn("boot", "Background rule document sync failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    });
  };

  const { app } = buildServer({
    cityKey: config.CITY_KEY,
    cityUrl: config.CITY_URL,
    inboxStore,
    cityClient,
    pool,
    sessionSecret: config.SESSION_SECRET,
    llmProvider,
    staticDir: resolveWebDistDir(),
    onEventEnqueued: () => worker.wakeUp(),
    onConnectionOrJoin: triggerBackgroundRuleSync,
  });

  await app.listen({ port: config.PORT, host: config.HOST });
  logger.info("boot", "Golden Hour server listening", {
    host: config.HOST,
    port: config.PORT,
    cityUrl: config.CITY_URL,
  });

  triggerBackgroundRuleSync();

  await worker.recoverOnStartup();
  worker.start();

  const shutdown = async (signal: string) => {
    logger.info("boot", "Shutting down gracefully", { signal });
    await worker.stop();
    await app.close();
    await pool.end();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  logger.error("boot", "Fatal startup failure", { err });
  process.exitCode = 1;
});
