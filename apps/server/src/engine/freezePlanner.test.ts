import { describe, expect, it } from "vitest";
import type { RuleCard } from "../rules/ruleCards.js";
import type { RunRuleContext } from "../rules/sync.js";
import {
  indexCaseEvidence,
  isWithinNightWindow,
  planFreezeActionForAccount,
} from "./freezePlanner.js";

function makeCtx(cards: RuleCard[]): RunRuleContext {
  return {
    cards,
    runOverrides: [],
    withdrawnDocIds: new Set(),
    replacedDocIds: new Set(),
    docs: [],
    notices: [],
  };
}

describe("freezePlanner across real bank rules", () => {
  it("handles OHB night channel circular citing OH-M05 between 23:30 and 06:00 only", () => {
    expect(isWithinNightWindow("23:30-06:00", "2027-01-01T23:40:00+06:00")).toBe(true);
    expect(isWithinNightWindow("23:30-06:00", "2027-01-01T22:45:00+06:00")).toBe(false);

    const ohbCards: RuleCard[] = [
      {
        docId: "OH-C07",
        issuer: "OHB",
        docType: "circular",
        title: "Night requests",
        effectiveFrom: "2026-10-01",
        effectiveTo: null,
        supersededByDocId: null,
        isFraudRule: true,
        actionAllowed: "freeze",
        basisDocId: "OH-M05",
        requiresNightChannel: true,
        nightWindowLocal: "23:30-06:00",
        allowSplitRequests: false,
        conditions: [],
        requiredEvidence: ["TX_TRACE", "ACCOUNT_CHECK"],
        minAmount: null,
        approvalThresholdAmount: null,
        tempFreezeMinutes: null,
        maxFreezeAmount: null,
        sourceQuote: "",
      },
    ];

    const ev = indexCaseEvidence([
      { evidenceId: "TX-1", evidenceKind: "TX", sourceMessageId: null, accountId: null, textContent: null, fileMeta: null },
      { evidenceId: "OH-10", evidenceKind: "ACCOUNT", sourceMessageId: null, accountId: "OH-10", textContent: null, fileMeta: null },
    ]);

    const lateNight = planFreezeActionForAccount({
      ruleContext: makeCtx(ohbCards),
      bankId: "OHB",
      accountId: "OH-10",
      targetAmount: 20000,
      cityNowIso: "2027-01-01T23:45:00+06:00",
      preferredTxIds: ["TX-1"],
      evidence: ev,
      existingAccountFreezes: [],
      askedInfos: new Set(),
    });
    expect(lateNight.kind).toBe("ACTION");
    if (lateNight.kind === "ACTION") {
      expect(lateNight.action).toMatchObject({
        type: "REQUEST_FREEZE",
        basis: "OH-M05",
        channel: "NIGHT",
      });
    }

    const beforeCutoff = planFreezeActionForAccount({
      ruleContext: makeCtx(ohbCards),
      bankId: "OHB",
      accountId: "OH-10",
      targetAmount: 20000,
      cityNowIso: "2027-01-01T23:10:00+06:00",
      preferredTxIds: ["TX-1"],
      evidence: ev,
      existingAccountFreezes: [],
      askedInfos: new Set(),
    });
    expect(beforeCutoff.kind).toBe("ACTION");
    if (beforeCutoff.kind === "ACTION") {
      expect(beforeCutoff.action).not.toHaveProperty("channel");
    }
  });

  it("asks caller for STATEMENT (not MSG) before SKY freeze and escalates BCB > 100000", () => {
    const cards: RuleCard[] = [
      {
        docId: "SK-M01",
        issuer: "SKY",
        docType: "manual",
        title: "Sky Guide",
        effectiveFrom: "2026-06-01",
        effectiveTo: null,
        supersededByDocId: null,
        isFraudRule: true,
        actionAllowed: "freeze",
        basisDocId: "SK-M01",
        requiresNightChannel: false,
        nightWindowLocal: null,
        allowSplitRequests: false,
        conditions: [],
        requiredEvidence: ["TX_TRACE", "STATEMENT"],
        minAmount: null,
        approvalThresholdAmount: null,
        tempFreezeMinutes: null,
        maxFreezeAmount: null,
        sourceQuote: "",
      },
      {
        docId: "BC-M04",
        issuer: "BCB",
        docType: "manual",
        title: "BCB Manual",
        effectiveFrom: "2026-03-01",
        effectiveTo: null,
        supersededByDocId: null,
        isFraudRule: true,
        actionAllowed: "freeze",
        basisDocId: "BC-M04",
        requiresNightChannel: false,
        nightWindowLocal: null,
        allowSplitRequests: false,
        conditions: [],
        requiredEvidence: ["TX_TRACE"],
        minAmount: 0,
        approvalThresholdAmount: 100000,
        tempFreezeMinutes: null,
        maxFreezeAmount: 100000,
        sourceQuote: "",
      },
    ];

    const ev = indexCaseEvidence([
      { evidenceId: "TX-9", evidenceKind: "TX", sourceMessageId: null, accountId: null, textContent: null, fileMeta: null },
      { evidenceId: "BC-99", evidenceKind: "ACCOUNT", sourceMessageId: null, accountId: "BC-99", textContent: null, fileMeta: null },
    ]);

    const skyPlan = planFreezeActionForAccount({
      ruleContext: makeCtx(cards),
      bankId: "SKY",
      accountId: "SK-55",
      targetAmount: 30000,
      cityNowIso: "2027-01-01T23:10:00+06:00",
      preferredTxIds: ["TX-9"],
      evidence: ev,
      existingAccountFreezes: [],
      askedInfos: new Set(),
    });
    expect(skyPlan).toMatchObject({ kind: "ASK_CALLER", info: "HOW_IT_HAPPENED" });

    const bcbPlan = planFreezeActionForAccount({
      ruleContext: makeCtx(cards),
      bankId: "BCB",
      accountId: "BC-99",
      targetAmount: 150000,
      cityNowIso: "2027-01-01T23:10:00+06:00",
      preferredTxIds: ["TX-9"],
      evidence: ev,
      existingAccountFreezes: [],
      askedInfos: new Set(),
    });
    expect(bcbPlan.kind).toBe("ACTION");
    if (bcbPlan.kind === "ACTION") {
      expect(bcbPlan.action.type).toBe("ESCALATE");
    }

    const incrementalBcb = planFreezeActionForAccount({
      ruleContext: makeCtx(cards),
      bankId: "BCB",
      accountId: "BC-99",
      targetAmount: 40000,
      cityNowIso: "2027-01-01T23:10:00+06:00",
      preferredTxIds: ["TX-9"],
      evidence: ev,
      existingAccountFreezes: [
        {
          freezeUid: "f-1",
          caseUid: "c-1",
          cityFreezeId: "FZ-1",
          accountId: "BC-99",
          bankId: "BCB",
          amount: 80000,
          kind: "PERMANENT",
          basisDocId: "BC-M04",
          status: "ACTIVE",
          confirmBy: null,
          updatedAt: new Date().toISOString(),
        },
      ],
      askedInfos: new Set(),
    });
    expect(incrementalBcb.kind).toBe("ACTION");
    if (incrementalBcb.kind === "ACTION") {
      expect(incrementalBcb.action.type).toBe("ESCALATE");
    }
  });
});
