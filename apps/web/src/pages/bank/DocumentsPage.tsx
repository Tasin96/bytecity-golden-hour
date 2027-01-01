import React, { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, RefreshCw, ShieldAlert } from "lucide-react";
import { portalApi } from "../../api/client";
import { AppShell } from "../../components/layout/AppShell";
import { BankTag } from "../../components/ui/BankTag";
import { DataTable, type DataColumn } from "../../components/ui/DataTable";
import { DocumentLink, useDocumentDrawer } from "../../components/ui/DocumentDrawer";
import { ErrorState, PageSkeleton } from "../../components/ui/FeedbackStates";
import { useToast } from "../../components/ui/Toast";
import { useAuth } from "../../context/AuthContext";
import { useRun } from "../../context/RunContext";
import type { BankDocumentItem } from "../../types/portal";

export function DocumentsPage() {
  const { user } = useAuth();
  const { selectedRunUid } = useRun();
  const { openDocument } = useDocumentDrawer();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const q = searchParams.get("q") ?? "";
  const statusFilter = searchParams.get("state") ?? "all";
  const issuerFilter = searchParams.get("issuer") ?? "all";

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

  const docsQuery = useQuery({
    queryKey: ["documents", selectedRunUid ?? "global"],
    queryFn: () => portalApi.getDocuments(selectedRunUid ?? undefined),
  });

  const syncMutation = useMutation({
    mutationFn: () => portalApi.syncDocuments(),
    onSuccess: () => {
      pushToast("success", "Documents synced cleanly from Byte City");
      void queryClient.invalidateQueries({ queryKey: ["documents"] });
    },
    onError: (err: Error) => {
      pushToast("error", "Document sync failed", err.message);
    },
  });

  const issuers = useMemo(() => {
    const set = new Set<string>();
    for (const d of docsQuery.data?.documents ?? []) set.add(d.issuer);
    return Array.from(set).sort();
  }, [docsQuery.data]);

  const filtered = useMemo(() => {
    const all = docsQuery.data?.documents ?? [];
    return all.filter((d) => {
      const isReplaced = Boolean(d.withdrawn_by_doc_id || d.replaced_by_doc_id);
      if (statusFilter === "current" && isReplaced) return false;
      if (statusFilter === "replaced" && !isReplaced) return false;
      if (issuerFilter !== "all" && d.issuer !== issuerFilter) return false;
      return true;
    });
  }, [docsQuery.data, statusFilter, issuerFilter]);

  const columns: DataColumn<BankDocumentItem>[] = [
    {
      key: "doc_id",
      label: "Document ID",
      sortValue: (r) => r.doc_id,
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <DocumentLink docId={r.doc_id} runUid={selectedRunUid ?? undefined} />
          {!r.is_authorized_issuer && (
            <span
              title="Unofficial or unauthorized issuer — never used as rule basis"
              className="inline-flex items-center gap-0.5 rounded bg-[#FEF2F2] border border-[#FECACA] px-1.5 py-0.5 text-[10px] font-semibold text-[#B91C1C]"
            >
              <ShieldAlert className="h-3 w-3" />
              Unauthorized
            </span>
          )}
        </div>
      ),
    },
    {
      key: "issuer",
      label: "Issuer",
      sortValue: (r) => r.issuer,
      render: (r) => <BankTag bankId={r.issuer} />,
    },
    {
      key: "title",
      label: "Title",
      sortValue: (r) => r.title,
      render: (r) => (
        <div className="max-w-md">
          <div className="text-sm font-medium text-[#111827] truncate">{r.title}</div>
          <div className="text-[11px] text-[#5B6576]">
            {r.format} · {Array.isArray(r.cards) ? r.cards.length : 0} rule card(s)
          </div>
        </div>
      ),
    },
    {
      key: "dates",
      label: "Issued / Effective",
      sortValue: (r) => r.effective_date ?? r.issued_date ?? "",
      render: (r) => (
        <div className="text-xs text-[#5B6576] tabular-nums">
          <div>Eff: {r.effective_date ?? "—"}</div>
          <div className="text-[11px]">Iss: {r.issued_date ?? "—"}</div>
        </div>
      ),
    },
    {
      key: "state",
      label: "Status",
      sortValue: (r) => (r.withdrawn_by_doc_id || r.replaced_by_doc_id ? "replaced" : "current"),
      render: (r) => {
        const rep = r.withdrawn_by_doc_id ?? r.replaced_by_doc_id;
        return rep ? (
          <span className="inline-flex items-center gap-1 rounded border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-xs font-medium text-[#B45309]">
            Replaced by {rep}
          </span>
        ) : (
          <span className="inline-flex items-center rounded border border-[#BBF7D0] bg-[#F0FDF4] px-2 py-0.5 text-xs font-medium text-[#15803D]">
            Current
          </span>
        );
      },
    },
    {
      key: "open",
      label: "Viewer",
      align: "right",
      render: (r) => (
        <button
          type="button"
          onClick={() => openDocument(r.doc_id, selectedRunUid ?? undefined)}
          className="inline-flex items-center gap-1 rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] cursor-pointer"
        >
          <BookOpen className="h-3.5 w-3.5 text-[#1D4ED8]" />
          {r.has_pdf ? "Text / PDF" : "Read Text"}
        </button>
      ),
    },
  ];

  return (
    <AppShell
      title="Rule Documents"
      subtitle="Read-only searchable regulatory & bank rule library with extracted text and original PDFs"
    >
      {docsQuery.isLoading ? (
        <PageSkeleton />
      ) : docsQuery.isError ? (
        <ErrorState
          message={(docsQuery.error as Error)?.message ?? "Failed to fetch documents"}
          onRetry={() => void docsQuery.refetch()}
        />
      ) : (
        <DataTable
          rows={filtered}
          columns={columns}
          rowKey={(r) => r.doc_id}
          externalSearch={q}
          onExternalSearchChange={(val) => setFilterParam("q", val)}
          searchPlaceholder="Search doc ID, title, or rule text..."
          searchFilter={(r, query) =>
            r.doc_id.toLowerCase().includes(query) ||
            r.title.toLowerCase().includes(query) ||
            (r.extracted_text ?? "").toLowerCase().includes(query) ||
            (r.body_text ?? "").toLowerCase().includes(query)
          }
          pageSize={20}
          filters={
            <>
              <select
                aria-label="Filter by issuer"
                value={issuerFilter}
                onChange={(e) => setFilterParam("issuer", e.target.value)}
                className="rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1.5 text-xs font-medium text-[#111827]"
              >
                <option value="all">All issuers</option>
                {issuers.map((iss) => (
                  <option key={iss} value={iss}>
                    {iss}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by document status"
                value={statusFilter}
                onChange={(e) => setFilterParam("state", e.target.value)}
                className="rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1.5 text-xs font-medium text-[#111827]"
              >
                <option value="all">Current & Replaced</option>
                <option value="current">Current only</option>
                <option value="replaced">Replaced / Withdrawn</option>
              </select>
              {user?.role === "admin" && (
                <button
                  type="button"
                  disabled={syncMutation.isPending}
                  onClick={() => syncMutation.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E3E7ED] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {syncMutation.isPending ? "Syncing..." : "Sync City Rules"}
                </button>
              )}
            </>
          }
        />
      )}
    </AppShell>
  );
}
