import { logger } from "../records/logger.js";

export interface ModelPricing {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
  cacheReadUsdPer1M?: number;
}

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content:
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      >;
}

export interface LlmCallOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  purpose: string;
}

export interface LlmCallResult {
  text: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  latencyMs: number;
}

export interface LlmProvider {
  readonly fastModel: string;
  readonly strongModel: string;
  complete(messages: LlmMessage[], options: LlmCallOptions): Promise<LlmCallResult>;
  refreshPricing(): Promise<void>;
}

const DEFAULT_PRICING: Record<string, ModelPricing> = {
  "claude-haiku-5.5": { inputUsdPer1M: 0.1, outputUsdPer1M: 0.5, cacheReadUsdPer1M: 0.01 },
  "claude-sonnet-5.6": { inputUsdPer1M: 2.0, outputUsdPer1M: 10.0, cacheReadUsdPer1M: 0.1 },
  "claude-sonnet-5.5": { inputUsdPer1M: 2.0, outputUsdPer1M: 10.0, cacheReadUsdPer1M: 0.1 },
  "qwen3.7-flash": { inputUsdPer1M: 0.03, outputUsdPer1M: 0.13, cacheReadUsdPer1M: 0.006 },
  "gemini-3.8-flash": { inputUsdPer1M: 1.5, outputUsdPer1M: 7.5, cacheReadUsdPer1M: 0.15 },
};

class AsyncSemaphore {
  private active = 0;
  private queue: Array<() => void> = [];

  constructor(private readonly maxConcurrency: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrency) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

export interface OpenAiCompatibleConfig {
  baseUrl: string;
  apiKey: string;
  fastModel: string;
  strongModel: string;
  timeoutMs: number;
  maxConcurrency: number;
}

export class OpenAiCompatibleLlmProvider implements LlmProvider {
  readonly fastModel: string;
  readonly strongModel: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly semaphore: AsyncSemaphore;
  private readonly pricingMap = new Map<string, ModelPricing>(Object.entries(DEFAULT_PRICING));

  constructor(config: OpenAiCompatibleConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.fastModel = config.fastModel;
    this.strongModel = config.strongModel;
    this.timeoutMs = config.timeoutMs;
    this.semaphore = new AsyncSemaphore(Math.max(1, config.maxConcurrency));
  }

  async refreshPricing(): Promise<void> {
    if (!this.apiKey) return;
    try {
      const res = await fetch(`${this.baseUrl}/models`, {
        headers: { Authorization: `Bearer ${this.apiKey}` },
        signal: AbortSignal.timeout(Math.min(this.timeoutMs, 8000)),
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        data?: Array<{
          id?: string;
          pricing?: {
            input_usd_per_1m?: number;
            output_usd_per_1m?: number;
            cache_read_usd_per_1m?: number;
          };
        }>;
      };
      for (const item of json.data ?? []) {
        if (
          item.id &&
          typeof item.pricing?.input_usd_per_1m === "number" &&
          typeof item.pricing?.output_usd_per_1m === "number"
        ) {
          this.pricingMap.set(item.id, {
            inputUsdPer1M: item.pricing.input_usd_per_1m,
            outputUsdPer1M: item.pricing.output_usd_per_1m,
            cacheReadUsdPer1M: item.pricing.cache_read_usd_per_1m,
          });
        }
      }
      logger.info("llm", "Loaded model pricing catalog", { count: this.pricingMap.size });
    } catch (err) {
      logger.warn("llm", "Failed to refresh model pricing catalog; using defaults", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  computeCostUsd(model: string, promptTokens: number, completionTokens: number): number {
    const pricing = this.pricingMap.get(model) ?? DEFAULT_PRICING[this.fastModel] ?? {
      inputUsdPer1M: 0.5,
      outputUsdPer1M: 1.5,
    };
    const inputCost = (promptTokens / 1_000_000) * pricing.inputUsdPer1M;
    const outputCost = (completionTokens / 1_000_000) * pricing.outputUsdPer1M;
    return Number((inputCost + outputCost).toFixed(8));
  }

  async complete(messages: LlmMessage[], options: LlmCallOptions): Promise<LlmCallResult> {
    if (!this.apiKey) {
      throw new Error("LLM_API_KEY is not configured");
    }

    const primaryModel = options.model ?? this.fastModel;
    try {
      return await this.invokeOnce(primaryModel, messages, options);
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      if (/HTTP (429|502|503|504)|timeout|abort/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 700));
        try {
          return await this.invokeOnce(primaryModel, messages, options);
        } catch (retryErr) {
          if (this.strongModel && this.strongModel !== primaryModel) {
            logger.warn("llm", "Primary LLM retry failed; escalating to fallback model", {
              purpose: options.purpose,
              primaryModel,
              fallbackModel: this.strongModel,
              error: retryErr instanceof Error ? retryErr.message : String(retryErr),
            });
            return await this.invokeOnce(this.strongModel, messages, options);
          }
          throw retryErr;
        }
      }
      if (this.strongModel && this.strongModel !== primaryModel) {
        logger.warn("llm", "Primary LLM call failed; retrying with fallback model", {
          purpose: options.purpose,
          primaryModel,
          fallbackModel: this.strongModel,
          error: msg,
        });
        return await this.invokeOnce(this.strongModel, messages, options);
      }
      throw firstErr;
    }
  }

  private async invokeOnce(
    model: string,
    messages: LlmMessage[],
    options: LlmCallOptions
  ): Promise<LlmCallResult> {
    return this.semaphore.run(async () => {
      const started = Date.now();
      const timeoutMs = options.timeoutMs ?? this.timeoutMs;
      const res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: options.temperature ?? 0,
          max_tokens: options.maxTokens ?? 1200,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const bodyText = await res.text();
      if (!res.ok) {
        throw new Error(`LLM HTTP ${res.status}: ${bodyText.slice(0, 300)}`);
      }

      const payload = JSON.parse(bodyText) as {
        model?: string;
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };

      const text = payload.choices?.[0]?.message?.content?.trim() ?? "";
      if (!text) {
        throw new Error("LLM returned empty response");
      }

      const resolvedModel = payload.model ?? model;
      const promptTokens = payload.usage?.prompt_tokens ?? 0;
      const completionTokens = payload.usage?.completion_tokens ?? 0;
      const totalTokens = payload.usage?.total_tokens ?? promptTokens + completionTokens;
      const costUsd = this.computeCostUsd(resolvedModel, promptTokens, completionTokens);
      const latencyMs = Date.now() - started;

      return {
        text,
        model: resolvedModel,
        promptTokens,
        completionTokens,
        totalTokens,
        costUsd,
        latencyMs,
      };
    });
  }
}

export function createLlmProviderFromEnv(env: NodeJS.ProcessEnv = process.env): LlmProvider {
  return new OpenAiCompatibleLlmProvider({
    baseUrl: env.LLM_BASE_URL ?? "https://tokenharbor.ai/v1",
    apiKey: env.LLM_API_KEY ?? "",
    fastModel: env.LLM_FAST_MODEL ?? "claude-haiku-5.5",
    strongModel: env.LLM_STRONG_MODEL ?? "claude-sonnet-5.6",
    timeoutMs: Number(env.LLM_TIMEOUT_MS ?? 20000),
    maxConcurrency: Number(env.LLM_MAX_CONCURRENCY ?? 4),
  });
}
