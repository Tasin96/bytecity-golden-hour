import { describe, expect, it } from "vitest";
import { shouldEnableDbSsl } from "./pool.js";

describe("shouldEnableDbSsl", () => {
  it("disables SSL for local and docker internal Postgres URLs", () => {
    expect(shouldEnableDbSsl("postgresql://postgres:pass@localhost:5432/golden_hour")).toBe(false);
    expect(shouldEnableDbSsl("postgresql://postgres:pass@postgres:5432/golden_hour")).toBe(false);
  });

  it("enables SSL for hosted Render Postgres domains, dpg- internal hosts, and explicit sslmode=require", () => {
    expect(shouldEnableDbSsl("postgresql://golden_hour:pass@dpg-abc123-a/golden_hour")).toBe(true);
    expect(
      shouldEnableDbSsl("postgresql://golden_hour:pass@dpg-abc123-a.oregon-postgres.render.com/golden_hour")
    ).toBe(true);
    expect(
      shouldEnableDbSsl("postgresql://postgres:pass@db.example.com:5432/golden_hour?sslmode=require")
    ).toBe(true);
  });

  it("respects DATABASE_SSL override flags", () => {
    expect(
      shouldEnableDbSsl("postgresql://postgres:pass@localhost:5432/golden_hour", { DATABASE_SSL: "true" })
    ).toBe(true);
    expect(
      shouldEnableDbSsl("postgresql://user:pass@dpg-abc.render.com/db", { DATABASE_SSL: "false" })
    ).toBe(false);
  });
});
