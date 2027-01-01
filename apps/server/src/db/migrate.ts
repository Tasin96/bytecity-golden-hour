import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BANKS, type BankId } from "@golden-hour/shared";
import { hashPassword } from "../auth/security.js";
import { parseConfig, isPlaceholderSecret, loadEnvFiles } from "../config.js";
import { createDbPool, type DbPool } from "./pool.js";
import { logger } from "../records/logger.js";

export interface SeedUserSpec {
  email: string;
  password: string;
  role: "admin" | "bank_officer";
  bankId: BankId | null;
  displayName: string;
}

export interface MigrationOptions {
  seedUsers?: SeedUserSpec[];
}

const PREAPPROVED_BANKS: ReadonlySet<BankId> = new Set(["BCB", "NEON"]);

function resolveSchemaSqlPath(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "schema.sql"),
    path.resolve(currentDir, "../../src/db/schema.sql"),
    path.resolve(process.cwd(), "src/db/schema.sql"),
    path.resolve(process.cwd(), "apps/server/src/db/schema.sql"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Unable to locate schema.sql; checked: ${candidates.join(", ")}`);
}

export async function runMigrations(
  pool: DbPool,
  options: MigrationOptions = {}
): Promise<void> {
  const schemaPath = resolveSchemaSqlPath();
  const sql = fs.readFileSync(schemaPath, "utf8");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(sql);

    for (const bank of Object.values(BANKS)) {
      const initialStatus = PREAPPROVED_BANKS.has(bank.id) ? "approved" : "pending";
      await client.query(
        `INSERT INTO portal_banks (bank_id, name, status)
         VALUES ($1, $2, $3)
         ON CONFLICT (bank_id) DO NOTHING`,
        [bank.id, bank.name, initialStatus]
      );
    }

    for (const user of options.seedUsers ?? []) {
      if (!user.email || isPlaceholderSecret(user.password)) {
        continue;
      }
      const passwordHash = await hashPassword(user.password);
      await client.query(
        `INSERT INTO portal_users (user_id, email, password_hash, role, bank_id, display_name)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (email) DO NOTHING`,
        [
          crypto.randomUUID(),
          user.email.toLowerCase(),
          passwordHash,
          user.role,
          user.bankId,
          user.displayName,
        ]
      );
    }

    await client.query("COMMIT");
    logger.info("db", "Migrations applied cleanly", {
      schemaPath,
      seededBanks: Object.keys(BANKS).length,
    });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export function buildSeedUsersFromEnv(config: ReturnType<typeof parseConfig>): SeedUserSpec[] {
  return [
    {
      email: config.SEED_ADMIN_EMAIL,
      password: config.SEED_ADMIN_PASSWORD,
      role: "admin",
      bankId: null,
      displayName: "Golden Hour Admin",
    },
    {
      email: config.SEED_BCB_EMAIL,
      password: config.SEED_BCB_PASSWORD,
      role: "bank_officer",
      bankId: "BCB",
      displayName: `${BANKS.BCB.name} Officer`,
    },
    {
      email: config.SEED_NEON_EMAIL,
      password: config.SEED_NEON_PASSWORD,
      role: "bank_officer",
      bankId: "NEON",
      displayName: `${BANKS.NEON.name} Officer`,
    },
  ];
}

async function main(): Promise<void> {
  loadEnvFiles();
  const config = parseConfig();
  if (isPlaceholderSecret(config.DATABASE_URL) || config.DATABASE_URL.includes(":CHANGE_ME@")) {
    throw new Error("DATABASE_URL still uses placeholder credentials; update .env before migrating.");
  }
  const pool = createDbPool(config.DATABASE_URL);
  try {
    await runMigrations(pool, { seedUsers: buildSeedUsersFromEnv(config) });
  } finally {
    await pool.end();
  }
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isEntrypoint) {
  main().catch((err) => {
    logger.error("db", "Migration failed", { err });
    process.exitCode = 1;
  });
}
