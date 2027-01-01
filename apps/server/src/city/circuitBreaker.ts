export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

export interface CircuitBreakerConfig {
  failureThreshold: number;
  cooldownMs: number;
}

export class BankCircuitBreaker {
  private readonly states = new Map<
    string,
    { state: CircuitState; failures: number; openedAtMs: number; lastError: string | null }
  >();

  constructor(
    private readonly config: CircuitBreakerConfig = {
      failureThreshold: 3,
      cooldownMs: 15_000,
    },
    private readonly nowMs: () => number = () => Date.now()
  ) {}

  getStatus(bankId: string): {
    state: CircuitState;
    failures: number;
    lastError: string | null;
  } {
    const entry = this.states.get(bankId);
    if (!entry) {
      return { state: "CLOSED", failures: 0, lastError: null };
    }
    if (entry.state === "OPEN" && this.nowMs() - entry.openedAtMs >= this.config.cooldownMs) {
      entry.state = "HALF_OPEN";
    }
    return { state: entry.state, failures: entry.failures, lastError: entry.lastError };
  }

  canAttempt(bankId: string): boolean {
    const status = this.getStatus(bankId);
    return status.state === "CLOSED" || status.state === "HALF_OPEN";
  }

  recordSuccess(bankId: string): void {
    this.states.set(bankId, {
      state: "CLOSED",
      failures: 0,
      openedAtMs: 0,
      lastError: null,
    });
  }

  recordFailure(bankId: string, errorMessage: string): void {
    const prev = this.states.get(bankId) ?? {
      state: "CLOSED" as CircuitState,
      failures: 0,
      openedAtMs: 0,
      lastError: null,
    };
    const failures = prev.failures + 1;
    const shouldOpen =
      prev.state === "HALF_OPEN" || failures >= this.config.failureThreshold;

    this.states.set(bankId, {
      state: shouldOpen ? "OPEN" : "CLOSED",
      failures,
      openedAtMs: shouldOpen ? this.nowMs() : prev.openedAtMs,
      lastError: errorMessage,
    });
  }

  snapshotAll(): Record<string, { state: CircuitState; failures: number; lastError: string | null }> {
    const out: Record<string, { state: CircuitState; failures: number; lastError: string | null }> = {};
    for (const bankId of this.states.keys()) {
      out[bankId] = this.getStatus(bankId);
    }
    return out;
  }
}

export async function withExponentialBackoff<T>(
  fn: (attempt: number) => Promise<T>,
  options: {
    maxAttempts: number;
    baseDelayMs: number;
    shouldRetry: (err: unknown) => boolean;
  }
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= options.maxAttempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (attempt >= options.maxAttempts || !options.shouldRetry(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 100);
      const delay = options.baseDelayMs * Math.pow(2, attempt - 1) + jitter;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}
