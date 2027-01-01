import React from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  Coins,
  Flame,
  ShieldCheck,
  WifiOff,
  XCircle,
} from "lucide-react";
import { portalApi } from "../../api/client";
import { AppShell } from "../../components/layout/AppShell";
import { BankTag } from "../../components/ui/BankTag";
import { CityTime } from "../../components/ui/CityTime";
import { EmptyState, ErrorState, PageSkeleton } from "../../components/ui/FeedbackStates";
import { formatBdt, formatUsd, MoneyText } from "../../components/ui/MoneyText";
import { StatCard } from "../../components/ui/StatCard";
import { BankPortalStatusBadge, FreezeStatusBadge } from "../../components/ui/StatusBadge";
import { useRun } from "../../context/RunContext";

export function AdminOverviewPage() {
  const { selectedRunUid, selectedRun } = useRun();
  const navigate = useNavigate();

  const overviewQuery = useQuery({
    queryKey: ["admin", "overview", selectedRunUid],
    queryFn: () => portalApi.getAdminOverview(selectedRunUid!),
    enabled: Boolean(selectedRunUid),
    refetchInterval: 3000,
  });

  const data = overviewQuery.data;

  return (
    <AppShell
      title="Operations Overview"
      subtitle={
        selectedRun
          ? `Run ${selectedRun.city_run_id} (${selectedRun.status}) · Cross-bank telemetry & live activity`
          : "No runs available yet"
      }
    >
      {!selectedRunUid ? (
        <EmptyState
          title="No simulation runs found"
          description="Start a Byte City run to observe real-time tracing, freezes, and LLM cost metrics."
        />
      ) : overviewQuery.isLoading ? (
        <PageSkeleton />
      ) : overviewQuery.isError || !data ? (
        <ErrorState
          message={(overviewQuery.error as Error)?.message ?? "Failed to load admin overview"}
          onRetry={() => void overviewQuery.refetch()}
        />
      ) : (
        <div className="space-y-5">
          {/* 6 KPI Stat Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
            <StatCard
              label="Open cases"
              value={data.metrics.open_cases}
              hint={`${data.metrics.total_cases} total in run`}
              icon={Briefcase}
              tone="info"
            />
            <StatCard
              label="Urgent"
              value={data.metrics.urgent_cases}
              hint="Active chase / expiry near"
              icon={Flame}
              tone={data.metrics.urgent_cases > 0 ? "danger" : "default"}
            />
            <StatCard
              label="Unsure"
              value={data.metrics.unsure_cases}
              hint="Uncertain confidence"
              icon={AlertTriangle}
              tone={data.metrics.unsure_cases > 0 ? "warning" : "default"}
            />
            <StatCard
              label="Amount frozen"
              value={<MoneyText amount={data.metrics.amount_frozen} align="left" />}
              hint={
                Number(data.metrics.temp_frozen) > 0
                  ? `+${formatBdt(data.metrics.temp_frozen)} temp`
                  : "Confirmed permanent"
              }
              icon={ShieldCheck}
              tone="success"
            />
            <StatCard
              label="Failed actions"
              value={data.metrics.failed_actions}
              hint="Rejected / unknown / errors"
              icon={XCircle}
              tone={data.metrics.failed_actions > 0 ? "danger" : "default"}
            />
            <StatCard
              label="Total LLM cost"
              value={formatUsd(data.metrics.total_llm_cost_usd)}
              hint={`Run ${data.run?.city_run_id ?? ""}`}
              icon={Coins}
              tone="default"
            />
          </div>

          {/* Status of the Five Banks */}
          <section className="rounded-lg border border-[#E3E7ED] bg-white p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-sm font-semibold text-[#111827]">
                Five-Bank Subscription & Run Status
              </h2>
              <button
                type="button"
                onClick={() =>
                  navigate(`/admin/banks?run=${encodeURIComponent(selectedRunUid)}`)
                }
                className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
              >
                Manage banks
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {data.banks.map((b) => (
                <div
                  key={b.bank_id}
                  className="rounded-md border border-[#E3E7ED] bg-[#F7F8FA] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <BankTag bankId={b.bank_id} />
                    <BankPortalStatusBadge status={b.status} />
                  </div>
                  <div className="text-xs font-medium text-[#111827] truncate">{b.name}</div>
                  <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[#E3E7ED]">
                    <span className="inline-flex items-center gap-1">
                      {b.run_connected ? (
                        <>
                          <CheckCircle2 className="h-3 w-3 text-[#15803D]" />
                          <span className="text-[#15803D] font-medium">Run connected</span>
                        </>
                      ) : (
                        <>
                          <WifiOff className="h-3 w-3 text-[#5B6576]" />
                          <span className="text-[#5B6576]">Not joined</span>
                        </>
                      )}
                    </span>
                    <MoneyText amount={b.frozen_total} className="text-xs font-semibold text-[#111827]" />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Cross-Bank Activity Feed */}
          <section className="rounded-lg border border-[#E3E7ED] bg-white overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-[#E3E7ED] px-4 py-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#1D4ED8]" />
                <h2 className="text-sm font-semibold text-[#111827]">
                  Cross-Bank Action Feed ({data.activity.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() =>
                  navigate(`/admin/failures?run=${encodeURIComponent(selectedRunUid)}`)
                }
                className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
              >
                View failures
              </button>
            </div>

            {data.activity.length === 0 ? (
              <div className="p-6 text-sm text-[#5B6576]">
                No cross-bank actions recorded in this run yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E3E7ED] bg-[#F7F8FA] text-xs uppercase text-[#5B6576]">
                    <tr>
                      <th className="px-4 py-2.5">Case</th>
                      <th className="px-4 py-2.5">Bank</th>
                      <th className="px-4 py-2.5">Action</th>
                      <th className="px-4 py-2.5">Account / Amount</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Error / Note</th>
                      <th className="px-4 py-2.5">Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3E7ED]">
                    {data.activity.map((act) => {
                      const acct =
                        typeof act.request_payload?.account_id === "string"
                          ? act.request_payload.account_id
                          : typeof act.request_payload?.freeze_id === "string"
                            ? act.request_payload.freeze_id
                            : "—";
                      const amt =
                        typeof act.request_payload?.amount === "number"
                          ? act.request_payload.amount
                          : null;
                      return (
                        <tr
                          key={act.action_uid}
                          onClick={() =>
                            navigate(
                              `/admin/cases/${act.case_uid}?run=${encodeURIComponent(selectedRunUid)}`
                            )
                          }
                          className="hover:bg-[#F7F8FA] cursor-pointer"
                        >
                          <td className="px-4 py-2.5 font-mono text-xs font-semibold text-[#1D4ED8]">
                            {act.city_case_id ?? act.case_uid.slice(0, 8)}
                          </td>
                          <td className="px-4 py-2.5">
                            {act.bank_id ? <BankTag bankId={act.bank_id} /> : "—"}
                          </td>
                          <td className="px-4 py-2.5 text-xs font-medium text-[#111827]">
                            {act.action_type}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs">
                            <span>{acct}</span>
                            {amt !== null && (
                              <span className="ml-2 text-[#5B6576]">
                                (<MoneyText amount={amt} align="left" />)
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            <FreezeStatusBadge
                              state={
                                act.status === "completed"
                                  ? "CONFIRMED"
                                  : act.status === "pending" || act.status === "submitted"
                                    ? "REQUESTED"
                                    : act.status
                              }
                              reason={act.error_code}
                            />
                          </td>
                          <td className="px-4 py-2.5 text-xs text-[#5B6576] max-w-xs truncate">
                            {act.error_message || act.error_code || "—"}
                          </td>
                          <td className="px-4 py-2.5 text-xs">
                            <CityTime cityIso={act.updated_at} />
                          </td>
                        </tr>
                      );
                    })}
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
