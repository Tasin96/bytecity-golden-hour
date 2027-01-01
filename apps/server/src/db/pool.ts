import pg from "pg";

const { Pool } = pg;

export type DbPool = pg.Pool;

export function shouldEnableDbSsl(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (env.DATABASE_SSL === "false") return false;
  if (env.DATABASE_SSL === "true") return true;

  const lower = databaseUrl.toLowerCase();
  if (lower.includes("sslmode=disable")) return false;
  if (lower.includes("sslmode=require") || lower.includes("ssl=true")) return true;

  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith(".render.com") || host.startsWith("dpg-")) return true;
  } catch {
    // Fallback below if malformed URI
  }

  return false;
}

export function createDbPool(databaseUrl: string): DbPool {
  const useSsl = shouldEnableDbSsl(databaseUrl);
  return new Pool({
    connectionString: databaseUrl,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
}
