import { describe, expect, it } from "vitest";
import {
  ForbiddenPortalAccessError,
  maskAccountForOtherBank,
  projectCaseForViewer,
  type RawCaseRecordForProjection,
} from "./isolation.js";

const SAMPLE_CASE: RawCaseRecordForProjection = {
  caseUid: "case-1",
  originBankId: "BCB",
  involvedBanks: ["BCB", "NEON"],
  status: "open",
  outcome: null,
  totalStolenAmount: 85000,
  totalLlmCostUsd: 0.0021,
  urgent: true,
  unsure: false,
  customerMessage: "Rahima lost 85000 Tk to NB-778899",
  files: [{ fileId: "F-1", name: "police_report.pdf", summary: "GD #12" }],
  accounts: [
    {
      accountId: "BC-112233",
      bankId: "BCB",
      stolenIn: 0,
      stolenOut: 85000,
      stillPresent: 0,
      frozenAmount: 0,
      verdict: null,
    },
    {
      accountId: "NB-778899",
      bankId: "NEON",
      stolenIn: 85000,
      stolenOut: 0,
      stillPresent: 85000,
      frozenAmount: 85000,
      verdict: "Strong",
    },
  ],
  transfers: [
    {
      txId: "TX-500",
      fromAccount: "BC-112233",
      fromBankId: "BCB",
      toAccount: "NB-778899",
      toBankId: "NEON",
      amount: 85000,
      cityTime: "23:10",
      note: "urgent transfer",
    },
  ],
  actions: [
    {
      actionId: "act-1",
      bankId: "NEON",
      kind: "freeze",
      accountId: "NB-778899",
      amount: 85000,
      status: "succeeded",
      reason: null,
      docId: "DOC-NEON-1",
      cityTime: "23:12",
    },
  ],
};

describe("bank isolation & cross-bank redaction", () => {
  it("blocks pending and suspended bank officers from viewing any cases", () => {
    expect(() =>
      projectCaseForViewer(SAMPLE_CASE, { role: "bank_officer", bankId: "BCB", bankStatus: "pending" })
    ).toThrow(ForbiddenPortalAccessError);

    expect(() =>
      projectCaseForViewer(SAMPLE_CASE, { role: "bank_officer", bankId: "NEON", bankStatus: "suspended" })
    ).toThrow(ForbiddenPortalAccessError);
  });

  it("blocks uninvolved banks completely", () => {
    expect(() =>
      projectCaseForViewer(SAMPLE_CASE, { role: "bank_officer", bankId: "SKY", bankStatus: "approved" })
    ).toThrow(ForbiddenPortalAccessError);
  });

  it("enforces need-to-know redaction across involved banks", () => {
    const neonView = projectCaseForViewer(SAMPLE_CASE, {
      role: "bank_officer",
      bankId: "NEON",
      bankStatus: "approved",
    });

    // NEON is NOT origin bank: customer message & files are hidden
    expect(neonView.files).toEqual([]);
    expect(neonView.customerMessage).toContain("Redacted");
    // NEON sees its own account & action in full, and BCB's account masked
    expect(neonView.accounts.find((a) => a.bankId === "NEON")?.accountId).toBe("NB-778899");
    expect(neonView.accounts.find((a) => a.bankId === "BCB")?.accountId).toBe(
      maskAccountForOtherBank("BC-112233")
    );
    expect(neonView.actions).toHaveLength(1);

    const bcbView = projectCaseForViewer(SAMPLE_CASE, {
      role: "bank_officer",
      bankId: "BCB",
      bankStatus: "approved",
    });
    // BCB is origin bank: sees message & files, but NEON account masked and NEON internal action hidden
    expect(bcbView.customerMessage).toContain("Rahima");
    expect(bcbView.files).toHaveLength(1);
    expect(bcbView.accounts.find((a) => a.bankId === "NEON")?.accountId).toBe(
      maskAccountForOtherBank("NB-778899")
    );
    expect(bcbView.actions).toHaveLength(0);
  });
});
