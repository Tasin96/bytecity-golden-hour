import React, { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Briefcase, Flame, ShieldCheck } from "lucide-react";
import { ApiError, portalApi } from "../../api/client";
import { AppShell } from "../../components/layout/AppShell";
import { BankTag } from "../../components/ui/BankTag";
import { CityTime } from "../../components/ui/CityTime";
import { ConfidenceMeter } from "../../components/ui/ConfidenceMeter";
import { DataTable, type DataColumn } from "../../components/ui/DataTable";
import { ErrorState, ForbiddenState, PageSkeleton } from "../../components/ui/FeedbackStates";
import { MoneyText } from "../../components/ui/MoneyText";
import { StatCard } from "../../components/ui/StatCard";
import { CaseOutcomeBadge, CaseStatusBadge } from "../../components/ui/StatusBadge";
import { UnsureBadge, UrgencyBadge } from "../../components/ui/UrgencyBadge";
import { useAuth } from "../../context/AuthContext";
import { useRun } from "../../context/RunContext";
import { BANK_CATALOG, type CaseListItem } from "../../types/portal";

export function BankDashboardPage() {
  const { user } = useAuth();
  const { selectedRunUid, selectedRun } = useRun();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const q = searchParams.get("q") ?? "";
  const statusFilter = searchParams.get("status") ?? "all";
  const outcomeFilter = searchParams.get("outcome") ?? "all";
  const urgentOnly = searchParams.get("urgent") === "1";
  const unsureOnly = searchParams.get("unsure") === "1";

  const setFilterParam = (key: string, val: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (!val || val === "all" || val === "0") next.delete(key);
        else next.set(key, val);
        return next;
      },
      { replace: true }
    );
  };

  const casesQuery = useQuery({
    queryKey: ["cases", "bank", selectedRunUid],
    queryFn: () => portalApi.getCases(selectedRunUid!),
    enabled: Boolean(selectedRunUid),
    refetchInterval: 3000,
  });

  const allCases = casesQuery.data?.cases ?? [];

  const filteredCases = useMemo(() => {
    return allCases.filter((c) => {
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (outcomeFilter !== "all" && (c.outcome ?? "NONE") !== outcomeFilter) return false;
      if (urgentOnly && !c.urgent) return false;
      if (unsureOnly && !c.unsure) return false;
      return true;
    });
  }, [allCases, statusFilter, outcomeFilter, urgentOnly, unsureOnly]);

  const stats = useMemo(() => {
    const open = allCases.filter((c) => c.status !== "closed").length;
    const urgent = allCases.filter((c) => c.urgent).length;
    const unsure = allCases.filter((c) => c.unsure).length;
    const permFrozen = allCases.reduce((s, c) => s + Number(c.perm_frozen_amount ?? 0), 0);
    return { open, urgent, unsure, permFrozen };
  }, [allCases]);

  const bankName = user?.bankId ? BANK_CATALOG[user.bankId]?.name ?? user.bankId : "Bank Portal";

  const columns: DataColumn<CaseListItem>[] = [
    {
      key: "city_case_id",
      label: "Case",
      sortValue: (r) => `${r.urgent ? 0 : 1}-${r.city_case_id ?? r.case_uid}`,
      render: (r) => (
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-semibold text-[#1D4ED8]">
            {r.city_case_id ?? r.case_uid.slice(0, 8)}
          </span>
          {r.linked_count > 0 && (
            <span className="rounded border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#1D4ED8]">
              Linked ({r.linked_count})
            </span>
          )}
        </div>
      ),
    },
    {
      key: "flags",
      label: "Flags",
      sortValue: (r) => (r.urgent ? 2 : 0) + (r.unsure ? 1 : 0),
      render: (r) => (
        <div className="flex items-center gap-1 flex-wrap">
          <UrgencyBadge urgent={r.urgent} />
          <UnsureBadge unsure={r.unsure} />
          {!r.urgent && !r.unsure && <span className="text-xs text-[#5B6576]">—</span>}
        </div>
      ),
    },
    {
      key: "origin_bank_id",
      label: "Origin",
      sortValue: (r) => r.origin_bank_id,
      render: (r) => (
        <div className="flex items-center gap-1 flex-wrap">
          <BankTag bankId={r.origin_bank_id} />
          {r.origin_bank_id !== user?.bankId && (
            <span className="text-[11px] text-[#5B6576]">Hop</span>
          )}
        </div>
      ),
    },
    {
      key: "status",
      label: "Status",
      sortValue: (r) => r.status,
      render: (r) => (
        <div className="flex items-center gap-1.5 flex-wrap">
          <CaseStatusBadge status={r.status} />
          <CaseOutcomeBadge outcome={r.outcome} />
        </div>
      ),
    },
    {
      key: "confidence",
      label: "Confidence",
      sortValue: (r) => r.confidence_tier ?? "",
      render: (r) => <ConfidenceMeter tier={r.confidence_tier} compact />,
    },
    {
      key: "reported",
      label: "Reported",
      align: "right",
      sortValue: (r) => Number(r.total_stolen_amount ?? 0),
      render: (r) => <MoneyText amount={r.total_stolen_amount} />,
    },
    {
      key: "frozen",
      label: "Frozen",
      align: "right",
      sortValue: (r) => Number(r.perm_frozen_amount ?? 0),
      render: (r) => (
        <MoneyText
          amount={r.perm_frozen_amount}
          className={Number(r.perm_frozen_amount) > 0 ? "text-[#15803D]" : "text-[#5B6576]"}
        />
      ),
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
      title={`${bankName} — Case Queue`}
      subtitle={
        selectedRun
          ? `Run ${selectedRun.city_run_id} (${selectedRun.status}) · Urgent cases prioritized first`
          : "Select a run to inspect cases involving your bank"
      }
    >
      {casesQuery.isLoading && selectedRunUid ? (
        <PageSkeleton />
      ) : casesQuery.error instanceof ApiError && casesQuery.error.status === 403 ? (
        <ForbiddenState message={casesQuery.error.message} />
      ) : casesQuery.isError ? (
        <ErrorState
          message={(casesQuery.error as Error)?.message ?? "Failed to fetch cases"}
          onRetry={() => void casesQuery.refetch()}
        />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard
              label="Open cases"
              value={stats.open}
              hint={`${allCases.length} total cases involving ${user?.bankId ?? "bank"}`}
              icon={Briefcase}
              tone="info"
            />
            <StatCard
              label="Urgent"
              value={stats.urgent}
              hint="Moving stolen funds or expiry near"
              icon={Flame}
              tone={stats.urgent > 0 ? "danger" : "default"}
            />
            <StatCard
              label="Unsure"
              value={stats.unsure}
              hint="Open questions or uncertain verdict"
              icon={AlertTriangle}
              tone={stats.unsure > 0 ? "warning" : "default"}
            />
            <StatCard
              label="Confirmed frozen"
              value={<MoneyText amount={stats.permFrozen} align="left" />}
              hint="Permanent freezes across involved cases"
              icon={ShieldCheck}
              tone="success"
            />
          </div>

          <DataTable
            rows={filteredCases}
            columns={columns}
            rowKey={(r) => r.case_uid}
            externalSearch={q}
            onExternalSearchChange={(val) => setFilterParam("q", val)}
            searchPlaceholder="Search by case ID, origin bank, or outcome..."
            searchFilter={(r, query) =>
              (r.city_case_id ?? r.case_uid).toLowerCase().includes(query) ||
              r.origin_bank_id.toLowerCase().includes(query) ||
              (r.outcome ?? "").toLowerCase().includes(query) ||
              (r.report_to_bank ?? "").toLowerCase().includes(query)
            }
            initialSortKey="city_case_id"
            initialSortDir="asc"
            onRowClick={(row) => {
              const suffix = selectedRunUid ? `?run=${encodeURIComponent(selectedRunUid)}` : "";
              navigate(`/bank/cases/${row.case_uid}${suffix}`);
            }}
            emptyTitle="No matching cases"
            emptyDescription={
              selectedRunUid
                ? "No fraud cases in this run touch your bank with the selected filters."
                : "No runs recorded yet."
            }
            filters={
              <>
                <select
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) => setFilterParam("status", e.target.value)}
                  className="rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1.5 text-xs font-medium text-[#111827]"
                >
                  <option value="all">All statuses</option>
                  <option value="open">Investigating</option>
                  <option value="awaiting_info">Waiting for caller</option>
                  <option value="awaiting_action">Action pending</option>
                  <option value="closed">Closed</option>
                </select>
                <select
                  aria-label="Filter by outcome"
                  value={outcomeFilter}
                  onChange={(e) => setFilterParam("outcome", e.target.value)}
                  className="rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1.5 text-xs font-medium text-[#111827]"
                >
                  <option value="all">All outcomes</option>
                  <option value="NONE">In progress</option>
                  <option value="RECOVERED">Recovered</option>
                  <option value="PARTIAL">Partial</option>
                  <option value="LOST">Lost</option>
                  <option value="REJECTED">Rejected</option>
                  <option value="RELEASED">Released</option>
                  <option value="RELEASE_REFUSED">Release refused</option>
                </select>
                <label className="inline-flex items-center gap-1.5 rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1.5 text-xs font-medium text-[#111827] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={urgentOnly}
                    onChange={(e) => setFilterParam("urgent", e.target.checked ? "1" : "")}
                  />
                  Urgent only
                </label>
                <label className="inline-flex items-center gap-1.5 rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1.5 text-xs font-medium text-[#111827] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={unsureOnly}
                    onChange={(e) => setFilterParam("unsure", e.target.checked ? "1" : "")}
                  />
                  Unsure only
                </label>
              </>
            }
          />
        </div>
      )}
    </AppShell>
  );
}
