import React from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { portalApi } from "../../api/client";
import { AppShell } from "../../components/layout/AppShell";
import { BankTag } from "../../components/ui/BankTag";
import { CityTime } from "../../components/ui/CityTime";
import { DataTable, type DataColumn } from "../../components/ui/DataTable";
import { EmptyState, ErrorState, PageSkeleton } from "../../components/ui/FeedbackStates";
import { FreezeStatusBadge } from "../../components/ui/StatusBadge";
import { useRun } from "../../context/RunContext";
import type { AdminActivityAction } from "../../types/portal";

export function AdminFailuresPage() {
  const { selectedRunUid, selectedRun } = useRun();
  const navigate = useNavigate();

  const failuresQuery = useQuery({
    queryKey: ["admin", "failures", selectedRunUid],
    queryFn: () => portalApi.getAdminActivity(selectedRunUid!, true),
    enabled: Boolean(selectedRunUid),
    refetchInterval: 3000,
  });

  const actions = failuresQuery.data?.actions ?? [];
  const failedJobs = failuresQuery.data?.failedJobs ?? [];

  const columns: DataColumn<AdminActivityAction>[] = [
    {
      key: "case",
      label: "Case",
      sortValue: (r) => r.city_case_id ?? r.case_uid,
      render: (r) => (
        <span className="font-mono text-xs font-semibold text-[#1D4ED8]">
          {r.city_case_id ?? r.case_uid.slice(0, 8)}
        </span>
      ),
    },
    {
      key: "bank",
      label: "Bank",
      sortValue: (r) => r.bank_id ?? "",
      render: (r) => (r.bank_id ? <BankTag bankId={r.bank_id} /> : "—"),
    },
    {
      key: "action_type",
      label: "Action",
      sortValue: (r) => r.action_type,
      render: (r) => <span className="text-xs font-medium">{r.action_type}</span>,
    },
    {
      key: "status",
      label: "State",
      sortValue: (r) => r.status,
      render: (r) => <FreezeStatusBadge state={r.status} reason={r.error_code} />,
    },
    {
      key: "error",
      label: "Error / Reason",
      render: (r) => (
        <div className="max-w-md text-xs text-[#111827] break-words">
          {r.error_code && <span className="font-mono font-semibold text-[#B91C1C] mr-1.5">{r.error_code}</span>}
          <span className="text-[#5B6576]">{r.error_message || "—"}</span>
        </div>
      ),
    },
    {
      key: "attempts",
      label: "Job Attempts",
      align: "right",
      sortValue: (r) => r.attempts ?? 0,
      render: (r) => <span className="tabular-nums text-xs">{r.attempts ?? 0}</span>,
    },
    {
      key: "updated_at",
      label: "Updated",
      sortValue: (r) => r.updated_at,
      render: (r) => <CityTime cityIso={r.updated_at} />,
    },
  ];

  return (
    <AppShell
      title="Action Failures & Timeouts"
      subtitle={
        selectedRun
          ? `Run ${selectedRun.city_run_id} · Rejected, failed, and unknown (timeout) bank actions & jobs`
          : "Select a run"
      }
    >
      {!selectedRunUid ? (
        <EmptyState title="No runs selected" />
      ) : failuresQuery.isLoading ? (
        <PageSkeleton />
      ) : failuresQuery.isError ? (
        <ErrorState
          message={(failuresQuery.error as Error)?.message ?? "Failed to load failures"}
          onRetry={() => void failuresQuery.refetch()}
        />
      ) : (
        <div className="space-y-6">
          <section className="space-y-2.5">
            <h2 className="text-sm font-semibold text-[#111827]">
              Failed, Rejected & Unknown Bank Actions ({actions.length})
            </h2>
            {actions.length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                title="Zero failed or unknown bank actions"
                description="Every bank request in this run succeeded cleanly or recovered via idempotent reconciliation."
              />
            ) : (
              <DataTable
                rows={actions}
                columns={columns}
                rowKey={(r) => r.action_uid}
                searchPlaceholder="Filter by case, bank, or error code..."
                searchFilter={(r, q) =>
                  (r.city_case_id ?? r.case_uid).toLowerCase().includes(q) ||
                  (r.bank_id ?? "").toLowerCase().includes(q) ||
                  (r.error_code ?? "").toLowerCase().includes(q) ||
                  (r.error_message ?? "").toLowerCase().includes(q)
                }
                onRowClick={(r) =>
                  navigate(`/admin/cases/${r.case_uid}?run=${encodeURIComponent(selectedRunUid)}`)
                }
              />
            )}
          </section>

          <section className="space-y-2.5">
            <h2 className="text-sm font-semibold text-[#111827]">
              Background Worker Jobs With Errors ({failedJobs.length})
            </h2>
            {failedJobs.length === 0 ? (
              <div className="rounded-lg border border-[#E3E7ED] bg-white p-4 text-xs text-[#5B6576]">
                No failed or retried background jobs in this run.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-[#E3E7ED] bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E3E7ED] bg-[#F7F8FA] text-xs uppercase text-[#5B6576]">
                    <tr>
                      <th className="px-4 py-2.5">Job Type</th>
                      <th className="px-4 py-2.5">Case</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Retries</th>
                      <th className="px-4 py-2.5">Last Error</th>
                      <th className="px-4 py-2.5">Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3E7ED]">
                    {failedJobs.map((j) => (
                      <tr
                        key={j.job_uid}
                        onClick={() => {
                          if (j.case_uid) {
                            navigate(
                              `/admin/cases/${j.case_uid}?run=${encodeURIComponent(selectedRunUid)}`
                            );
                          }
                        }}
                        className={j.case_uid ? "hover:bg-[#F7F8FA] cursor-pointer" : ""}
                      >
                        <td className="px-4 py-2.5 font-mono text-xs font-medium">{j.job_type}</td>
                        <td className="px-4 py-2.5 font-mono text-xs text-[#1D4ED8]">
                          {j.city_case_id ?? j.case_uid?.slice(0, 8) ?? "—"}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="inline-flex items-center gap-1 rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-xs font-medium text-[#B91C1C]">
                            <AlertTriangle className="h-3 w-3" />
                            {j.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-xs">{j.attempts}</td>
                        <td className="px-4 py-2.5 text-xs text-[#5B6576] max-w-md break-words">
                          {j.last_error || "—"}
                        </td>
                        <td className="px-4 py-2.5 text-xs">
                          <CityTime cityIso={j.updated_at} />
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
