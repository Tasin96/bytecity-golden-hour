import { describe, expect, it } from "vitest";
import { findLinkedCasesByRecipient, findMatchingCase } from "./matcher.js";

describe("case matcher & linked cases", () => {
  it("matches by shared transaction, victim, or recipient account", () => {
    const existing = [
      {
        caseUid: "C-1",
        victimCustomerId: "CUST-1",
        victimAccountId: "BC-100",
        transactionIds: ["TX-900"],
        recipientAccountIds: ["DW-500", "NB-700"],
      },
    ];

    expect(
      findMatchingCase(existing, {
        customerId: "CUST-OTHER",
        transactionIds: ["TX-900"],
        accountIds: [],
        claimedRole: "victim",
      })?.caseUid
    ).toBe("C-1");

    expect(
      findMatchingCase(existing, {
        customerId: "CUST-FROZEN",
        transactionIds: [],
        accountIds: ["NB-700"],
        claimedRole: "frozen_account_holder",
      })?.matchReason
    ).toBe("shared_recipient_account:NB-700");
  });

  it("links separate victim cases that share a criminal recipient account", () => {
    const links = findLinkedCasesByRecipient([
      { caseUid: "C-1", recipientAccountIds: ["DW-10", "NB-999"] },
      { caseUid: "C-2", recipientAccountIds: ["OH-20", "NB-999"] },
      { caseUid: "C-3", recipientAccountIds: ["SK-30"] },
    ]);

    expect(links).toEqual([
      { caseA: "C-1", caseB: "C-2", sharedAccounts: ["NB-999"] },
    ]);
  });
});
