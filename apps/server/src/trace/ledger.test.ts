import { describe, expect, it } from "vitest";
import { traceStolenFunds, type AccountBalanceSnapshot, type TraceTransferEdge } from "./ledger.js";

describe("FIFO stolen money tracer", () => {
  it("traces multi-hop splits, ignores future transfers, stops cycles, and caps freeze by balance minus alreadyFrozen", () => {
    const seed: TraceTransferEdge = {
      txId: "TX-1",
      fromAccount: "BC-VICTIM",
      toAccount: "DW-MULE1",
      amount: 85000,
      timestampMs: 1000,
    };

    const transfers: TraceTransferEdge[] = [
      seed,
      // Before stolen money arrived -> ignored
      { txId: "TX-OLD", fromAccount: "DW-MULE1", toAccount: "NB-OTHER", amount: 5000, timestampMs: 900 },
      // Forwarded 50k to NB-MULE2 and 20k to OH-CASHOUT
      { txId: "TX-2", fromAccount: "DW-MULE1", toAccount: "NB-MULE2", amount: 50000, timestampMs: 1200 },
      { txId: "TX-3", fromAccount: "DW-MULE1", toAccount: "OH-CASHOUT", amount: 20000, timestampMs: 1400 },
      // Cycle back to DW-MULE1 -> must stop cleanly
      { txId: "TX-CYCLE", fromAccount: "NB-MULE2", toAccount: "DW-MULE1", amount: 10000, timestampMs: 1500 },
      // Future transfer after asOfMs -> must not be used
      { txId: "TX-FUTURE", fromAccount: "NB-MULE2", toAccount: "SK-LATER", amount: 40000, timestampMs: 5000 },
    ];

    const balances = new Map<string, AccountBalanceSnapshot>([
      ["DW-MULE1", { accountId: "DW-MULE1", availableBalance: 15000, alreadyFrozen: 5000 }],
      ["NB-MULE2", { accountId: "NB-MULE2", availableBalance: 45000, alreadyFrozen: 0 }],
      ["OH-CASHOUT", { accountId: "OH-CASHOUT", availableBalance: 25000, alreadyFrozen: 0 }],
    ]);

    const res = traceStolenFunds({
      seedTransfer: seed,
      allKnownTransfers: transfers,
      balances,
      asOfMs: 2000,
    });

    const mule1 = res.accounts.get("DW-MULE1")!;
    expect(mule1.stolenIn).toBe(85000);
    expect(mule1.stolenOut).toBe(70000);
    expect(mule1.stillPresent).toBe(15000);
    expect(mule1.recommendedFreezeAmount).toBe(10000); // min(15000, 15000) - 5000

    const mule2 = res.accounts.get("NB-MULE2")!;
    expect(mule2.stillPresent).toBe(50000);
    expect(mule2.recommendedFreezeAmount).toBe(45000); // capped by availableBalance

    const cashout = res.accounts.get("OH-CASHOUT")!;
    expect(cashout.stillPresent).toBe(20000);
    expect(cashout.recommendedFreezeAmount).toBe(20000);

    expect(res.accounts.has("SK-LATER")).toBe(false);
    expect(res.stoppedForCyclesOrDepth).toBeGreaterThanOrEqual(1);
  });

  it("traces multiple sibling seed transfers converging into one destination and diverging into CASH/present", () => {
    const seed1: TraceTransferEdge = {
      txId: "TX-1A",
      fromAccount: "DW-VICTIM",
      toAccount: "NB-CASHOUT",
      amount: 20000,
      timestampMs: 1000,
    };
    const seed2: TraceTransferEdge = {
      txId: "TX-1B",
      fromAccount: "DW-VICTIM",
      toAccount: "NB-CONVERGE1",
      amount: 22000,
      timestampMs: 1060,
    };
    const seed3: TraceTransferEdge = {
      txId: "TX-1C",
      fromAccount: "DW-VICTIM",
      toAccount: "NB-CONVERGE2",
      amount: 18000,
      timestampMs: 1120,
    };

    const transfers: TraceTransferEdge[] = [
      seed1,
      seed2,
      seed3,
      { txId: "TX-CASH", fromAccount: "NB-CASHOUT", toAccount: "CASH", amount: 20000, timestampMs: 1300 },
      { txId: "TX-HOP-A", fromAccount: "NB-CONVERGE1", toAccount: "OH-HUB", amount: 22000, timestampMs: 1400 },
      { txId: "TX-HOP-B", fromAccount: "NB-CONVERGE2", toAccount: "OH-HUB", amount: 18000, timestampMs: 1500 },
    ];

    const balances = new Map<string, AccountBalanceSnapshot>([
      ["NB-CASHOUT", { accountId: "NB-CASHOUT", availableBalance: 500, alreadyFrozen: 0 }],
      ["NB-CONVERGE1", { accountId: "NB-CONVERGE1", availableBalance: 0, alreadyFrozen: 0 }],
      ["NB-CONVERGE2", { accountId: "NB-CONVERGE2", availableBalance: 0, alreadyFrozen: 0 }],
      ["OH-HUB", { accountId: "OH-HUB", availableBalance: 60000, alreadyFrozen: 0 }],
    ]);

    const res = traceStolenFunds({
      seedTransfer: seed1,
      seedTransfers: [seed1, seed2, seed3],
      allKnownTransfers: transfers,
      balances,
      asOfMs: 2000,
    });

    expect(res.totalStolenAmount).toBe(60000);
    expect(res.accounts.get("NB-CASHOUT")!.stillPresent).toBe(0);
    const hub = res.accounts.get("OH-HUB")!;
    expect(hub.stolenIn).toBe(40000);
    expect(hub.stillPresent).toBe(40000);
    expect(hub.recommendedFreezeAmount).toBe(40000);
    expect(hub.incomingTxIds).toEqual(["TX-HOP-A", "TX-HOP-B"]);
  });
});
