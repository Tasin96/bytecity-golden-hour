import { describe, expect, it } from "vitest";
import { evaluateAccountVerdict } from "../decide/verdict.js";
import { buildAccountSignals, wasSimChangedWithin72Hours } from "./signals.js";

describe("behavioral signals & SIM swap check", () => {
  it("flags SIM swap within 72 hours per CN-02 and ignores older SIM changes", () => {
    expect(wasSimChangedWithin72Hours("2027-01-01T12:00:00+06:00", "2027-01-01T23:00:00+06:00")).toBe(
      true
    );
    expect(wasSimChangedWithin72Hours("2026-12-20T12:00:00+06:00", "2027-01-01T23:00:00+06:00")).toBe(
      false
    );
  });

  it("recognizes honest long-standing merchant and LIMITED dealt_before signals", () => {
    const { signals, unknowns } = buildAccountSignals({
      account: {
        account_id: "OH-991",
        bank: "OHB",
        view: "LIMITED",
        type: "MERCHANT",
        opened: "2020-02-01",
        monthly: [
          { month: "2026-08", in: 120000, out: 110000, count: 40 },
          { month: "2026-09", in: 115000, out: 108000, count: 38 },
          { month: "2026-10", in: 130000, out: 121000, count: 44 },
          { month: "2026-11", in: 125000, out: 118000, count: 41 },
        ],
        own_freezes: [],
      },
      transfers: [
        {
          ref: "TX-500",
          at: "2027-01-01T23:05:00+06:00",
          dir: "IN",
          amount: 15000,
          other_bank: "BCB",
          dealt_before: true,
        },
      ],
      ledgerEntry: {
        accountId: "OH-991",
        bankId: "OHB",
        stolenIn: 15000,
        stolenOut: 0,
        stillPresent: 15000,
        availableBalance: null,
        alreadyFrozen: 0,
        recommendedFreezeAmount: 15000,
        firstReceivedAtMs: Date.parse("2027-01-01T23:05:00+06:00"),
        lastMovedAtMs: Date.parse("2027-01-01T23:05:00+06:00"),
        hopsFromVictim: 1,
        incomingTxIds: ["TX-500"],
        outgoingTxIds: [],
      },
      seedTransfer: {
        ref: "TX-500",
        at: "2027-01-01T23:05:00+06:00",
        amount: 15000,
        memo: "",
        from_account: "BC-101",
        from_bank: "BCB",
        to_account: "OH-991",
        to_bank: "OHB",
      },
      claim: {
        language: "en",
        intent: "theft_report",
        transaction_ids: ["TX-500"],
        account_ids: ["OH-991"],
        amount: 15000,
        time_description: null,
        how_it_happened: null,
        claimed_role: "victim",
        dispute_type: "unauthorized_theft",
        missing_fields: [],
        confidence: 0.9,
        summary: "Test",
      },
      cityNowIso: "2027-01-01T23:10:00+06:00",
    });

    expect(unknowns).toContain("UNCONNECTED_BANK_LIMITED_VIEW");
    expect(signals.longNormalHistory).toBe(true);
    expect(signals.merchantPattern).toBe(true);
    expect(signals.similarPastPayments).toBe(true);
    expect(signals.plausibleTrade).toBe(true);
  });

  it("scores an older PERSONAL wallet with a sudden multi-stranger CASH-out night as Strong fraud", () => {
    const { signals } = buildAccountSignals({
      account: {
        account_id: "DW-6652",
        bank: "DOEL",
        view: "FULL",
        type: "PERSONAL",
        opened: "2024-11-03",
        monthly: [
          { month: "2027-01", in: 28500, out: 16095, count: 6 },
          { month: "2026-12", in: 7015, out: 6718, count: 6 },
          { month: "2026-11", in: 6766, out: 6436, count: 8 },
          { month: "2026-10", in: 8343, out: 7830, count: 10 },
          { month: "2026-09", in: 7351, out: 7027, count: 8 },
        ],
        customer_id: "C-247",
        owner: "Shohag Mia",
        phone: "01XXX-247038",
        sim_changed: null,
        balance: 15350,
        freezes: [],
      },
      transfers: [
        { ref: "TX-3", at: "2027-01-01T22:58:00+06:00", dir: "IN", amount: 12000, other_bank: "DOEL", other: "DW-2418", memo: "" },
        { ref: "TX-C2", at: "2027-01-01T22:38:00+06:00", dir: "OUT", amount: 6650, other_bank: "CASH", other: "CASH", memo: "" },
        { ref: "TX-2", at: "2027-01-01T22:21:00+06:00", dir: "IN", amount: 7000, other_bank: "BCB", other: "BC-6420", memo: "" },
        { ref: "TX-C1", at: "2027-01-01T22:03:00+06:00", dir: "OUT", amount: 9000, other_bank: "CASH", other: "CASH", memo: "" },
        { ref: "TX-1", at: "2027-01-01T21:47:00+06:00", dir: "IN", amount: 9500, other_bank: "DOEL", other: "DW-3907", memo: "" },
        { ref: "TX-OLD", at: "2026-12-08T17:20:00+06:00", dir: "IN", amount: 6000, other_bank: "CASH", other: "CASH", memo: "" },
      ],
      ledgerEntry: {
        accountId: "DW-6652",
        bankId: "DOEL",
        stolenIn: 12000,
        stolenOut: 0,
        stillPresent: 12000,
        availableBalance: 15350,
        alreadyFrozen: 0,
        recommendedFreezeAmount: 12000,
        firstReceivedAtMs: Date.parse("2027-01-01T22:58:00+06:00"),
        lastMovedAtMs: Date.parse("2027-01-01T22:58:00+06:00"),
        hopsFromVictim: 1,
        incomingTxIds: ["TX-3"],
        outgoingTxIds: [],
      },
      seedTransfer: {
        ref: "TX-3",
        at: "2027-01-01T22:58:00+06:00",
        amount: 12000,
        memo: "",
        from_account: "DW-2418",
        from_bank: "DOEL",
        to_account: "DW-6652",
        to_bank: "DOEL",
      },
      claim: {
        language: "banglish",
        intent: "theft_report",
        transaction_ids: ["TX-3"],
        account_ids: [],
        amount: 12000,
        time_description: null,
        how_it_happened: "lottery scam",
        claimed_role: "victim",
        dispute_type: "scam_or_tricked",
        missing_fields: [],
        confidence: 0.9,
        summary: "Scam",
      },
      cityNowIso: "2027-01-01T23:03:48+06:00",
    });

    const verdict = evaluateAccountVerdict(signals);
    expect(signals.merchantPattern).toBe(false);
    expect(signals.cashOutDetected).toBe(true);
    expect(verdict.tier).toBe("Strong");
    expect(verdict.score).toBeGreaterThanOrEqual(55);
  });

  it("protects an active retail BUSINESS shop from wrongful freeze when receiving a petty spill from a mule", () => {
    const { signals } = buildAccountSignals({
      account: {
        account_id: "NB-9509",
        bank: "NEON",
        view: "FULL",
        type: "BUSINESS",
        opened: "2026-12-03",
        monthly: [
          { month: "2027-01", in: 3314, out: 0, count: 7 },
          { month: "2026-12", in: 53458, out: 44030, count: 80 },
        ],
        customer_id: "C-429",
        owner: "Green Valley Grocery",
        phone: "01XXX-339148",
        sim_changed: null,
        balance: 536388,
        freezes: [],
      },
      transfers: [
        { ref: "TX-4932292", at: "2027-01-01T23:11:00+06:00", dir: "IN", amount: 385, other_bank: "NEON", other: "NB-4471", memo: "" },
        { ref: "TX-7795194", at: "2027-01-01T23:17:00+06:00", dir: "IN", amount: 490, other_bank: "DOEL", other: "DW-3590", memo: "thanks" },
        { ref: "TX-9078115", at: "2026-12-20T11:39:00+06:00", dir: "IN", amount: 313, other_bank: "NEON", other: "NB-4471", memo: "bazar" },
      ],
      ledgerEntry: {
        accountId: "NB-9509",
        bankId: "NEON",
        stolenIn: 385,
        stolenOut: 0,
        stillPresent: 385,
        availableBalance: 536388,
        alreadyFrozen: 0,
        recommendedFreezeAmount: 385,
        firstReceivedAtMs: Date.parse("2027-01-01T23:11:00+06:00"),
        lastMovedAtMs: Date.parse("2027-01-01T23:11:00+06:00"),
        hopsFromVictim: 2,
        incomingTxIds: ["TX-4932292"],
        outgoingTxIds: [],
      },
      seedTransfer: {
        ref: "TX-2635601",
        at: "2027-01-01T23:04:00+06:00",
        amount: 50000,
        memo: "",
        from_account: "BC-2207",
        from_bank: "BCB",
        to_account: "NB-4471",
        to_bank: "NEON",
      },
      claim: {
        language: "banglish",
        intent: "theft_report",
        transaction_ids: ["TX-2635601"],
        account_ids: [],
        amount: 85000,
        time_description: null,
        how_it_happened: null,
        claimed_role: "victim",
        dispute_type: "unauthorized_theft",
        missing_fields: [],
        confidence: 0.9,
        summary: "Test",
      },
      cityNowIso: "2027-01-01T23:25:00+06:00",
    });

    const verdict = evaluateAccountVerdict(signals);
    expect(signals.isNewOrDormant).toBe(false);
    expect(signals.similarPastPayments).toBe(true);
    expect(signals.distinctVictimSenders).toBe(1);
    expect(verdict.tier).toBe("Contradicted");
  });
});
