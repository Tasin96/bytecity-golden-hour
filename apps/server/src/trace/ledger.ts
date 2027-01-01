import { inferBankFromAccountId, type BankId } from "@golden-hour/shared";
import { VERDICT_THRESHOLDS } from "../decide/thresholds.js";

export interface TraceTransferEdge {
  txId: string;
  fromAccount: string;
  toAccount: string;
  amount: number;
  timestampMs: number;
  cityTime?: string;
  note?: string;
}

export interface AccountBalanceSnapshot {
  accountId: string;
  bankId?: BankId;
  availableBalance: number;
  alreadyFrozen: number;
}

export interface AccountLedgerEntry {
  accountId: string;
  bankId: BankId;
  stolenIn: number;
  stolenOut: number;
  stillPresent: number;
  availableBalance: number | null;
  alreadyFrozen: number;
  recommendedFreezeAmount: number;
  firstReceivedAtMs: number;
  lastMovedAtMs: number;
  hopsFromVictim: number;
  incomingTxIds: string[];
  outgoingTxIds: string[];
}

export interface TraceResult {
  seedTxId: string;
  victimAccount: string;
  totalStolenAmount: number;
  asOfMs: number;
  accounts: Map<string, AccountLedgerEntry>;
  edgesTraversed: TraceTransferEdge[];
  stoppedForCyclesOrDepth: number;
}

/**
 * Traces stolen funds hop-by-hop across accounts using FIFO stolen-money attribution
 * ("stolen money leaves first"). Never reads transfers with timestampMs > asOfMs.
 */
export function traceStolenFunds(params: {
  seedTransfer: TraceTransferEdge;
  seedTransfers?: TraceTransferEdge[];
  allKnownTransfers: TraceTransferEdge[];
  balances: Map<string, AccountBalanceSnapshot>;
  asOfMs: number;
  maxHops?: number;
}): TraceResult {
  const maxHops = params.maxHops ?? VERDICT_THRESHOLDS.traceMaxHops;
  const { seedTransfer, asOfMs, balances } = params;

  const uniqueSeedsMap = new Map<string, TraceTransferEdge>();
  for (const s of [seedTransfer, ...(params.seedTransfers ?? [])]) {
    if (s && s.amount > 0 && s.timestampMs <= asOfMs && !uniqueSeedsMap.has(s.txId)) {
      uniqueSeedsMap.set(s.txId, s);
    }
  }
  const activeSeeds = Array.from(uniqueSeedsMap.values()).sort(
    (a, b) => a.timestampMs - b.timestampMs || a.txId.localeCompare(b.txId)
  );
  if (activeSeeds.length === 0) {
    activeSeeds.push(seedTransfer);
  }

  // Never use future information
  const validTransfers = params.allKnownTransfers
    .filter((t) => t.timestampMs <= asOfMs && t.amount > 0)
    .sort((a, b) => a.timestampMs - b.timestampMs || a.txId.localeCompare(b.txId));

  // Index outgoing transfers by source account
  const outgoingByAccount = new Map<string, TraceTransferEdge[]>();
  for (const tx of validTransfers) {
    const list = outgoingByAccount.get(tx.fromAccount);
    if (list) list.push(tx);
    else outgoingByAccount.set(tx.fromAccount, [tx]);
  }

  const accounts = new Map<string, AccountLedgerEntry>();
  const ensureEntry = (accountId: string, hop: number, ts: number): AccountLedgerEntry => {
    const existing = accounts.get(accountId);
    if (existing) {
      existing.hopsFromVictim = Math.min(existing.hopsFromVictim, hop);
      existing.firstReceivedAtMs = Math.min(existing.firstReceivedAtMs, ts);
      return existing;
    }
    const snap = balances.get(accountId);
    const bankId = snap?.bankId ?? inferBankFromAccountId(accountId) ?? "BCB";
    const entry: AccountLedgerEntry = {
      accountId,
      bankId,
      stolenIn: 0,
      stolenOut: 0,
      stillPresent: 0,
      availableBalance: snap ? snap.availableBalance : null,
      alreadyFrozen: snap ? snap.alreadyFrozen : 0,
      recommendedFreezeAmount: 0,
      firstReceivedAtMs: ts,
      lastMovedAtMs: ts,
      hopsFromVictim: hop,
      incomingTxIds: [],
      outgoingTxIds: [],
    };
    accounts.set(accountId, entry);
    return entry;
  };

  interface FlowChunk {
    accountId: string;
    arrivedAtMs: number;
    hop: number;
    path: Set<string>;
  }

  const edgesTraversed: TraceTransferEdge[] = [];
  const processedTxIds = new Set<string>();
  const consumedOutgoingTx = new Set<string>();
  const queue: FlowChunk[] = [];
  let stoppedForCyclesOrDepth = 0;
  let totalStolenAmount = 0;

  for (const s of activeSeeds) {
    totalStolenAmount = roundMoney(totalStolenAmount + s.amount);
    const victimEntry = ensureEntry(s.fromAccount, 0, s.timestampMs);
    victimEntry.stolenOut = roundMoney(victimEntry.stolenOut + s.amount);
    victimEntry.outgoingTxIds.push(s.txId);
    victimEntry.lastMovedAtMs = Math.max(victimEntry.lastMovedAtMs, s.timestampMs);

    const firstDest = ensureEntry(s.toAccount, 1, s.timestampMs);
    firstDest.stolenIn = roundMoney(firstDest.stolenIn + s.amount);
    firstDest.stillPresent = roundMoney(firstDest.stillPresent + s.amount);
    if (!firstDest.incomingTxIds.includes(s.txId)) {
      firstDest.incomingTxIds.push(s.txId);
    }

    if (!processedTxIds.has(s.txId)) {
      processedTxIds.add(s.txId);
      edgesTraversed.push(s);
    }
    consumedOutgoingTx.add(s.txId);

    queue.push({
      accountId: s.toAccount,
      arrivedAtMs: s.timestampMs,
      hop: 1,
      path: new Set([s.fromAccount, s.toAccount]),
    });
  }

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const srcEntry = accounts.get(cur.accountId);
    if (!srcEntry || srcEntry.stillPresent < VERDICT_THRESHOLDS.traceMinSignificantAmount) {
      continue;
    }

    if (cur.hop >= maxHops) {
      stoppedForCyclesOrDepth += 1;
      continue;
    }

    const candidates = outgoingByAccount.get(cur.accountId) ?? [];
    for (const tx of candidates) {
      if (tx.timestampMs < cur.arrivedAtMs) continue;
      if (consumedOutgoingTx.has(tx.txId)) continue;
      if (srcEntry.stillPresent < VERDICT_THRESHOLDS.traceMinSignificantAmount) break;

      if (cur.path.has(tx.toAccount)) {
        // Stop cycles (A -> B -> A)
        stoppedForCyclesOrDepth += 1;
        continue;
      }

      consumedOutgoingTx.add(tx.txId);
      const movedDirty = Math.min(srcEntry.stillPresent, tx.amount);
      if (movedDirty <= 0) continue;

      srcEntry.stillPresent = roundMoney(srcEntry.stillPresent - movedDirty);
      srcEntry.stolenOut = roundMoney(srcEntry.stolenOut + movedDirty);
      srcEntry.outgoingTxIds.push(tx.txId);
      srcEntry.lastMovedAtMs = Math.max(srcEntry.lastMovedAtMs, tx.timestampMs);

      const destEntry = ensureEntry(tx.toAccount, cur.hop + 1, tx.timestampMs);
      destEntry.stolenIn = roundMoney(destEntry.stolenIn + movedDirty);
      destEntry.stillPresent = roundMoney(destEntry.stillPresent + movedDirty);
      destEntry.incomingTxIds.push(tx.txId);

      if (!processedTxIds.has(tx.txId)) {
        processedTxIds.add(tx.txId);
        edgesTraversed.push({ ...tx, amount: movedDirty });
      }

      const nextPath = new Set(cur.path);
      nextPath.add(tx.toAccount);
      queue.push({
        accountId: tx.toAccount,
        arrivedAtMs: tx.timestampMs,
        hop: cur.hop + 1,
        path: nextPath,
      });
    }
  }

  // Compute recommended freeze amount per recipient account:
  // min(traced stolen still present, available balance) - alreadyFrozen, clamped >= 0
  for (const entry of accounts.values()) {
    if (entry.hopsFromVictim === 0) continue;
    const capByBalance =
      entry.availableBalance !== null
        ? Math.min(entry.stillPresent, entry.availableBalance)
        : entry.stillPresent;
    entry.recommendedFreezeAmount = Math.max(
      0,
      roundMoney(capByBalance - entry.alreadyFrozen)
    );
  }

  return {
    seedTxId: seedTransfer.txId,
    victimAccount: seedTransfer.fromAccount,
    totalStolenAmount,
    asOfMs,
    accounts,
    edgesTraversed,
    stoppedForCyclesOrDepth,
  };
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}
