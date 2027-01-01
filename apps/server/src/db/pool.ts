import pg from "pg";

const { Pool } = pg;

export type DbPool = pg.Pool;

export function createDbPool(databaseUrl: string): DbPool {
  return new Pool({
    connectionString: databaseUrl,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}
