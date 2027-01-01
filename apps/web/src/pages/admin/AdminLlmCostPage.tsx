import React from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Activity, Coins, Cpu, Hash } from "lucide-react";
import { portalApi } from "../../api/client";
import { AppShell } from "../../components/layout/AppShell";
import { BankTag } from "../../components/ui/BankTag";
import { EmptyState, ErrorState, PageSkeleton } from "../../components/ui/FeedbackStates";
import { formatUsd } from "../../components/ui/MoneyText";
import { StatCard } from "../../components/ui/StatCard";
import { CaseOutcomeBadge, CaseStatusBadge } from "../../components/ui/StatusBadge";
import { useRun } from "../../context/RunContext";

export function AdminLlmCostPage() {
  const { selectedRunUid, selectedRun } = useRun();
  const navigate = useNavigate();

  const costQuery = useQuery({
    queryKey: ["admin", "llm-usage", selectedRunUid],
    queryFn: () => portalApi.getAdminLlmUsage(selectedRunUid!),
    enabled: Boolean(selectedRunUid),
    refetchInterval: 3000,
  });

  const data = costQuery.data;

  return (
    <AppShell
      title="LLM Cost Telemetry"
      subtitle={
        selectedRun
          ? `Run ${selectedRun.city_run_id} · Deterministic heuristics handle tracing/scoring ($0), LLM used selectively`
          : "Select a run"
      }
    >
      {!selectedRunUid ? (
        <EmptyState title="No runs selected" />
      ) : costQuery.isLoading ? (
        <PageSkeleton />
      ) : costQuery.isError || !data ? (
        <ErrorState
          message={(costQuery.error as Error)?.message ?? "Failed to load LLM usage"}
          onRetry={() => void costQuery.refetch()}
        />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard
              label="Total run LLM cost"
              value={formatUsd(data.totals.total_cost_usd)}
              hint="Actual priced usage in USD"
              icon={Coins}
              tone="info"
            />
            <StatCard
              label="Total API calls"
              value={data.totals.total_calls}
              hint="Extraction, release check & Q&A"
              icon={Activity}
            />
            <StatCard
              label="Prompt tokens"
              value={Number(data.totals.prompt_tokens).toLocaleString("en-US")}
              icon={Hash}
            />
            <StatCard
              label="Completion tokens"
              value={Number(data.totals.completion_tokens).toLocaleString("en-US")}
              icon={Cpu}
            />
          </div>

          {/* By Model & By Purpose */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="rounded-lg border border-[#E3E7ED] bg-white overflow-hidden">
              <div className="border-b border-[#E3E7ED] px-4 py-3">
                <h2 className="text-sm font-semibold text-[#111827]">Cost by Model</h2>
              </div>
              {data.byModel.length === 0 ? (
                <div className="p-4 text-xs text-[#5B6576]">No LLM calls recorded in this run.</div>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E3E7ED] bg-[#F7F8FA] text-xs uppercase text-[#5B6576]">
                    <tr>
                      <th className="px-4 py-2">Model</th>
                      <th className="px-4 py-2 text-right">Calls</th>
                      <th className="px-4 py-2 text-right">Tokens</th>
                      <th className="px-4 py-2 text-right">Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3E7ED] tabular-nums">
                    {data.byModel.map((m) => (
                      <tr key={m.model}>
                        <td className="px-4 py-2.5 font-mono text-xs">{m.model}</td>
                        <td className="px-4 py-2.5 text-right text-xs">{m.calls}</td>
                        <td className="px-4 py-2.5 text-right text-xs">
                          {Number(m.total_tokens).toLocaleString("en-US")}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold">
                          {formatUsd(m.cost_usd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="rounded-lg border border-[#E3E7ED] bg-white overflow-hidden">
              <div className="border-b border-[#E3E7ED] px-4 py-3">
                <h2 className="text-sm font-semibold text-[#111827]">Cost by Purpose</h2>
              </div>
              {data.byPurpose.length === 0 ? (
                <div className="p-4 text-xs text-[#5B6576]">No LLM calls recorded in this run.</div>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E3E7ED] bg-[#F7F8FA] text-xs uppercase text-[#5B6576]">
                    <tr>
                      <th className="px-4 py-2">Purpose</th>
                      <th className="px-4 py-2 text-right">Calls</th>
                      <th className="px-4 py-2 text-right">Tokens</th>
                      <th className="px-4 py-2 text-right">Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3E7ED] tabular-nums">
                    {data.byPurpose.map((p, idx) => (
                      <tr key={`${p.purpose}-${p.model}-${idx}`}>
                        <td className="px-4 py-2.5 text-xs font-medium">{p.purpose}</td>
                        <td className="px-4 py-2.5 text-right text-xs">{p.calls}</td>
                        <td className="px-4 py-2.5 text-right text-xs">
                          {Number(p.tokens).toLocaleString("en-US")}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold">
                          {formatUsd(p.cost_usd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>

          {/* Per-case LLM cost (one number each) */}
          <section className="rounded-lg border border-[#E3E7ED] bg-white overflow-hidden">
            <div className="border-b border-[#E3E7ED] px-4 py-3">
              <h2 className="text-sm font-semibold text-[#111827]">
                Cost Per Case ({data.byCase.length})
              </h2>
            </div>
            {data.byCase.length === 0 ? (
              <div className="p-4 text-xs text-[#5B6576]">No cases in this run yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E3E7ED] bg-[#F7F8FA] text-xs uppercase text-[#5B6576]">
                    <tr>
                      <th className="px-4 py-2.5">Case</th>
                      <th className="px-4 py-2.5">Origin Bank</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Calls</th>
                      <th className="px-4 py-2.5 text-right">Tokens</th>
                      <th className="px-4 py-2.5 text-right">Case LLM Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3E7ED] tabular-nums">
                    {data.byCase.map((c) => (
                      <tr
                        key={c.case_uid}
                        onClick={() =>
                          navigate(
                            `/admin/cases/${c.case_uid}?run=${encodeURIComponent(
                              selectedRunUid
                            )}&tab=llm`
                          )
                        }
                        className="hover:bg-[#F7F8FA] cursor-pointer"
                      >
                        <td className="px-4 py-2.5 font-mono text-xs font-semibold text-[#1D4ED8]">
                          {c.city_case_id ?? c.case_uid.slice(0, 8)}
                        </td>
                        <td className="px-4 py-2.5">
                          <BankTag bankId={c.origin_bank_id} />
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <CaseStatusBadge status={c.status} />
                            <CaseOutcomeBadge outcome={c.outcome} />
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right text-xs">{c.calls}</td>
                        <td className="px-4 py-2.5 text-right text-xs">
                          {Number(c.total_tokens).toLocaleString("en-US")}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold text-[#111827]">
                          {formatUsd(c.cost_usd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </AppShell>
  );
}
