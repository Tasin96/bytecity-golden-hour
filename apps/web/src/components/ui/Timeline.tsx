import React, { useState } from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileSearch,
  Lock,
  MessageSquare,
  Shield,
} from "lucide-react";
import type { CaseTimelineStep } from "../../types/portal";
import { CityTime } from "./CityTime";

function getStepIcon(stepType: string) {
  const t = stepType.toUpperCase();
  if (t.includes("FREEZE") || t.includes("RELEASE")) return Shield;
  if (t.includes("MESSAGE") || t.includes("CALLER") || t.includes("QA")) return MessageSquare;
  if (t.includes("TRACE") || t.includes("CLAIM") || t.includes("VERDICT")) return FileSearch;
  if (t.includes("ERROR") || t.includes("FAIL")) return AlertCircle;
  return Activity;
}

function humanizeStepTitle(stepType: string): string {
  return stepType
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function Timeline({ steps }: { steps: CaseTimelineStep[] }) {
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  if (steps.length === 0) {
    return (
      <div className="rounded-lg border border-[#E3E7ED] bg-white px-5 py-6 text-sm text-[#5B6576]">
        No timeline events recorded yet.
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-[#E3E7ED] bg-white divide-y divide-[#E3E7ED]">
      {steps.map((step) => {
        const isOpen = Boolean(expanded[step.step_seq]);
        const Icon = getStepIcon(step.step_type);
        const ok = /ok|done|complete|accept|approv|sent|closed/i.test(step.status);
        const warn = /reject|refus|fail|error|unknown|retry/i.test(step.status);

        return (
          <div key={step.step_seq} className="px-4 py-3">
            <button
              type="button"
              onClick={() =>
                setExpanded((prev) => ({ ...prev, [step.step_seq]: !prev[step.step_seq] }))
              }
              className="flex w-full items-center justify-between gap-3 text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#E3E7ED] bg-[#F7F8FA] text-[#5B6576] text-[11px] font-mono">
                  {step.step_seq}
                </span>
                <Icon className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-[#111827]">
                      {humanizeStepTitle(step.step_type)}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                        warn
                          ? "bg-[#FEF2F2] text-[#B91C1C]"
                          : ok
                            ? "bg-[#F0FDF4] text-[#15803D]"
                            : "bg-[#F7F8FA] text-[#5B6576]"
                      }`}
                    >
                      {ok && <CheckCircle2 className="h-3 w-3" />}
                      {warn && <AlertCircle className="h-3 w-3" />}
                      <span>{step.status}</span>
                    </span>
                    {step.restricted && step.restrictedToBank && (
                      <span className="inline-flex items-center gap-1 rounded bg-[#FFFBEB] px-1.5 py-0.5 text-[11px] font-medium text-[#B45309]">
                        <Lock className="h-3 w-3" />
                        Restricted to {step.restrictedToBank}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs text-[#5B6576]">
                  <CityTime cityIso={step.city_time ?? step.real_time} realIso={step.real_time} />
                </span>
                {isOpen ? (
                  <ChevronDown className="h-4 w-4 text-[#5B6576]" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[#5B6576]" />
                )}
              </div>
            </button>

            {isOpen && (
              <div className="mt-3 pl-9">
                {step.restricted && step.restrictedToBank ? (
                  <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#B45309]">
                    Restricted to {step.restrictedToBank}: internal customer message or bank action details are withheld by server isolation rules.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6576] mb-1">
                        Input
                      </div>
                      <pre className="max-h-48 overflow-auto rounded border border-[#E3E7ED] bg-[#F7F8FA] p-2.5 font-mono text-xs text-[#111827] whitespace-pre-wrap break-words">
                        {JSON.stringify(step.input, null, 2)}
                      </pre>
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6576] mb-1">
                        Result
                      </div>
                      <pre className="max-h-48 overflow-auto rounded border border-[#E3E7ED] bg-[#F7F8FA] p-2.5 font-mono text-xs text-[#111827] whitespace-pre-wrap break-words">
                        {JSON.stringify(step.result, null, 2)}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
