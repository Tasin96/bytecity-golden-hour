import type {
  AccountSignals,
  AccountTransfer,
  CityAccount,
  CityTransfer,
  ExtractedClaim,
} from "@golden-hour/shared";
import type { AccountLedgerEntry } from "../trace/ledger.js";

const HOURS_72_MS = 72 * 60 * 60 * 1000;
const DAYS_90_MS = 90 * 24 * 60 * 60 * 1000;
const DAYS_180_MS = 180 * 24 * 60 * 60 * 1000;

export function wasSimChangedWithin72Hours(
  simChangedIso: string | null | undefined,
  cityNowIso: string
): boolean {
  if (!simChangedIso) return false;
  const simMs = Date.parse(simChangedIso);
  const nowMs = Date.parse(cityNowIso);
  if (!Number.isFinite(simMs) || !Number.isFinite(nowMs)) return false;
  const diff = nowMs - simMs;
  return diff >= 0 && diff <= HOURS_72_MS;
}

/**
 * Builds objective AccountSignals and explicit `unknowns` from bank records,
 * transfer graphs, claim matching, and cross-case links (CN-03, BC-C08, DW-M02 compliant).
 */
export function buildAccountSignals(params: {
  account: CityAccount | null;
  transfers: AccountTransfer[];
  olderTransfers?: AccountTransfer[];
  ledgerEntry: AccountLedgerEntry;
  seedTransfer: CityTransfer;
  totalCaseStolenAmount?: number;
  claim: ExtractedClaim;
  linkedCaseCount?: number;
  cityNowIso: string;
}): { signals: AccountSignals; unknowns: string[] } {
  const {
    account,
    transfers,
    olderTransfers = [],
    ledgerEntry,
    seedTransfer,
    totalCaseStolenAmount,
    claim,
    linkedCaseCount = 0,
    cityNowIso,
  } = params;
  const unknowns: string[] = [];

  if (!account) {
    unknowns.push("ACCOUNT_RECORD_UNAVAILABLE");
  } else if (account.view === "LIMITED") {
    unknowns.push("UNCONNECTED_BANK_LIMITED_VIEW");
  }

  const nowMs = Date.parse(cityNowIso);
  const openedMs = account ? Date.parse(account.opened) : NaN;
  const ageMs = Number.isFinite(nowMs) && Number.isFinite(openedMs) ? nowMs - openedMs : NaN;
  const curDay = cityNowIso.slice(0, 10);
  const curMonth = cityNowIso.slice(0, 7);

  // Split historical transfers vs tonight transfers cleanly (GET /accounts/{id}/transfers returns up to 7 months)
  const tonightTransfers = transfers.filter((t) => t.at.slice(0, 10) >= curDay);
  const historicalCombined = [
    ...olderTransfers,
    ...transfers.filter((t) => t.at.slice(0, 10) < curDay),
  ];

  // Story consistency check against bank transfer facts (supporting multi-transfer split totals)
  let storyMatchesRecords: boolean | null = null;
  const ignoreTinyNonMonetaryCount =
    claim.amount !== null && claim.amount < 50 && seedTransfer.amount >= 500;
  if (claim.amount !== null && !ignoreTinyNonMonetaryCount && seedTransfer.amount > 0) {
    const compareAmounts = [seedTransfer.amount];
    if (totalCaseStolenAmount && totalCaseStolenAmount > seedTransfer.amount) {
      compareAmounts.push(totalCaseStolenAmount);
    }
    const ratios = compareAmounts.map((a) => claim.amount! / a);
    if (ratios.some((r) => r >= 0.75 && r <= 1.25)) {
      storyMatchesRecords = true;
    } else if (ratios.every((r) => r < 0.25 || r > 4)) {
      storyMatchesRecords = false;
    }
  } else if (
    claim.transaction_ids.some((id) => id.toUpperCase() === seedTransfer.ref.toUpperCase())
  ) {
    storyMatchesRecords = true;
  }

  // Forward timing & ratio (post-arrival on victim money + rapid drain pattern earlier tonight)
  const postArrivalOutgoing = transfers.filter(
    (t) => t.dir === "OUT" && Date.parse(t.at) >= ledgerEntry.firstReceivedAtMs
  );
  let fastForwardMinutes: number | null = null;
  if (postArrivalOutgoing.length > 0) {
    const earliestOutMs = Math.min(...postArrivalOutgoing.map((t) => Date.parse(t.at)));
    if (Number.isFinite(earliestOutMs)) {
      fastForwardMinutes = Math.max(
        0,
        Math.round(((earliestOutMs - ledgerEntry.firstReceivedAtMs) / 60_000) * 10) / 10
      );
    }
  }

  // Detect fast turnaround between any tonight IN and subsequent tonight OUT/CASH
  const tonightIns = tonightTransfers
    .filter((t) => t.dir === "IN")
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const tonightOuts = tonightTransfers
    .filter((t) => t.dir === "OUT")
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  let earlierTonightFastMins: number | null = null;
  let tonightDrainedOut = 0;
  let tonightInTotal = 0;
  for (const ti of tonightIns) {
    tonightInTotal += ti.amount;
    const tiMs = Date.parse(ti.at);
    const nextOut = tonightOuts.find(
      (to) => Date.parse(to.at) >= tiMs && to.amount >= ti.amount * 0.5
    );
    if (nextOut) {
      const diffMins = Math.max(0, (Date.parse(nextOut.at) - tiMs) / 60_000);
      if (earlierTonightFastMins === null || diffMins < earlierTonightFastMins) {
        earlierTonightFastMins = Math.round(diffMins * 10) / 10;
      }
      tonightDrainedOut += nextOut.amount;
    }
  }

  if (fastForwardMinutes === null && earlierTonightFastMins !== null && earlierTonightFastMins <= 30) {
    fastForwardMinutes = earlierTonightFastMins;
  }

  const forwardRatio =
    ledgerEntry.stolenIn > 0 && ledgerEntry.stolenOut > 0
      ? Math.min(1, Math.max(0, ledgerEntry.stolenOut / ledgerEntry.stolenIn))
      : tonightInTotal > 0 && tonightDrainedOut > 0 && tonightIns.length > 1
        ? Math.min(1, Math.max(0, tonightDrainedOut / Math.max(1, tonightInTotal - ledgerEntry.stillPresent)))
        : null;

  // Prior months baseline vs tonight volume spike (CN-03 & BC-M03)
  const priorMonths = (account?.monthly ?? []).filter((m) => m.month !== curMonth);
  const avgPriorIn =
    priorMonths.length > 0
      ? priorMonths.reduce((sum, m) => sum + m.in, 0) / priorMonths.length
      : 0;
  const currentMonthSummary = (account?.monthly ?? []).find((m) => m.month === curMonth);
  const thisMonthIn = Math.max(currentMonthSummary?.in ?? 0, tonightInTotal);
  const totalPriorCount = priorMonths.reduce((sum, m) => sum + m.count, 0);

  const accountTypeUpper = (account?.type ?? "").toUpperCase();
  const isAgentAccount = accountTypeUpper.includes("AGENT");
  const isMerchantType = /(MERCHANT|BUSINESS|SHOP|STORE|CORPORATE|TRADER)/.test(
    accountTypeUpper
  );

  const activeBusyMerchant =
    isMerchantType && totalPriorCount >= 15 && avgPriorIn >= 10_000;

  const suddenNightSpike =
    avgPriorIn > 0 &&
    (tonightInTotal >= avgPriorIn * 2.5 || thisMonthIn >= avgPriorIn * 3) &&
    !isMerchantType;

  const isNewOrDormant =
    (!activeBusyMerchant && Number.isFinite(ageMs) && ageMs <= DAYS_90_MS) ||
    (priorMonths.length <= 1 && totalPriorCount <= 2) ||
    suddenNightSpike;

  // Cash-out behaviour (post-arrival OR earlier tonight rapid cash-out)
  const isCashTx = (t: AccountTransfer) =>
    t.dir === "OUT" &&
    (t.other === "CASH" ||
      t.other_bank === "CASH" ||
      /cash|atm|agent|withdraw/i.test(t.memo ?? ""));

  const postArrivalCashOut = postArrivalOutgoing.some(isCashTx);
  const tonightFastCashOut =
    !isAgentAccount &&
    tonightIns.some((ti) => {
      const tiMs = Date.parse(ti.at);
      return tonightOuts.some(
        (to) => isCashTx(to) && Date.parse(to.at) >= tiMs && Date.parse(to.at) - tiMs <= 60 * 60_000
      );
    });
  const cashOutDetected = postArrivalCashOut || tonightFastCashOut;

  // Historical relationships & stranger detection (ignoring prior normal deposits and petty retail purchases)
  const priorInSenders = new Set(
    historicalCombined
      .filter((t) => t.dir === "IN" && t.other && t.other !== "CASH")
      .map((t) => t.other!.toUpperCase())
  );
  const pettyRetailThreshold = isMerchantType || priorInSenders.size >= 3 ? 1500 : 1000;
  const strangerSenders = new Set<string>();
  if (!isAgentAccount) {
    for (const t of tonightIns) {
      if (t.dealt_before === true) continue;
      if (t.other === "CASH") continue;
      if (t.other && priorInSenders.has(t.other.toUpperCase())) continue;
      const isPettyRetailPurchase =
        t.amount < pettyRetailThreshold &&
        (isMerchantType || t.amount < Math.max(500, seedTransfer.amount * 0.1));
      if (isPettyRetailPurchase) continue;
      strangerSenders.add((t.other ?? t.ref).toUpperCase());
    }
  }
  const distinctVictimSenders = Math.max(
    1 + linkedCaseCount,
    Math.min(3, strangerSenders.size || 1)
  );

  // Check BC-C08 / compromised old account override before granting longNormalHistory innocence bonus
  const simChangedRecently =
    account?.view === "FULL" && wasSimChangedWithin72Hours(account.sim_changed, cityNowIso);
  const soldOrActiveMuleOverride =
    (simChangedRecently && (suddenNightSpike || ledgerEntry.stolenIn >= 25_000)) ||
    ((suddenNightSpike || (distinctVictimSenders >= 2 && cashOutDetected)) &&
      ((fastForwardMinutes !== null && fastForwardMinutes <= 60) ||
        (forwardRatio !== null && forwardRatio >= 0.7) ||
        cashOutDetected));

  const rawLongNormalHistory =
    Number.isFinite(ageMs) &&
    ageMs >= DAYS_180_MS &&
    priorMonths.length >= 4 &&
    priorMonths.filter((m) => m.count >= 3).length >= 3;
  const longNormalHistory = soldOrActiveMuleOverride ? false : rawLongNormalHistory;

  const incomingTxSet = new Set(ledgerEntry.incomingTxIds.map((id) => id.toUpperCase()));
  const incomingTransfersHere = transfers.filter((t) =>
    incomingTxSet.has(t.ref.toUpperCase())
  );
  const dealtBeforeFlag =
    incomingTransfersHere.some((t) => t.dealt_before === true) ||
    tonightIns.some((t) => t.dealt_before === true && incomingTxSet.has(t.ref.toUpperCase()));
  const priorSendersForThisHop = incomingTransfersHere.some(
    (t) => t.other && priorInSenders.has(t.other.toUpperCase())
  );
  const priorOutFromSendersForThisHop = incomingTransfersHere.some((t) =>
    t.other
      ? historicalCombined.some(
          (h) => h.other && h.other.toUpperCase() === t.other!.toUpperCase()
        )
      : false
  );
  const similarPastPayments =
    dealtBeforeFlag ||
    priorSendersForThisHop ||
    priorOutFromSendersForThisHop ||
    priorInSenders.has(seedTransfer.from_account.toUpperCase());

  // Only award MERCHANT_PATTERN when account is an explicit Merchant/Business/Agent or shows high multi-party trade/supplier flow (NOT an ordinary Personal salary/family wallet)
  const hasTwoWayHistoricalFlow =
    historicalCombined.some((t) => t.dir === "IN") &&
    historicalCombined.some((t) => t.dir === "OUT");
  const priorOutSuppliers = new Map<string, number>();
  for (const t of historicalCombined) {
    if (t.dir === "OUT" && t.other && t.other !== "CASH") {
      priorOutSuppliers.set(t.other, (priorOutSuppliers.get(t.other) ?? 0) + 1);
    }
  }
  const hasRecurringSuppliers = Array.from(priorOutSuppliers.values()).some((cnt) => cnt >= 3);
  const isSalaryOrStudent =
    accountTypeUpper.includes("SALARY") || accountTypeUpper.includes("STUDENT");
  const looksLikeUnlabeledShop =
    !soldOrActiveMuleOverride &&
    !isSalaryOrStudent &&
    !suddenNightSpike &&
    rawLongNormalHistory &&
    priorInSenders.size >= 5 &&
    hasRecurringSuppliers &&
    avgPriorIn >= 15_000 &&
    !cashOutDetected;

  const merchantPattern =
    !soldOrActiveMuleOverride &&
    (isMerchantType ||
      (isAgentAccount && hasTwoWayHistoricalFlow && !suddenNightSpike) ||
      looksLikeUnlabeledShop);

  const commercialDispute = claim.dispute_type === "commercial_goods_dispute";
  const tradeMemoHint = /(invoice|order|bill|goods|shop|store|salary|rent|supplier|payment)/i.test(
    seedTransfer.memo ?? ""
  );
  const plausibleTrade =
    !soldOrActiveMuleOverride &&
    ((merchantPattern && !cashOutDetected) ||
      (similarPastPayments && !cashOutDetected) ||
      (tradeMemoHint && !suddenNightSpike));

  return {
    signals: {
      fastForwardMinutes,
      forwardRatio,
      distinctVictimSenders,
      isNewOrDormant,
      cashOutDetected,
      longNormalHistory,
      similarPastPayments,
      merchantPattern,
      plausibleTrade,
      storyMatchesRecords,
      commercialDispute,
    },
    unknowns,
  };
}
