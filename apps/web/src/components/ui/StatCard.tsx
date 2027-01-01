import React from "react";

type CardTone = "default" | "success" | "warning" | "danger" | "info";

const ICON_BG: Record<CardTone, string> = {
  default: "bg-[#F7F8FA] text-[#5B6576]",
  success: "bg-[#F0FDF4] text-[#15803D]",
  warning: "bg-[#FFFBEB] text-[#B45309]",
  danger: "bg-[#FEF2F2] text-[#B91C1C]",
  info: "bg-[#F0F9FF] text-[#0369A1]",
};

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: CardTone;
}) {
  return (
    <div className="rounded-lg border border-[#E3E7ED] bg-white px-4 py-3.5">
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-[#5B6576]">{label}</span>
        {Icon && (
          <span className={`rounded-md p-1.5 ${ICON_BG[tone]}`}>
            <Icon className="h-4 w-4" />
          </span>
        )}
      </div>
      <div className="mt-1.5 text-xl font-semibold text-[#111827] tabular-nums">{value}</div>
      {hint && <p className="mt-1 text-xs text-[#5B6576]">{hint}</p>}
    </div>
  );
}
