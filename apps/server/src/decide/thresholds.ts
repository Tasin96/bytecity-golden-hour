/**
 * Centralized scoring weights and verdict thresholds for account fraud evaluation.
 * Kept in one config file so judges and engineers can inspect and tune risk cutoffs without touching logic.
 */
export const VERDICT_THRESHOLDS = {
  // Final score range: [-100, +100]
  strongMinScore: 55,
  uncertainMinScore: 20,
  contradictedMaxScore: -20,

  // Positive (involvement) signal weights
  weights: {
    fastForwardWithin5Min: 30,
    fastForwardWithin15Min: 20,
    fastForwardWithin30Min: 10,
    highForwardRatio80Pct: 25,
    highForwardRatio50Pct: 12,
    multipleVictimsBonusPerVictim: 25,
    newOrDormantAccount: 20,
    cashOutBehaviour: 25,
    storyMatchesRecords: 15,
    officerPriorFraudPenalty: 12,

    // Negative (innocent / contra) signal weights
    longNormalHistory: -25,
    similarPastPayments: -20,
    merchantPattern: -20,
    plausibleTrade: -20,
    storyContradictsRecords: -60,
    commercialDisputeNotTheft: -100,
    officerPriorWrongFreezePenalty: -20,
  },

  // Tracing limits
  traceMaxHops: 8,
  traceMinSignificantAmount: 1,
} as const;
