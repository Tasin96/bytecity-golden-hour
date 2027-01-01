import React from "react";
import { ArrowRightLeft, FileText, Hash, Shield } from "lucide-react";

export function EvidenceChip({
  id,
  onClick,
}: {
  id: string;
  onClick?: () => void;
}) {
  const upper = id.toUpperCase();
  const Icon = upper.startsWith("TX-")
    ? ArrowRightLeft
    : upper.startsWith("FZ-")
      ? Shield
      : upper.startsWith("F-") || upper.endsWith(".PDF")
        ? FileText
        : Hash;

  const baseClass =
    "inline-flex items-center gap-1 rounded border border-[#E3E7ED] bg-[#F7F8FA] px-2 py-0.5 font-mono text-[11px] font-medium text-[#111827]";

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${baseClass} hover:border-[#1D4ED8] hover:text-[#1D4ED8] cursor-pointer`}
      >
        <Icon className="h-3 w-3 shrink-0 text-[#5B6576]" />
        <span>{id}</span>
      </button>
    );
  }

  return (
    <span className={baseClass}>
      <Icon className="h-3 w-3 shrink-0 text-[#5B6576]" />
      <span>{id}</span>
    </span>
  );
}
