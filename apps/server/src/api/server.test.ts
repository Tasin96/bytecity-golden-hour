import { describe, expect, it, vi } from "vitest";
import { InMemoryInboxStore } from "../events/inbox.js";
import { buildServer } from "./server.js";

const TEST_CITY_KEY = "test-city-key-123";
const TEST_CITY_URL = "http://localhost:12027/v1";

function createTestApp(connectSpy = vi.fn(async (_runId: string, bank: "BCB" | "DOEL" | "NEON" | "OHB" | "SKY") => ({
  bank,
  connected: true,
}))) {
  const inboxStore = new InMemoryInboxStore();
  const handle = buildServer({
    cityKey: TEST_CITY_KEY,
    cityUrl: TEST_CITY_URL,
    inboxStore,
    cityClient: { connectBank: connectSpy },
    connectRetryDelayMs: 5,
  });
  return { ...handle, inboxStore, connectSpy };
}

describe("POST /events & /health", () => {
  it("returns 200 on GET /health", async () => {
    const { app } = createTestApp();
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, service: "golden-hour", db: "memory" });
  });

  it("rejects missing or invalid Bearer CITY_KEY with 401", async () => {
    const { app } = createTestApp();
    const noAuth = await app.inject({
      method: "POST",
      url: "/events",
      payload: { run_id: "R-0", n: 0, at: "2027-01-01T00:00:00Z", kind: "CONNECTION_CHECK" },
    });
    expect(noAuth.statusCode).toBe(401);

    const badAuth = await app.inject({
      method: "POST",
      url: "/events",
      headers: { authorization: "Bearer wrong-key" },
      payload: { run_id: "R-0", n: 0, at: "2027-01-01T00:00:00Z", kind: "CONNECTION_CHECK" },
    });
    expect(badAuth.statusCode).toBe(401);
  });

  it("accepts CONNECTION_CHECK (R-0, n=0) without creating a run", async () => {
    const { app, inboxStore } = createTestApp();
    const res = await app.inject({
      method: "POST",
      url: "/events",
      headers: { authorization: `Bearer ${TEST_CITY_KEY}` },
      payload: {
        run_id: "R-0",
        n: 0,
        at: "2027-01-01T04:00:00Z",
        kind: "CONNECTION_CHECK",
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, kind: "CONNECTION_CHECK", connection_check: true });
    expect(await inboxStore.listRuns()).toHaveLength(0);
  });

  it("rejects invalid event bodies with 400", async () => {
    const { app } = createTestApp();
    const res = await app.inject({
      method: "POST",
      url: "/events",
      headers: { authorization: `Bearer ${TEST_CITY_KEY}` },
      payload: { run_id: "R-1", n: 1, kind: "UNKNOWN_EVENT" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: "INVALID_EVENT" });
  });

  it("deduplicates repeated BANK_JOINED events by (run_uid, n) and connects bank once", async () => {
    const { app, flushBackgroundTasks, inboxStore, connectSpy } = createTestApp();
    const event = {
      run_id: "R-1",
      n: 1,
      at: "2026-09-14T21:00:00Z",
      kind: "BANK_JOINED",
      bank: "BCB",
      name: "Byte City Bank",
      token: "tok-bcb-1",
    };

    const first = await app.inject({
      method: "POST",
      url: "/events",
      headers: { authorization: `Bearer ${TEST_CITY_KEY}` },
      payload: event,
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().deduplicated).toBe(false);

    const dup = await app.inject({
      method: "POST",
      url: "/events",
      headers: { authorization: `Bearer ${TEST_CITY_KEY}` },
      payload: event,
    });
    expect(dup.statusCode).toBe(200);
    expect(dup.json().deduplicated).toBe(true);
    expect(dup.json().run_uid).toBe(first.json().run_uid);

    await flushBackgroundTasks();
    expect(connectSpy).toHaveBeenCalledTimes(1);
    expect(connectSpy).toHaveBeenCalledWith("R-1", "BCB", "tok-bcb-1");
    expect(await inboxStore.listRunEventNumbers(first.json().run_uid)).toEqual([1]);
  });

  it("allocates a fresh run_uid when R-1 restarts after RUN_ENDED or mid-run crash", async () => {
    const { app, flushBackgroundTasks, inboxStore, connectSpy } = createTestApp();
    const headers = { authorization: `Bearer ${TEST_CITY_KEY}` };

    const r1Join = await app.inject({
      method: "POST",
      url: "/events",
      headers,
      payload: {
        run_id: "R-1",
        n: 1,
        at: "2026-09-14T21:00:00Z",
        kind: "BANK_JOINED",
        bank: "BCB",
        name: "Byte City Bank",
        token: "tok-run1",
      },
    });
    const runUid1 = r1Join.json().run_uid as string;

    await app.inject({
      method: "POST",
      url: "/events",
      headers,
      payload: {
        run_id: "R-1",
        n: 2,
        at: "2026-09-14T21:00:01Z",
        kind: "RUN_STARTED",
        starts_at: "2026-09-14T21:00:00Z",
        ends_at: "2026-09-14T21:30:00Z",
        seconds_per_minute: 9,
      },
    });

    await app.inject({
      method: "POST",
      url: "/events",
      headers,
      payload: {
        run_id: "R-1",
        n: 3,
        at: "2026-09-14T21:30:00Z",
        kind: "RUN_ENDED",
      },
    });

    // Runner restarts from scratch and reuses R-1 starting at n=1
    const r1Restart = await app.inject({
      method: "POST",
      url: "/events",
      headers,
      payload: {
        run_id: "R-1",
        n: 1,
        at: "2026-09-14T21:00:00Z",
        kind: "BANK_JOINED",
        bank: "BCB",
        name: "Byte City Bank",
        token: "tok-run1",
      },
    });
    const runUid2 = r1Restart.json().run_uid as string;

    await flushBackgroundTasks();
    expect(runUid2).not.toBe(runUid1);
    expect(connectSpy).toHaveBeenCalledTimes(2);
    expect(await inboxStore.listRuns()).toHaveLength(2);
  });

  it("records MESSAGE events and enqueues background jobs", async () => {
    const { app, inboxStore } = createTestApp();
    const onEnqueued = vi.fn();
    const custom = buildServer({
      cityKey: TEST_CITY_KEY,
      cityUrl: TEST_CITY_URL,
      inboxStore,
      onEventEnqueued: onEnqueued,
    });

    const res = await custom.app.inject({
      method: "POST",
      url: "/events",
      headers: { authorization: `Bearer ${TEST_CITY_KEY}` },
      payload: {
        run_id: "R-2",
        n: 1,
        at: "2026-09-14T21:05:00Z",
        kind: "MESSAGE",
        id: "MSG-1001",
        bank: "BCB",
        customer: { id: "C-1", name: "Rahim", accounts: ["BC-101"] },
        text: "আমার একাউন্ট থেকে ৫০০০ টাকা চুরি হয়েছে",
        transfer_ref: null,
        attachments: [],
      },
    });

    expect(res.statusCode).toBe(200);
    expect(onEnqueued).toHaveBeenCalledTimes(1);
    const job = await inboxStore.claimNextJob();
    expect(job).not.toBeNull();
    expect(job?.jobType).toBe("EVENT_MESSAGE");
  });
});
