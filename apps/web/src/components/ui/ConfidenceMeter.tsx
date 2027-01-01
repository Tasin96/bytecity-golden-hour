import React from "react";
import { AlertTriangle, CheckCircle2, HelpCircle, XCircle } from "lucide-react";

type Tier = "Strong" | "Uncertain" | "Weak" | "Contradicted" | string | null | undefined;

export function ConfidenceMeter({
  tier,
  score,
  confidence,
  compact = false,
}: {
  tier: Tier;
  score?: number | null;
  confidence?: number | null;
  compact?: boolean;
}) {
  if (!tier) {
    return <span className="text-xs text-[#5B6576]">No verdict</span>;
  }

  const normalized = tier.toLowerCase();
  const cfg =
    normalized === "strong"
      ? {
          label: "Strong",
          bars: 4,
          color: "bg-[#15803D]",
          text: "text-[#15803D]",
          Icon: CheckCircle2,
        }
      : normalized === "uncertain"
        ? {
            label: "Uncertain",
            bars: 2,
            color: "bg-[#B45309]",
            text: "text-[#B45309]",
            Icon: AlertTriangle,
          }
        : normalized === "contradicted"
          ? {
              label: "Contradicted",
              bars: 1,
              color: "bg-[#B91C1C]",
              text: "text-[#B91C1C]",
              Icon: XCircle,
            }
          : {
              label: "Weak",
              bars: 1,
              color: "bg-[#5B6576]",
              text: "text-[#5B6576]",
              Icon: HelpCircle,
            };

  const Icon = cfg.Icon;

  return (
    <div className="inline-flex items-center gap-2">
      <div className={`inline-flex items-center gap-1 text-xs font-semibold ${cfg.text}`}>
        <Icon className="h-3.5 w-3.5 shrink-0" />
        <span>{cfg.label}</span>
      </div>
      {!compact && (
        <>
          <div className="flex items-center gap-0.5" aria-hidden="true">
            {[1, 2, 3, 4].map((idx) => (
              <span
                key={idx}
                className={`h-2.5 w-1.5 rounded-xs ${
                  idx <= cfg.bars ? cfg.color : "bg-[#E3E7ED]"
                }`}
              />
            ))}
          </div>
          {typeof score === "number" && (
            <span className="tabular-nums text-xs text-[#5B6576]">score {score}</span>
          )}
          {typeof confidence === "number" && (
            <span className="tabular-nums text-xs text-[#5B6576]">
              ({Math.round(confidence * 100)}%)
            </span>
          )}
        </>
      )}
    </div>
  );
}
