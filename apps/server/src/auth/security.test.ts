import { describe, expect, it } from "vitest";
import {
  hashPassword,
  signSessionToken,
  verifyBearerCityKey,
  verifyPassword,
  verifySessionToken,
} from "./security.js";

describe("auth & security helpers", () => {
  it("hashes and verifies passwords with bcrypt", async () => {
    const hash = await hashPassword("hackathon-secret-2027");
    expect(hash).not.toBe("hackathon-secret-2027");
    expect(await verifyPassword("hackathon-secret-2027", hash)).toBe(true);
    expect(await verifyPassword("wrong-pass", hash)).toBe(false);
  });

  it("signs, verifies, and rejects tampered or expired session tokens", () => {
    const secret = "test-session-secret-0123456789abcdef";
    const token = signSessionToken(
      {
        userId: "u-1",
        email: "officer@bcb.local",
        role: "bank_officer",
        bankId: "BCB",
        exp: Date.now() + 60_000,
      },
      secret
    );

    const verified = verifySessionToken(token, secret);
    expect(verified?.bankId).toBe("BCB");
    expect(verifySessionToken(token + "x", secret)).toBeNull();
    expect(verifySessionToken(token, "wrong-secret")).toBeNull();

    const expired = signSessionToken(
      {
        userId: "u-1",
        email: "officer@bcb.local",
        role: "bank_officer",
        bankId: "BCB",
        exp: Date.now() - 1000,
      },
      secret
    );
    expect(verifySessionToken(expired, secret)).toBeNull();
  });

  it("validates Authorization Bearer <CITY_KEY> strictly", () => {
    expect(verifyBearerCityKey("Bearer abc123", "abc123")).toBe(true);
    expect(verifyBearerCityKey("Bearer wrong", "abc123")).toBe(false);
    expect(verifyBearerCityKey("Basic abc123", "abc123")).toBe(false);
    expect(verifyBearerCityKey(undefined, "abc123")).toBe(false);
  });
});
