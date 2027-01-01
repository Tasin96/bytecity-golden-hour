import { describe, expect, it } from "vitest";
import { BankCircuitBreaker } from "./circuitBreaker.js";

describe("per-bank circuit breaker", () => {
  it("opens one bank after consecutive failures without affecting other banks and recovers after cooldown", () => {
    let now = 1000;
    const breaker = new BankCircuitBreaker(
      { failureThreshold: 3, cooldownMs: 5000 },
      () => now
    );

    expect(breaker.canAttempt("NEON")).toBe(true);
    breaker.recordFailure("NEON", "503");
    breaker.recordFailure("NEON", "503");
    expect(breaker.canAttempt("NEON")).toBe(true);
    breaker.recordFailure("NEON", "timeout");

    // NEON is now OPEN, BCB remains CLOSED
    expect(breaker.canAttempt("NEON")).toBe(false);
    expect(breaker.getStatus("NEON").state).toBe("OPEN");
    expect(breaker.canAttempt("BCB")).toBe(true);

    // After cooldown -> HALF_OPEN -> success -> CLOSED
    now += 5000;
    expect(breaker.canAttempt("NEON")).toBe(true);
    expect(breaker.getStatus("NEON").state).toBe("HALF_OPEN");
    breaker.recordSuccess("NEON");
    expect(breaker.getStatus("NEON").state).toBe("CLOSED");
  });
});
