import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export function loadEnvFiles(): void {
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../../.env"),
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.env"),
  ];
  for (const envPath of candidates) {
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath });
      return;
    }
  }
}

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().trim().min(1).default("0.0.0.0"),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  DATABASE_URL: z.string().trim().min(1),
  CITY_URL: z.string().trim().min(1).default("http://localhost:12027/v1"),
  CITY_KEY: z.string().trim().min(1).default("CHANGE_ME"),
  LLM_PROVIDER: z.string().trim().default("openai-compatible"),
  LLM_BASE_URL: z.string().trim().default("https://tokenharbor.ai/v1"),
  LLM_API_KEY: z.string().trim().default("CHANGE_ME"),
  LLM_FAST_MODEL: z.string().trim().default("claude-haiku-5.5"),
  LLM_STRONG_MODEL: z.string().trim().default("claude-sonnet-5.6"),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
  LLM_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(4),
  SESSION_SECRET: z.string().trim().min(1).default("CHANGE_ME_AT_LEAST_32_CHARS"),
  SEED_ADMIN_EMAIL: z.string().trim().default("admin@goldenhour.local"),
  SEED_ADMIN_PASSWORD: z.string().trim().default("CHANGE_ME"),
  SEED_BCB_EMAIL: z.string().trim().default("officer@bcb.local"),
  SEED_BCB_PASSWORD: z.string().trim().default("CHANGE_ME"),
  SEED_NEON_EMAIL: z.string().trim().default("officer@neon.local"),
  SEED_NEON_PASSWORD: z.string().trim().default("CHANGE_ME"),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export function parseConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return EnvSchema.parse(env);
}

export function isPlaceholderSecret(value: string): boolean {
  const normalized = value.trim();
  return normalized.length === 0 || normalized.startsWith("CHANGE_ME");
}
