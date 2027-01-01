import React from "react";
import { Landmark } from "lucide-react";
import { BANK_CATALOG, type BankId } from "../../types/portal";

const BANK_STYLE: Record<string, string> = {
  BCB: "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]",
  DOEL: "bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]",
  NEON: "bg-[#F0F9FF] text-[#0369A1] border-[#BAE6FD]",
  OHB: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
  SKY: "bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]",
  CITY: "bg-[#F8FAFC] text-[#0F1E33] border-[#CBD5E1]",
  CASH: "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]",
};

export function BankTag({
  bankId,
  showName = false,
}: {
  bankId: BankId | "CITY" | "CASH" | string;
  showName?: boolean;
}) {
  const info = BANK_CATALOG[bankId as BankId];
  const fullName =
    info?.name ??
    (bankId === "CITY" ? "Byte City Regulator" : bankId === "CASH" ? "Cash Out" : bankId);
  const style = BANK_STYLE[bankId] ?? "bg-[#F7F8FA] text-[#5B6576] border-[#E3E7ED]";

  return (
    <span
      title={fullName}
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-semibold tracking-tight ${style}`}
    >
      <Landmark className="h-3 w-3 shrink-0 opacity-80" />
      <span>{showName ? fullName : bankId}</span>
    </span>
  );
}
