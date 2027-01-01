export interface CaseMatchCandidate {
  caseUid: string;
  victimCustomerId: string | null;
  victimAccountId: string | null;
  transactionIds: string[];
  recipientAccountIds: string[];
}

export interface IncomingCaseSignals {
  customerId: string;
  transactionIds: string[];
  accountIds: string[];
  claimedRole: string;
}

/**
 * Finds an existing open/active case matching the incoming event by:
 * 1) Same transaction ID,
 * 2) Same recipient chain account ID (when multiple victims/callers hit the same mule or share a case),
 * 3) Same victim customer ID / victim account ID (excluding unrelated general inquiries).
 */
export function findMatchingCase(
  candidates: CaseMatchCandidate[],
  incoming: IncomingCaseSignals
): { caseUid: string; matchReason: string } | null {
  const incomingTxSet = new Set(incoming.transactionIds.map((t) => t.toUpperCase()));
  const incomingAccSet = new Set(incoming.accountIds.map((a) => a.toUpperCase()));

  // Priority 1: Exact transaction ID match
  for (const c of candidates) {
    for (const tx of c.transactionIds) {
      if (incomingTxSet.has(tx.toUpperCase())) {
        return { caseUid: c.caseUid, matchReason: `shared_transaction:${tx}` };
      }
    }
  }

  // Priority 2: Victim account or customer match
  for (const c of candidates) {
    if (c.victimCustomerId && c.victimCustomerId === incoming.customerId) {
      return { caseUid: c.caseUid, matchReason: `same_victim_customer:${incoming.customerId}` };
    }
    if (c.victimAccountId && incomingAccSet.has(c.victimAccountId.toUpperCase())) {
      return { caseUid: c.caseUid, matchReason: `same_victim_account:${c.victimAccountId}` };
    }
  }

  // Priority 3: Shared recipient account (when caller references a mule/frozen account already in a case)
  for (const c of candidates) {
    for (const rec of c.recipientAccountIds) {
      if (incomingAccSet.has(rec.toUpperCase())) {
        return { caseUid: c.caseUid, matchReason: `shared_recipient_account:${rec}` };
      }
    }
  }

  return null;
}

/**
 * Optional Task #2 (Linked cases): computes links between distinct cases that share
 * at least one criminal/recipient account ID.
 */
export function findLinkedCasesByRecipient(
  cases: Array<{ caseUid: string; recipientAccountIds: string[] }>
): Array<{ caseA: string; caseB: string; sharedAccounts: string[] }> {
  const links: Array<{ caseA: string; caseB: string; sharedAccounts: string[] }> = [];
  for (let i = 0; i < cases.length; i++) {
    const a = cases[i]!;
    const setA = new Set(a.recipientAccountIds.map((x) => x.toUpperCase()));
    for (let j = i + 1; j < cases.length; j++) {
      const b = cases[j]!;
      const shared = b.recipientAccountIds
        .map((x) => x.toUpperCase())
        .filter((x) => setA.has(x));
      if (shared.length > 0) {
        links.push({
          caseA: a.caseUid,
          caseB: b.caseUid,
          sharedAccounts: Array.from(new Set(shared)),
        });
      }
    }
  }
  return links;
}
