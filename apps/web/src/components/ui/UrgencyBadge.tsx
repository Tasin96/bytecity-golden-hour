import React from "react";
import { AlertTriangle, Flame } from "lucide-react";

export function UrgencyBadge({ urgent }: { urgent: boolean }) {
  if (!urgent) return null;
  return (
    <span
      title="Stolen funds unfrozen and moving, or temporary freeze near expiry"
      className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-xs font-semibold text-[#B91C1C]"
    >
      <Flame className="h-3.5 w-3.5 shrink-0" />
      <span>Urgent</span>
    </span>
  );
}

export function UnsureBadge({ unsure }: { unsure: boolean }) {
  if (!unsure) return null;
  return (
    <span
      title="Confidence uncertain or open unknowns remain"
      className="inline-flex items-center gap-1 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-xs font-semibold text-[#B45309]"
    >
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
      <span>Unsure</span>
    </span>
  );
}
