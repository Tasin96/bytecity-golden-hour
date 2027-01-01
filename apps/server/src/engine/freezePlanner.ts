import type { BankId, CityActionRequest } from "@golden-hour/shared";
import { selectMatchingRuleCards, type RuleCard } from "../rules/ruleCards.js";
import type { RunRuleContext } from "../rules/sync.js";
import type { CaseEvidenceRow, FreezeRow } from "./caseStore.js";

/**
 * Extracts local HH*60+MM directly from an ISO string with explicit offset (e.g. +06:00),
 * never shifting timezone to host UTC.
 */
export function parseLocalMinutesOfDay(isoString: string): number | null {
  const m = isoString.match(/T(\d{2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min)) return null;
  return h * 60 + min;
}

export function isWithinNightWindow(
  windowSpec: string | null | undefined,
  cityIso: string
): boolean {
  if (!windowSpec) return false;
  const m = windowSpec.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  const cur = parseLocalMinutesOfDay(cityIso);
  if (!m || cur === null) return false;
  const start = Number(m[1]) * 60 + Number(m[2]);
  const end = Number(m[3]) * 60 + Number(m[4]);
  if (start <= end) {
    return cur >= start && cur < end;
  }
  // Midnight wrap (e.g. 23:30-06:00)
  return cur >= start || cur < end;
}

export interface EvidenceAvailability {
  txIds: string[];
  checkedAccounts: Set<string>;
  statementIds: string[];
  approvalIdsByAccountAndAmount: Map<string, string[]>;
  allApprovalIds: string[];
  policeReportFileIds: string[];
  anyFileIds: string[];
}

export function indexCaseEvidence(rows: CaseEvidenceRow[]): EvidenceAvailability {
  const txIds: string[] = [];
  const checkedAccounts = new Set<string>();
  const statementIds: string[] = [];
  const allApprovalIds: string[] = [];
  const approvalIdsByAccountAndAmount = new Map<string, string[]>();
  const policeReportFileIds: string[] = [];
  const anyFileIds: string[] = [];

  for (const r of rows) {
    if (r.evidenceKind === "TX") txIds.push(r.evidenceId);
    else if (r.evidenceKind === "ACCOUNT") checkedAccounts.add(r.evidenceId.toUpperCase());
    else if (r.evidenceKind === "ST") statementIds.push(r.evidenceId);
    else if (r.evidenceKind === "AP") {
      allApprovalIds.push(r.evidenceId);
      if (r.accountId) {
        const cur = approvalIdsByAccountAndAmount.get(r.accountId.toUpperCase()) ?? [];
        cur.push(r.evidenceId);
        approvalIdsByAccountAndAmount.set(r.accountId.toUpperCase(), cur);
      }
    } else if (r.evidenceKind === "F") {
      anyFileIds.push(r.evidenceId);
      const infoTag = typeof r.fileMeta?.info === "string" ? r.fileMeta.info : "";
      const isExplicitPaymentProof = infoTag === "PAYMENT_PROOF";
      const isPoliceByTag = infoTag === "POLICE_REPORT";
      const isPoliceByText =
        Boolean(r.textContent) &&
        /police|gd\b|general diary|thana|ফৌজদারি|জিডি|থানা/i.test(r.textContent!);
      if (isPoliceByTag || (!isExplicitPaymentProof && isPoliceByText)) {
        policeReportFileIds.push(r.evidenceId);
      }
    }
  }

  return {
    txIds,
    checkedAccounts,
    statementIds,
    approvalIdsByAccountAndAmount,
    allApprovalIds,
    policeReportFileIds,
    anyFileIds,
  };
}

export function collectEvidenceIdsForRequirements(params: {
  requirements: string[];
  targetAccountId: string;
  preferredTxIds: string[];
  evidence: EvidenceAvailability;
  enforceStrictPoliceReport?: boolean;
}): { evidenceIds: string[]; missing: Array<"TX_TRACE" | "ACCOUNT_CHECK" | "STATEMENT" | "APPROVAL" | "POLICE_REPORT" | "FILE"> } {
  const { requirements, targetAccountId, preferredTxIds, evidence } = params;
  const ids = new Set<string>();
  const missing: Array<"TX_TRACE" | "ACCOUNT_CHECK" | "STATEMENT" | "APPROVAL" | "POLICE_REPORT" | "FILE"> = [];

  const reqSet = new Set(requirements.map((r) => r.toUpperCase()));
  // Always ensure trace is included if available on freeze actions
  if (reqSet.has("TX_TRACE")) {
    const chosen = preferredTxIds.length > 0 ? preferredTxIds : evidence.txIds;
    if (chosen.length === 0) missing.push("TX_TRACE");
    else chosen.forEach((id) => ids.add(id));
  }

  if (reqSet.has("ACCOUNT_CHECK")) {
    if (!evidence.checkedAccounts.has(targetAccountId.toUpperCase())) {
      missing.push("ACCOUNT_CHECK");
    } else {
      ids.add(targetAccountId);
    }
  }

  if (reqSet.has("STATEMENT")) {
    const st = evidence.statementIds[0];
    if (!st) missing.push("STATEMENT");
    else evidence.statementIds.forEach((s) => ids.add(s));
  }

  if (reqSet.has("APPROVAL")) {
    const accAp = evidence.approvalIdsByAccountAndAmount.get(targetAccountId.toUpperCase()) ?? evidence.allApprovalIds;
    if (accAp.length === 0) missing.push("APPROVAL");
    else accAp.forEach((ap) => ids.add(ap));
  }

  if (reqSet.has("POLICE_REPORT")) {
    const fId = evidence.policeReportFileIds[0] ?? (params.enforceStrictPoliceReport ? undefined : evidence.anyFileIds[0]);
    if (!fId) missing.push("POLICE_REPORT");
    else ids.add(fId);
  }

  if (reqSet.has("FILE") && !reqSet.has("POLICE_REPORT")) {
    const fId = evidence.anyFileIds[0];
    if (!fId) missing.push("FILE");
    else ids.add(fId);
  }

  return { evidenceIds: Array.from(ids), missing };
}

export type PlannedAccountStep =
  | {
      kind: "ACTION";
      action: CityActionRequest;
      ruleDocId: string;
      basisDocId: string;
      amountPlanned: number;
    }
  | {
      kind: "ASK_CALLER";
      info: "TRANSACTION_ID" | "HOW_IT_HAPPENED" | "POLICE_REPORT" | "PAYMENT_PROOF" | "SOURCE_OF_MONEY";
      reason: string;
    }
  | {
      kind: "WAIT";
      reason: string;
    };

/**
 * Selects the best next action to freeze, escalate, confirm, or gather missing evidence
 * for a single destination account strictly following active CN-01 rule cards.
 */
export function planFreezeActionForAccount(params: {
  ruleContext: RunRuleContext;
  bankId: BankId;
  accountId: string;
  targetAmount: number;
  cityNowIso: string;
  preferredTxIds: string[];
  evidence: EvidenceAvailability;
  existingAccountFreezes: FreezeRow[];
  askedInfos: ReadonlySet<string>;
  rejectedReasonsForAccount?: ReadonlySet<string>;
  forceNightChannel?: boolean;
  avoidNightChannel?: boolean;
  allowRenewTempFreeze?: boolean;
}): PlannedAccountStep {
  const {
    ruleContext,
    bankId,
    accountId,
    cityNowIso,
    preferredTxIds,
    evidence,
    existingAccountFreezes,
    askedInfos,
    rejectedReasonsForAccount = new Set(),
  } = params;
  const targetAmount = Math.floor(params.targetAmount);
  if (targetAmount <= 0) {
    return { kind: "WAIT", reason: "No remaining unfrozen stolen amount to act on." };
  }

  // 1. Check if an active TEMPORARY freeze already exists in this case & needs confirmation
  const tempOrReview = existingAccountFreezes.find(
    (f) =>
      f.status === "UNDER_REVIEW" ||
      ((f.status === "ACTIVE" || f.status === "STARTING") && f.kind === "TEMPORARY")
  );
  if (tempOrReview) {
    const confirmCards = selectMatchingRuleCards({
      cards: ruleContext.cards,
      runOverrides: ruleContext.runOverrides,
      withdrawnDocIds: ruleContext.withdrawnDocIds,
      replacedDocIds: ruleContext.replacedDocIds,
      issuer: bankId,
      action: "confirm_freeze",
      asOfDateIso: cityNowIso,
      amount: tempOrReview.amount,
    });
    const permFallbackCards = selectMatchingRuleCards({
      cards: ruleContext.cards,
      runOverrides: ruleContext.runOverrides,
      withdrawnDocIds: ruleContext.withdrawnDocIds,
      replacedDocIds: ruleContext.replacedDocIds,
      issuer: bankId,
      action: "freeze",
      asOfDateIso: cityNowIso,
      amount: tempOrReview.amount,
    });
    const confirmCard = confirmCards[0] ?? permFallbackCards[0];
    if (confirmCard) {
      const basisDocId = confirmCard.basisDocId ?? confirmCard.docId;
      const ev = collectEvidenceIdsForRequirements({
        requirements: confirmCard.requiredEvidence,
        targetAccountId: accountId,
        preferredTxIds,
        evidence,
      });
      if (ev.missing.length === 0) {
        return {
          kind: "ACTION",
          action: {
            type: "CONFIRM_FREEZE",
            freeze_id: tempOrReview.cityFreezeId,
            basis: basisDocId,
            evidence: ev.evidenceIds,
          },
          ruleDocId: confirmCard.docId,
          basisDocId,
          amountPlanned: tempOrReview.amount,
        };
      }
      if (ev.missing.includes("POLICE_REPORT") && !askedInfos.has("POLICE_REPORT")) {
        return {
          kind: "ASK_CALLER",
          info: "POLICE_REPORT",
          reason: `Temporary freeze ${tempOrReview.cityFreezeId} requires police report before confirmation (${confirmCard.docId}).`,
        };
      }
      if (ev.missing.includes("STATEMENT") && !askedInfos.has("HOW_IT_HAPPENED")) {
        return {
          kind: "ASK_CALLER",
          info: "HOW_IT_HAPPENED",
          reason: `Confirmation under ${confirmCard.docId} requires caller statement (ST-).`,
        };
      }
      if (ev.missing.includes("FILE") && !askedInfos.has("PAYMENT_PROOF")) {
        return {
          kind: "ASK_CALLER",
          info: "PAYMENT_PROOF",
          reason: `Confirmation under ${confirmCard.docId} requires a proof file (F-).`,
        };
      }
      if (ev.missing.includes("APPROVAL")) {
        return {
          kind: "ACTION",
          action: {
            type: "ESCALATE",
            account_id: accountId,
            amount: tempOrReview.amount,
            evidence: [...new Set([...preferredTxIds, ...evidence.txIds, accountId])],
          },
          ruleDocId: confirmCard.docId,
          basisDocId,
          amountPlanned: tempOrReview.amount,
        };
      }
      if (params.allowRenewTempFreeze && tempOrReview.kind === "TEMPORARY" && tempOrReview.status === "ACTIVE") {
        const tempCards = selectMatchingRuleCards({
          cards: ruleContext.cards,
          runOverrides: ruleContext.runOverrides,
          withdrawnDocIds: ruleContext.withdrawnDocIds,
          replacedDocIds: ruleContext.replacedDocIds,
          issuer: bankId,
          action: "temp_freeze",
          asOfDateIso: cityNowIso,
          amount: tempOrReview.amount,
        });
        const renewCard = tempCards[0];
        if (renewCard) {
          const renewBasis = renewCard.basisDocId ?? renewCard.docId;
          const renewEv = collectEvidenceIdsForRequirements({
            requirements: renewCard.requiredEvidence,
            targetAccountId: accountId,
            preferredTxIds,
            evidence,
          });
          if (renewEv.missing.length === 0) {
            return {
              kind: "ACTION",
              action: {
                type: "REQUEST_FREEZE",
                account_id: accountId,
                amount: tempOrReview.amount,
                basis: renewBasis,
                evidence: renewEv.evidenceIds,
              },
              ruleDocId: renewCard.docId,
              basisDocId: renewBasis,
              amountPlanned: tempOrReview.amount,
            };
          }
        }
      }
      return { kind: "WAIT", reason: `Waiting for missing confirmation evidence: ${ev.missing.join(", ")}` };
    }
  }

  const alreadyActiveFreezeAmount = existingAccountFreezes
    .filter((f) => f.status === "ACTIVE" || f.status === "STARTING")
    .reduce((sum, f) => sum + f.amount, 0);
  const cumulativeAccountExposure = alreadyActiveFreezeAmount + targetAmount;

  // Select rule cards using cumulative account exposure so additional inflows respect tiered approval/police-report thresholds
  const freezeCards = selectMatchingRuleCards({
    cards: ruleContext.cards,
    runOverrides: ruleContext.runOverrides,
    withdrawnDocIds: ruleContext.withdrawnDocIds,
    replacedDocIds: ruleContext.replacedDocIds,
    issuer: bankId,
    action: "freeze",
    asOfDateIso: cityNowIso,
    amount: cumulativeAccountExposure,
  });
  const tempCards = selectMatchingRuleCards({
    cards: ruleContext.cards,
    runOverrides: ruleContext.runOverrides,
    withdrawnDocIds: ruleContext.withdrawnDocIds,
    replacedDocIds: ruleContext.replacedDocIds,
    issuer: bankId,
    action: "temp_freeze",
    asOfDateIso: cityNowIso,
    amount: cumulativeAccountExposure,
  });
  const approvalCards = selectMatchingRuleCards({
    cards: ruleContext.cards,
    runOverrides: ruleContext.runOverrides,
    withdrawnDocIds: ruleContext.withdrawnDocIds,
    replacedDocIds: ruleContext.replacedDocIds,
    issuer: bankId,
    action: "approval_required",
    asOfDateIso: cityNowIso,
    amount: cumulativeAccountExposure,
  });

  const primaryFreeze = freezeCards[0];
  const primaryTemp = tempCards[0];
  const approvalCard = approvalCards[0];

  // Stop retrying if bank already returned DUPLICATE_REQUEST on this account
  if (rejectedReasonsForAccount.has("DUPLICATE_REQUEST")) {
    return { kind: "WAIT", reason: "Bank refused second freeze request on this account (DUPLICATE_REQUEST)." };
  }

  if (primaryFreeze) {
    const needsEscalation =
      (approvalCard !== undefined &&
        (approvalCard.minAmount === null || cumulativeAccountExposure >= approvalCard.minAmount)) ||
      (primaryFreeze.approvalThresholdAmount !== null &&
        cumulativeAccountExposure > primaryFreeze.approvalThresholdAmount &&
        !primaryFreeze.allowSplitRequests);

    const basisDocId = primaryFreeze.basisDocId ?? primaryFreeze.docId;
    const reqList = [...primaryFreeze.requiredEvidence];
    if (needsEscalation && !reqList.includes("APPROVAL")) {
      reqList.push("APPROVAL");
    }

    const ev = collectEvidenceIdsForRequirements({
      requirements: reqList,
      targetAccountId: accountId,
      preferredTxIds,
      evidence,
    });

    if (ev.missing.length === 0 && !rejectedReasonsForAccount.has("POLICE_REPORT_REQUIRED")) {
      const cap =
        !needsEscalation && primaryFreeze.maxFreezeAmount !== null
          ? Math.min(targetAmount, primaryFreeze.maxFreezeAmount)
          : targetAmount;

      const useNight = computeUseNightChannel({
        card: primaryFreeze,
        allFreezeCards: freezeCards,
        cityNowIso,
        forceNight: params.forceNightChannel,
        avoidNight: params.avoidNightChannel,
      });

      const req: CityActionRequest = {
        type: "REQUEST_FREEZE",
        account_id: accountId,
        amount: Math.floor(cap),
        basis: basisDocId,
        evidence: ev.evidenceIds,
        ...(useNight ? { channel: "NIGHT" as const } : {}),
      };
      return {
        kind: "ACTION",
        action: req,
        ruleDocId: primaryFreeze.docId,
        basisDocId,
        amountPlanned: Math.floor(cap),
      };
    }

    // If ONLY APPROVAL (AP-) is missing, escalate right away
    if (
      ev.missing.length === 1 &&
      ev.missing[0] === "APPROVAL" &&
      !rejectedReasonsForAccount.has("ESCALATION_REFUSED")
    ) {
      return {
        kind: "ACTION",
        action: {
          type: "ESCALATE",
          account_id: accountId,
          amount: Math.floor(cumulativeAccountExposure),
          evidence: [...new Set([...ev.evidenceIds, ...preferredTxIds, ...evidence.txIds, accountId])],
        },
        ruleDocId: approvalCard?.docId ?? primaryFreeze.docId,
        basisDocId,
        amountPlanned: Math.floor(cumulativeAccountExposure),
      };
    }

    // If ONLY permanent freeze needs a POLICE_REPORT / STATEMENT that isn't here yet,
    // check whether we can place a fast TEMPORARY freeze right away (e.g. NEON NB-C14)
    if (primaryTemp && (ev.missing.includes("POLICE_REPORT") || rejectedReasonsForAccount.has("POLICE_REPORT_REQUIRED"))) {
      const tempBasis = primaryTemp.basisDocId ?? primaryTemp.docId;
      const tempEv = collectEvidenceIdsForRequirements({
        requirements: primaryTemp.requiredEvidence,
        targetAccountId: accountId,
        preferredTxIds,
        evidence,
      });
      if (tempEv.missing.length === 0) {
        const tempCap =
          primaryTemp.maxFreezeAmount !== null
            ? Math.min(targetAmount, primaryTemp.maxFreezeAmount)
            : targetAmount;
        return {
          kind: "ACTION",
          action: {
            type: "REQUEST_FREEZE",
            account_id: accountId,
            amount: Math.floor(tempCap),
            basis: tempBasis,
            evidence: tempEv.evidenceIds,
          },
          ruleDocId: primaryTemp.docId,
          basisDocId: tempBasis,
          amountPlanned: Math.floor(tempCap),
        };
      }
      if (tempEv.missing.includes("STATEMENT") && !askedInfos.has("HOW_IT_HAPPENED")) {
        return {
          kind: "ASK_CALLER",
          info: "HOW_IT_HAPPENED",
          reason: `Temporary freeze rule ${primaryTemp.docId} needs caller statement (ST-) before freezing.`,
        };
      }
    }

    // Otherwise ask caller for the highest-priority missing item
    if (ev.missing.includes("STATEMENT") && !askedInfos.has("HOW_IT_HAPPENED")) {
      return {
        kind: "ASK_CALLER",
        info: "HOW_IT_HAPPENED",
        reason: `Bank rule ${primaryFreeze.docId} requires a caller statement (ST-).`,
      };
    }
    if (
      (ev.missing.includes("POLICE_REPORT") || rejectedReasonsForAccount.has("POLICE_REPORT_REQUIRED")) &&
      !askedInfos.has("POLICE_REPORT")
    ) {
      return {
        kind: "ASK_CALLER",
        info: "POLICE_REPORT",
        reason: `Bank rule ${primaryFreeze.docId} requires a police report file (F-) for ${targetAmount} Tk.`,
      };
    }
    if (ev.missing.includes("FILE") && !askedInfos.has("PAYMENT_PROOF")) {
      return {
        kind: "ASK_CALLER",
        info: "PAYMENT_PROOF",
        reason: `Bank rule ${primaryFreeze.docId} requires a payment proof file (F-).`,
      };
    }
    if (ev.missing.includes("TX_TRACE") && !askedInfos.has("TRANSACTION_ID")) {
      return {
        kind: "ASK_CALLER",
        info: "TRANSACTION_ID",
        reason: `Bank rule ${primaryFreeze.docId} requires a transaction trace (TX-).`,
      };
    }
  }

  // Fallback to temporary freeze rule when no permanent rule matched directly
  if (primaryTemp) {
    const tempBasis = primaryTemp.basisDocId ?? primaryTemp.docId;
    const tempEv = collectEvidenceIdsForRequirements({
      requirements: primaryTemp.requiredEvidence,
      targetAccountId: accountId,
      preferredTxIds,
      evidence,
    });
    if (tempEv.missing.length === 0) {
      const cap =
        primaryTemp.maxFreezeAmount !== null
          ? Math.min(targetAmount, primaryTemp.maxFreezeAmount)
          : targetAmount;
      return {
        kind: "ACTION",
        action: {
          type: "REQUEST_FREEZE",
          account_id: accountId,
          amount: Math.floor(cap),
          basis: tempBasis,
          evidence: tempEv.evidenceIds,
        },
        ruleDocId: primaryTemp.docId,
        basisDocId: tempBasis,
        amountPlanned: Math.floor(cap),
      };
    }
    if (tempEv.missing.includes("STATEMENT") && !askedInfos.has("HOW_IT_HAPPENED")) {
      return {
        kind: "ASK_CALLER",
        info: "HOW_IT_HAPPENED",
        reason: `Temporary freeze rule ${primaryTemp.docId} requires a caller statement (ST-).`,
      };
    }
  }

  return { kind: "WAIT", reason: `Unable to satisfy freeze rule evidence for ${bankId} / ${accountId}.` };
}

function computeUseNightChannel(params: {
  card: RuleCard;
  allFreezeCards: RuleCard[];
  cityNowIso: string;
  forceNight?: boolean;
  avoidNight?: boolean;
}): boolean {
  if (params.avoidNight) return false;
  if (params.forceNight) return true;
  if (params.card.requiresNightChannel) {
    if (!params.card.nightWindowLocal) return true;
    return isWithinNightWindow(params.card.nightWindowLocal, params.cityNowIso);
  }
  const nightCompanion = params.allFreezeCards.find(
    (c) => c.requiresNightChannel && isWithinNightWindow(c.nightWindowLocal, params.cityNowIso)
  );
  return Boolean(nightCompanion);
}
