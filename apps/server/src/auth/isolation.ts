import { inferBankFromAccountId, type BankId } from "@golden-hour/shared";

export interface PortalViewer {
  role: "admin" | "bank_officer";
  bankId: BankId | null;
  bankStatus: "pending" | "approved" | "suspended";
}

export class ForbiddenPortalAccessError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenPortalAccessError";
  }
}

/**
 * Enforces portal access & bank isolation at the server query boundary.
 * Suspended or unapproved bank officers cannot view any portal records.
 */
export function assertPortalViewerAllowed(viewer: PortalViewer): void {
  if (viewer.role === "admin") return;
  if (!viewer.bankId) {
    throw new ForbiddenPortalAccessError("Bank officer account is not bound to a bank");
  }
  if (viewer.bankStatus === "pending") {
    throw new ForbiddenPortalAccessError("Bank portal access is awaiting admin approval");
  }
  if (viewer.bankStatus === "suspended") {
    throw new ForbiddenPortalAccessError("Bank portal access is suspended");
  }
}

export function maskAccountForOtherBank(accountId: string): string {
  const trimmed = accountId.trim();
  if (trimmed.toUpperCase() === "CASH") return "CASH";
  const dashIdx = trimmed.indexOf("-");
  const tail = trimmed.slice(-4);
  if (dashIdx > 0 && trimmed.length > dashIdx + 4) {
    return `${trimmed.slice(0, dashIdx + 1)}****${tail}`;
  }
  return `****${tail}`;
}

export interface RawCaseRecordForProjection {
  caseUid: string;
  originBankId: BankId;
  involvedBanks: BankId[];
  status: string;
  outcome: string | null;
  totalStolenAmount: number | null;
  totalLlmCostUsd: number;
  urgent: boolean;
  unsure: boolean;
  customerMessage: string | null;
  files: Array<{ fileId: string; name?: string; summary?: string }>;
  accounts: Array<{
    accountId: string;
    bankId: BankId | "CASH";
    stolenIn: number;
    stolenOut: number;
    stillPresent: number;
    frozenAmount: number;
    verdict: string | null;
  }>;
  transfers: Array<{
    txId: string;
    fromAccount: string;
    fromBankId: BankId | "CASH";
    toAccount: string;
    toBankId: BankId | "CASH";
    amount: number;
    cityTime: string | null;
    note: string | null;
  }>;
  actions: Array<{
    actionId: string;
    bankId: BankId;
    kind: string;
    accountId: string | null;
    amount: number | null;
    status: string;
    reason: string | null;
    docId: string | null;
    cityTime: string | null;
  }>;
}

/**
 * Projects a case for a specific portal viewer following strict need-to-know cross-bank isolation:
 * - Admin sees everything across all banks.
 * - Approved bank officer sees the case ONLY if their bank is involved.
 * - For their own bank: full account IDs, actions, and (only if originBankId === viewer.bankId) customer message & files.
 * - For other banks: bank name/id, masked account ID, transfer amount & city time; no other-bank internal actions, notes, or foreign customer messages/files.
 */
export function projectCaseForViewer(
  record: RawCaseRecordForProjection,
  viewer: PortalViewer
) {
  assertPortalViewerAllowed(viewer);

  if (viewer.role === "admin") {
    return {
      ...record,
      redactedForBank: null,
    };
  }

  const viewerBank = viewer.bankId!;
  const isInvolved =
    record.originBankId === viewerBank || record.involvedBanks.includes(viewerBank);
  if (!isInvolved) {
    throw new ForbiddenPortalAccessError("Case does not involve your bank");
  }

  const isCustomerBank = record.originBankId === viewerBank;

  return {
    caseUid: record.caseUid,
    originBankId: record.originBankId,
    involvedBanks: record.involvedBanks,
    status: record.status,
    outcome: record.outcome,
    totalStolenAmount: record.totalStolenAmount,
    totalLlmCostUsd: record.totalLlmCostUsd,
    urgent: record.urgent,
    unsure: record.unsure,
    customerMessage: isCustomerBank
      ? record.customerMessage
      : "[Redacted: visible only to the customer's own bank]",
    files: isCustomerBank ? record.files : [],
    accounts: record.accounts.map((acc) => {
      const isCash = acc.bankId === "CASH" || acc.accountId === "CASH";
      const own = isCash || acc.bankId === viewerBank;
      return {
        bankId: acc.bankId,
        accountId: own ? acc.accountId : maskAccountForOtherBank(acc.accountId),
        masked: !own,
        stolenIn: acc.stolenIn,
        stolenOut: acc.stolenOut,
        stillPresent: acc.stillPresent,
        frozenAmount: acc.frozenAmount,
        verdict: own ? acc.verdict : null,
      };
    }),
    transfers: record.transfers.map((tx) => {
      const fromBank =
        tx.fromBankId === "CASH" || tx.fromAccount === "CASH"
          ? "CASH"
          : tx.fromBankId || inferBankFromAccountId(tx.fromAccount) || "BCB";
      const toBank =
        tx.toBankId === "CASH" || tx.toAccount === "CASH"
          ? "CASH"
          : tx.toBankId || inferBankFromAccountId(tx.toAccount) || "BCB";
      const ownFrom = fromBank === "CASH" || fromBank === viewerBank;
      const ownTo = toBank === "CASH" || toBank === viewerBank;
      return {
        txId: ownFrom || ownTo ? tx.txId : "[CROSS-BANK-TX]",
        fromBankId: fromBank,
        fromAccount: ownFrom ? tx.fromAccount : maskAccountForOtherBank(tx.fromAccount),
        toBankId: toBank,
        toAccount: ownTo ? tx.toAccount : maskAccountForOtherBank(tx.toAccount),
        amount: tx.amount,
        cityTime: tx.cityTime,
        note: ownFrom || ownTo ? tx.note : null,
      };
    }),
    actions: record.actions.filter((a) => a.bankId === viewerBank),
    redactedForBank: viewerBank,
  };
}
