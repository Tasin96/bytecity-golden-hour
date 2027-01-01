import React, { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { portalApi } from "../../api/client";
import { AppShell } from "../../components/layout/AppShell";
import { BankTag } from "../../components/ui/BankTag";
import { ExpiryCountdown } from "../../components/ui/CityTime";
import { DataTable, type DataColumn } from "../../components/ui/DataTable";
import { DocumentLink } from "../../components/ui/DocumentDrawer";
import { EmptyState, ErrorState, PageSkeleton } from "../../components/ui/FeedbackStates";
import { MoneyText } from "../../components/ui/MoneyText";
import { FreezeStatusBadge } from "../../components/ui/StatusBadge";
import { useAuth } from "../../context/AuthContext";
import { useRun } from "../../context/RunContext";
import { BANK_CATALOG, type FreezeListItem } from "../../types/portal";

export function FreezesPage() {
  const { user } = useAuth();
  const { selectedRunUid, selectedRun } = useRun();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const q = searchParams.get("q") ?? "";
  const stateFilter = searchParams.get("state") ?? "all";

  const setFilterParam = (key: string, val: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (!val || val === "all") next.delete(key);
        else next.set(key, val);
        return next;
      },
      { replace: true }
    );
  };

  const freezesQuery = useQuery({
    queryKey: ["freezes", selectedRunUid, user?.bankId ?? "admin"],
    queryFn: () => portalApi.getFreezes(selectedRunUid!),
    enabled: Boolean(selectedRunUid),
    refetchInterval: 3000,
  });

  const rows = useMemo(() => {
    const all = freezesQuery.data?.freezes ?? [];
    if (stateFilter === "all") return all;
    return all.filter((f) => f.display_state === stateFilter);
  }, [freezesQuery.data, stateFilter]);

  const bankName = user?.bankId ? BANK_CATALOG[user.bankId]?.name ?? user.bankId : "All Banks";

  const columns: DataColumn<FreezeListItem>[] = [
    {
      key: "account_id",
      label: "Account",
      sortValue: (r) => r.account_id,
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <BankTag bankId={r.bank_id} />
          <span className="font-mono text-xs font-semibold text-[#111827]">{r.account_id}</span>
        </div>
      ),
    },
    {
      key: "amount",
      label: "Amount",
      align: "right",
      sortValue: (r) => r.amount,
      render: (r) => <MoneyText amount={r.amount} />,
    },
    {
      key: "kind",
      label: "Type",
      sortValue: (r) => r.kind,
      render: (r) => <span className="text-xs font-medium text-[#5B6576]">{r.kind}</span>,
    },
    {
      key: "display_state",
      label: "Status",
      sortValue: (r) => r.display_state,
      render: (r) => <FreezeStatusBadge state={r.display_state} reason={r.reason} />,
    },
    {
      key: "confirm_by",
      label: "Expiry",
      sortValue: (r) => r.confirm_by ?? "",
      render: (r) => <ExpiryCountdown confirmByIso={r.confirm_by} />,
    },
    {
      key: "basis_doc_id",
      label: "Rule Document",
      sortValue: (r) => r.basis_doc_id,
      render: (r) => <DocumentLink docId={r.basis_doc_id} runUid={selectedRunUid ?? undefined} />,
    },
    {
      key: "case",
      label: "Case",
      sortValue: (r) => r.city_case_id ?? r.case_uid,
      render: (r) => (
        <button
          type="button"
          onClick={() => {
            const suffix = selectedRunUid ? `?run=${encodeURIComponent(selectedRunUid)}` : "";
            navigate(`/bank/cases/${r.case_uid}${suffix}`);
          }}
          className="font-mono text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
        >
          {r.city_case_id ?? r.case_uid.slice(0, 8)}
        </button>
      ),
    },
  ];

  return (
    <AppShell
      title={`${bankName} — Freezes`}
      subtitle={
        selectedRun
          ? `Run ${selectedRun.city_run_id} · Active, temporary, pending, released & rejected freeze actions`
          : "Select a run"
      }
    >
      {!selectedRunUid ? (
        <EmptyState title="No runs available yet" />
      ) : freezesQuery.isLoading ? (
        <PageSkeleton />
      ) : freezesQuery.isError ? (
        <ErrorState
          message={(freezesQuery.error as Error)?.message ?? "Failed to fetch freezes"}
          onRetry={() => void freezesQuery.refetch()}
        />
      ) : (
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(r) => r.row_id}
          externalSearch={q}
          onExternalSearchChange={(val) => setFilterParam("q", val)}
          searchPlaceholder="Search account ID, freeze ID, document ID, or case..."
          searchFilter={(r, query) =>
            r.account_id.toLowerCase().includes(query) ||
            r.freeze_id.toLowerCase().includes(query) ||
            r.basis_doc_id.toLowerCase().includes(query) ||
            (r.city_case_id ?? r.case_uid).toLowerCase().includes(query)
          }
          emptyTitle="No freezes found"
          emptyDescription="No freezes or freeze requests match your bank and filter criteria in this run."
          filters={
            <select
              aria-label="Filter by freeze status"
              value={stateFilter}
              onChange={(e) => setFilterParam("state", e.target.value)}
              className="rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1.5 text-xs font-medium text-[#111827]"
            >
              <option value="all">All freeze statuses</option>
              <option value="REQUESTED">Requested</option>
              <option value="TEMPORARY">Temporary</option>
              <option value="CONFIRMED">Confirmed</option>
              <option value="RELEASED">Released</option>
              <option value="REJECTED">Rejected</option>
              <option value="UNKNOWN">Unknown (no bank answer)</option>
              <option value="LAPSED">Lapsed</option>
            </select>
          }
        />
      )}
    </AppShell>
  );
}
