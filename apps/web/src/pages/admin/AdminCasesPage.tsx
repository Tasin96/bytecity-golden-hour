import React, { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { portalApi } from "../../api/client";
import { AppShell } from "../../components/layout/AppShell";
import { BankTag } from "../../components/ui/BankTag";
import { CityTime } from "../../components/ui/CityTime";
import { ConfidenceMeter } from "../../components/ui/ConfidenceMeter";
import { DataTable, type DataColumn } from "../../components/ui/DataTable";
import { EmptyState, ErrorState, PageSkeleton } from "../../components/ui/FeedbackStates";
import { formatUsd, MoneyText } from "../../components/ui/MoneyText";
import { CaseOutcomeBadge, CaseStatusBadge } from "../../components/ui/StatusBadge";
import { UnsureBadge, UrgencyBadge } from "../../components/ui/UrgencyBadge";
import { useRun } from "../../context/RunContext";
import type { BankId, CaseListItem } from "../../types/portal";

const BANKS: BankId[] = ["BCB", "DOEL", "NEON", "OHB", "SKY"];

export function AdminCasesPage() {
  const { selectedRunUid, selectedRun } = useRun();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const q = searchParams.get("q") ?? "";
  const bankFilter = searchParams.get("bank") ?? "all";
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
    queryKey: ["cases", "admin", selectedRunUid],
    queryFn: () => portalApi.getCases(selectedRunUid!),
    enabled: Boolean(selectedRunUid),
    refetchInterval: 3000,
  });

  const filtered = useMemo(() => {
    const rows = casesQuery.data?.cases ?? [];
    return rows.filter((c) => {
      if (
        bankFilter !== "all" &&
        c.origin_bank_id !== bankFilter &&
        !c.involved_banks.includes(bankFilter as BankId)
      ) {
        return false;
      }
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (outcomeFilter !== "all" && (c.outcome ?? "NONE") !== outcomeFilter) return false;
      if (urgentOnly && !c.urgent) return false;
      if (unsureOnly && !c.unsure) return false;
      return true;
    });
  }, [casesQuery.data, bankFilter, statusFilter, outcomeFilter, urgentOnly, unsureOnly]);

  const columns: DataColumn<CaseListItem>[] = [
    {
      key: "city_case_id",
      label: "Case",
      sortValue: (r) => r.city_case_id ?? r.case_uid,
      render: (r) => (
        <div className="flex items-center gap-1.5">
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
      key: "origin_bank_id",
      label: "Banks",
      sortValue: (r) => r.origin_bank_id,
      render: (r) => (
        <div className="flex items-center gap-1 flex-wrap">
          {r.involved_banks.map((b) => (
            <BankTag key={b} bankId={b} />
          ))}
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
      key: "status",
      label: "Status & Outcome",
      sortValue: (r) => `${r.status}-${r.outcome ?? ""}`,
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
      key: "cost",
      label: "LLM Cost",
      align: "right",
      sortValue: (r) => Number(r.total_llm_cost_usd ?? 0),
      render: (r) => (
        <span className="font-mono text-xs tabular-nums text-[#5B6576]">
          {formatUsd(r.total_llm_cost_usd)}
        </span>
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
      title="All Cases"
      subtitle={
        selectedRun
          ? `Run ${selectedRun.city_run_id} · Cross-bank administrator case index`
          : "Select a run"
      }
    >
      {!selectedRunUid ? (
        <EmptyState title="No runs recorded yet" />
      ) : casesQuery.isLoading ? (
        <PageSkeleton />
      ) : casesQuery.isError ? (
        <ErrorState
          message={(casesQuery.error as Error)?.message ?? "Failed to fetch cases"}
          onRetry={() => void casesQuery.refetch()}
        />
      ) : (
        <DataTable
          rows={filtered}
          columns={columns}
          rowKey={(r) => r.case_uid}
          externalSearch={q}
          onExternalSearchChange={(val) => setFilterParam("q", val)}
          searchPlaceholder="Search case ID, bank, outcome, or summary..."
          searchFilter={(r, query) =>
            (r.city_case_id ?? r.case_uid).toLowerCase().includes(query) ||
            r.origin_bank_id.toLowerCase().includes(query) ||
            (r.outcome ?? "").toLowerCase().includes(query) ||
            (r.report_to_bank ?? "").toLowerCase().includes(query)
          }
          onRowClick={(r) =>
            navigate(`/admin/cases/${r.case_uid}?run=${encodeURIComponent(selectedRunUid)}`)
          }
          filters={
            <>
              <select
                aria-label="Filter by bank"
                value={bankFilter}
                onChange={(e) => setFilterParam("bank", e.target.value)}
                className="rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1.5 text-xs font-medium text-[#111827]"
              >
                <option value="all">All banks</option>
                {BANKS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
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
                Urgent
              </label>
              <label className="inline-flex items-center gap-1.5 rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1.5 text-xs font-medium text-[#111827] cursor-pointer">
                <input
                  type="checkbox"
                  checked={unsureOnly}
                  onChange={(e) => setFilterParam("unsure", e.target.checked ? "1" : "")}
                />
                Unsure
              </label>
            </>
          }
        />
      )}
    </AppShell>
  );
}
