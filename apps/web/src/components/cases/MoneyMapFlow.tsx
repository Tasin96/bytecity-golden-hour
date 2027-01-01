import React, { useMemo } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { Lock, ShieldCheck } from "lucide-react";
import type { BankId, ProjectedAccountNode, ProjectedTransferEdge } from "../../types/portal";
import { BANK_CATALOG } from "../../types/portal";
import { BankTag } from "../ui/BankTag";
import { formatBdt } from "../ui/MoneyText";

interface AccountNodeData extends Record<string, unknown> {
  account: ProjectedAccountNode;
  isOriginBank: boolean;
}

function AccountFlowNode({ data }: NodeProps<Node<AccountNodeData>>) {
  const { account, isOriginBank } = data;
  const isCash = account.bankId === "CASH" || account.accountId === "CASH";
  const isFrozen = account.frozenAmount > 0;

  return (
    <div
      className={`min-w-[215px] rounded-lg border bg-white px-3 py-2.5 shadow-xs ${
        isFrozen
          ? "border-[#15803D]"
          : isCash
            ? "border-[#B91C1C]/60 bg-[#FEF2F2]/40"
            : "border-[#E3E7ED]"
      }`}
    >
      <Handle type="target" position={Position.Left} className="!bg-[#5B6576] !w-2 !h-2" />
      <Handle type="source" position={Position.Right} className="!bg-[#1D4ED8] !w-2 !h-2" />

      <div className="flex items-center justify-between gap-2">
        <BankTag bankId={account.bankId} />
        <div className="flex items-center gap-1">
          {account.masked && (
            <span
              title={`Cross-bank account masked by isolation policy`}
              className="inline-flex items-center gap-0.5 rounded bg-[#F7F8FA] border border-[#E3E7ED] px-1.5 py-0.5 text-[10px] font-medium text-[#5B6576]"
            >
              <Lock className="h-2.5 w-2.5" />
              Masked
            </span>
          )}
          {isOriginBank && account.stolenOut > 0 && account.stolenIn === 0 && (
            <span className="rounded bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#1D4ED8]">
              Origin
            </span>
          )}
        </div>
      </div>

      <div className="mt-1.5 font-mono text-xs font-semibold text-[#111827] truncate">
        {account.accountId}
      </div>

      <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
        <span className="text-[#5B6576]">In:</span>
        <span className="text-right font-medium text-[#111827]">{formatBdt(account.stolenIn)}</span>
        <span className="text-[#5B6576]">Out:</span>
        <span className="text-right text-[#5B6576]">{formatBdt(account.stolenOut)}</span>
        <span className="text-[#5B6576]">Present:</span>
        <span className="text-right font-medium text-[#111827]">{formatBdt(account.stillPresent)}</span>
      </div>

      {isFrozen && (
        <div className="mt-2 flex items-center justify-between gap-1 rounded border border-[#BBF7D0] bg-[#F0FDF4] px-2 py-1 text-[11px] font-semibold text-[#15803D] tabular-nums">
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="h-3 w-3 shrink-0" />
            Frozen
          </span>
          <span>{formatBdt(account.frozenAmount)}</span>
        </div>
      )}

      {account.verdict && (
        <div className="mt-1.5 text-[10px] font-medium text-[#5B6576]">
          Verdict: <span className="text-[#111827]">{account.verdict}</span>
        </div>
      )}
    </div>
  );
}

interface BankGroupData extends Record<string, unknown> {
  bankId: string;
  label: string;
  stolenInTotal: number;
  frozenTotal: number;
}

function BankGroupHeaderNode({ data }: NodeProps<Node<BankGroupData>>) {
  return (
    <div className="h-full w-full rounded-lg border border-dashed border-[#CBD5E1] bg-[#F7F8FA]/75 px-3 py-2">
      <div className="flex items-center justify-between gap-2 border-b border-[#E3E7ED] pb-1.5">
        <div className="flex items-center gap-1.5">
          <BankTag bankId={data.bankId} />
          <span className="text-xs font-semibold text-[#111827] truncate">{data.label}</span>
        </div>
        {data.frozenTotal > 0 && (
          <span className="tabular-nums text-[11px] font-semibold text-[#15803D]">
            {formatBdt(data.frozenTotal)} frozen
          </span>
        )}
      </div>
    </div>
  );
}

const NODE_TYPES = {
  accountNode: AccountFlowNode,
  bankGroup: BankGroupHeaderNode,
};

function formatShortDhakaTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function MoneyMapFlow({
  originBankId,
  accounts,
  transfers,
}: {
  originBankId: BankId;
  accounts: ProjectedAccountNode[];
  transfers: ProjectedTransferEdge[];
}) {
  const { nodes, edges, bankSummaries } = useMemo(() => {
    const accountMap = new Map<string, ProjectedAccountNode>();
    const ledgerAccountIds = new Set<string>();
    for (const acc of accounts) {
      accountMap.set(acc.accountId, acc);
      ledgerAccountIds.add(acc.accountId);
    }

    for (const tx of transfers) {
      const existingFrom = accountMap.get(tx.fromAccount);
      if (!existingFrom) {
        accountMap.set(tx.fromAccount, {
          accountId: tx.fromAccount,
          bankId: tx.fromBankId,
          stolenIn: 0,
          stolenOut: tx.amount,
          stillPresent: 0,
          frozenAmount: 0,
          verdict: null,
        });
      } else if (!ledgerAccountIds.has(tx.fromAccount)) {
        existingFrom.stolenOut += tx.amount;
      }

      const existingTo = accountMap.get(tx.toAccount);
      if (!existingTo) {
        const isCash = tx.toAccount === "CASH" || tx.toBankId === "CASH";
        accountMap.set(tx.toAccount, {
          accountId: tx.toAccount,
          bankId: tx.toBankId,
          stolenIn: tx.amount,
          stolenOut: 0,
          stillPresent: isCash ? tx.amount : 0,
          frozenAmount: 0,
          verdict: null,
        });
      } else if (!ledgerAccountIds.has(tx.toAccount)) {
        existingTo.stolenIn += tx.amount;
        if (tx.toAccount === "CASH" || tx.toBankId === "CASH") {
          existingTo.stillPresent += tx.amount;
        }
      }
    }

    const allAccounts = Array.from(accountMap.values());
    const accountsByBank = new Map<string, ProjectedAccountNode[]>();
    for (const acc of allAccounts) {
      const bankKey = acc.accountId === "CASH" ? "CASH" : acc.bankId;
      const list = accountsByBank.get(bankKey) ?? [];
      list.push(acc);
      accountsByBank.set(bankKey, list);
    }

    // Order banks naturally along flow depth (origin bank first, CASH last)
    const bankOrder = Array.from(accountsByBank.keys()).sort((a, b) => {
      if (a === originBankId) return -1;
      if (b === originBankId) return 1;
      if (a === "CASH") return 1;
      if (b === "CASH") return -1;
      return a.localeCompare(b);
    });

    const computedNodes: Node[] = [];
    const summaries: Array<{
      bankId: string;
      name: string;
      accountCount: number;
      stolenInTotal: number;
      frozenTotal: number;
    }> = [];

    const colWidth = 270;
    const colGap = 80;
    const rowHeight = 180;
    const groupPadX = 16;
    const groupHeaderHeight = 46;

    bankOrder.forEach((bankId, colIdx) => {
      const bankAccs = accountsByBank.get(bankId) ?? [];
      const stolenInTotal = bankAccs.reduce((sum, a) => sum + a.stolenIn, 0);
      const frozenTotal = bankAccs.reduce((sum, a) => sum + a.frozenAmount, 0);
      const bankName =
        BANK_CATALOG[bankId as BankId]?.name ??
        (bankId === "CASH" ? "Cash Out / ATM" : bankId);

      summaries.push({
        bankId,
        name: bankName,
        accountCount: bankAccs.length,
        stolenInTotal,
        frozenTotal,
      });

      const groupX = colIdx * (colWidth + colGap);
      const groupHeight = groupHeaderHeight + bankAccs.length * rowHeight + 16;
      const groupId = `group-${bankId}`;

      computedNodes.push({
        id: groupId,
        type: "bankGroup",
        position: { x: groupX, y: 0 },
        style: { width: colWidth, height: groupHeight },
        data: {
          bankId,
          label: bankName,
          stolenInTotal,
          frozenTotal,
        },
        draggable: false,
        selectable: false,
      });

      bankAccs.forEach((acc, rowIdx) => {
        computedNodes.push({
          id: `acc-${acc.accountId}`,
          type: "accountNode",
          parentId: groupId,
          extent: "parent",
          position: { x: groupPadX, y: groupHeaderHeight + rowIdx * rowHeight },
          data: {
            account: acc,
            isOriginBank: acc.bankId === originBankId,
          },
        });
      });
    });

    const computedEdges: Edge[] = transfers.map((tx, idx) => {
      const timeStr = formatShortDhakaTime(tx.cityTime);
      const labelText = timeStr
        ? `${formatBdt(tx.amount)} · ${timeStr}`
        : formatBdt(tx.amount);
      return {
        id: `tx-${tx.txId}-${idx}`,
        source: `acc-${tx.fromAccount}`,
        target: `acc-${tx.toAccount}`,
        label: labelText,
        type: "smoothstep",
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: "#1D4ED8",
        },
        style: {
          stroke: "#1D4ED8",
          strokeWidth: 1.75,
        },
        labelStyle: {
          fill: "#111827",
          fontSize: 11,
          fontWeight: 600,
        },
        labelBgStyle: {
          fill: "#FFFFFF",
          fillOpacity: 0.95,
        },
      };
    });

    return {
      nodes: computedNodes,
      edges: computedEdges,
      bankSummaries: summaries,
    };
  }, [accounts, transfers, originBankId]);

  if (nodes.length === 0) {
    return (
      <div className="rounded-lg border border-[#E3E7ED] bg-white p-8 text-center text-sm text-[#5B6576]">
        No account hops traced for this case yet.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Bank-by-bank summary strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {bankSummaries.map((b) => (
          <div
            key={b.bankId}
            className="rounded-lg border border-[#E3E7ED] bg-white px-3 py-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-1">
              <BankTag bankId={b.bankId} />
              <span className="text-[11px] text-[#5B6576]">{b.accountCount} acct(s)</span>
            </div>
            <div className="mt-2 flex justify-between text-[11px] tabular-nums">
              <span className="text-[#5B6576]">Inflow</span>
              <span className="font-medium text-[#111827]">{formatBdt(b.stolenInTotal)}</span>
            </div>
            <div className="flex justify-between text-[11px] tabular-nums">
              <span className="text-[#5B6576]">Frozen</span>
              <span className="font-semibold text-[#15803D]">{formatBdt(b.frozenTotal)}</span>
            </div>
          </div>
        ))}
      </div>

      {/* React Flow canvas */}
      <div data-theme="light" className="light h-[520px] w-full rounded-lg border border-[#E3E7ED] bg-white overflow-hidden">
        <ReactFlow
          className="light bg-white"
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          proOptions={{ hideAttribution: true }}
        >
          <Background color="#E3E7ED" gap={20} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
  );
}
