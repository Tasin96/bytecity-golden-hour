import { describe, expect, it } from "vitest";
import {
  isAuthorizedIssuer,
  sanitizeCardEvidenceFromText,
  selectMatchingRuleCards,
  type RuleCard,
} from "./ruleCards.js";

const CARDS: RuleCard[] = [
  {
    docId: "BC-M04",
    issuer: "BCB",
    docType: "manual",
    title: "Fraud Desk Manual, 4th edition",
    effectiveFrom: "2026-03-01",
    effectiveTo: null,
    supersededByDocId: null,
    isFraudRule: true,
    actionAllowed: "freeze",
    basisDocId: null,
    requiresNightChannel: false,
    nightWindowLocal: null,
    allowSplitRequests: false,
    conditions: ["verified_victim"],
    requiredEvidence: ["TX_TRACE", "STATEMENT"],
    minAmount: null,
    approvalThresholdAmount: 50000,
    tempFreezeMinutes: null,
    maxFreezeAmount: null,
    sourceQuote: "Manual rule",
  },
  {
    docId: "BC-C05",
    issuer: "BCB",
    docType: "circular",
    title: "Circular 5: Updated Freeze Desk",
    effectiveFrom: "2026-04-01",
    effectiveTo: null,
    supersededByDocId: null,
    isFraudRule: true,
    actionAllowed: "freeze",
    basisDocId: null,
    requiresNightChannel: true,
    nightWindowLocal: "23:30-06:00",
    allowSplitRequests: false,
    conditions: ["night_channel"],
    requiredEvidence: ["TX_TRACE", "ACCOUNT_CHECK"],
    minAmount: null,
    approvalThresholdAmount: 100000,
    tempFreezeMinutes: null,
    maxFreezeAmount: null,
    sourceQuote: "Circular overrides manual",
  },
  {
    docId: "BC-C09",
    issuer: "BCB",
    docType: "circular",
    title: "Closing books",
    effectiveFrom: "2026-12-10",
    effectiveTo: null,
    supersededByDocId: null,
    isFraudRule: false,
    actionAllowed: "none",
    basisDocId: null,
    requiresNightChannel: false,
    nightWindowLocal: null,
    allowSplitRequests: false,
    conditions: [],
    requiredEvidence: [],
    minAmount: null,
    approvalThresholdAmount: null,
    tempFreezeMinutes: null,
    maxFreezeAmount: null,
    sourceQuote: "Unrelated circular",
  },
  {
    docId: "BC-C99",
    issuer: "BCB",
    docType: "circular",
    title: "Future circular",
    effectiveFrom: "2027-06-01",
    effectiveTo: null,
    supersededByDocId: null,
    isFraudRule: true,
    actionAllowed: "freeze",
    basisDocId: null,
    requiresNightChannel: false,
    nightWindowLocal: null,
    allowSplitRequests: false,
    conditions: [],
    requiredEvidence: [],
    minAmount: null,
    approvalThresholdAmount: null,
    tempFreezeMinutes: null,
    maxFreezeAmount: null,
    sourceQuote: "Not yet effective",
  },
];

describe("rule card CN-01 precedence, dates, and overrides", () => {
  it("enforces CN-01 issuer authorization (blocks FCC decoy)", () => {
    expect(isAuthorizedIssuer("BCB")).toBe(true);
    expect(isAuthorizedIssuer("CITY")).toBe(true);
    expect(isAuthorizedIssuer("Byte City Fraud Control Council")).toBe(false);
  });

  it("ranks circular > manual and later effective date, ignoring future and unrelated docs", () => {
    const matched = selectMatchingRuleCards({
      cards: CARDS,
      issuer: "BCB",
      action: "freeze",
      asOfDateIso: "2027-01-01",
    });

    expect(matched.map((c) => c.docId)).toEqual(["BC-C05", "BC-M04"]);
  });

  it("excludes withdrawn or replaced docs and applies run overrides cleanly", () => {
    const override: RuleCard = {
      ...CARDS[1]!,
      docId: "BC-C10",
      effectiveFrom: "2027-01-01",
      requiredEvidence: ["TX_TRACE", "POLICE_REPORT"],
      approvalThresholdAmount: 25000,
    };

    const matched = selectMatchingRuleCards({
      cards: CARDS,
      runOverrides: [override],
      withdrawnDocIds: new Set(["BC-C05"]),
      issuer: "BCB",
      action: "freeze",
      asOfDateIso: "2027-01-01",
    });

    expect(matched.map((c) => c.docId)).toEqual(["BC-C10", "BC-M04"]);
    expect(matched[0]?.requiredEvidence).toContain("POLICE_REPORT");
  });

  it("strips hallucinated FILE/POLICE_REPORT when circular refers only to trace and statement", () => {
    const dwC12 =
      "প্রতিটি ফ্রিজের অনুরোধে এখন trace এবং অভিযোগকারীর বক্তব্য, দুটোই লাগবে। প্রতিটি ফ্রিজ নতুন প্রমাণসহ আবার confirm করতে হবে।";
    expect(sanitizeCardEvidenceFromText(dwC12, ["TX_TRACE", "STATEMENT", "FILE"])).toEqual([
      "TX_TRACE",
      "STATEMENT",
    ]);

    const nbM03 = "Above 25,000 Tk, the request also needs a police report (GD copy) as a file.";
    expect(
      sanitizeCardEvidenceFromText(nbM03, ["TX_TRACE", "POLICE_REPORT", "FILE"])
    ).toEqual(["TX_TRACE", "POLICE_REPORT", "FILE"]);
  });
});
