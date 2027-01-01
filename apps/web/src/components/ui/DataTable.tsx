import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { EmptyState, Skeleton } from "./FeedbackStates";

export interface DataColumn<T> {
  key: string;
  label: string;
  align?: "left" | "right";
  sortValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
  className?: string;
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  searchPlaceholder = "Search...",
  searchFilter,
  filters,
  initialSortKey,
  initialSortDir = "desc",
  pageSize = 15,
  loading = false,
  emptyTitle = "No records found",
  emptyDescription,
  externalSearch,
  onExternalSearchChange,
}: {
  rows: T[];
  columns: DataColumn<T>[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  searchPlaceholder?: string;
  searchFilter?: (row: T, query: string) => boolean;
  filters?: React.ReactNode;
  initialSortKey?: string;
  initialSortDir?: "asc" | "desc";
  pageSize?: number;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  externalSearch?: string;
  onExternalSearchChange?: (q: string) => void;
}) {
  const [localSearch, setLocalSearch] = useState(externalSearch ?? "");
  const lastCommittedRef = useRef(externalSearch ?? "");
  const [sortKey, setSortKey] = useState<string | null>(initialSortKey ?? null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">(initialSortDir);
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (externalSearch === undefined) return;
    if (externalSearch !== lastCommittedRef.current) {
      lastCommittedRef.current = externalSearch;
      setLocalSearch(externalSearch);
    }
  }, [externalSearch]);

  useEffect(() => {
    if (!onExternalSearchChange) return;
    if (localSearch === lastCommittedRef.current) return;
    const t = window.setTimeout(() => {
      lastCommittedRef.current = localSearch;
      onExternalSearchChange(localSearch);
    }, 120);
    return () => window.clearTimeout(t);
  }, [localSearch, onExternalSearchChange]);

  const search = localSearch;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !searchFilter) return rows;
    return rows.filter((row) => searchFilter(row, q));
  }, [rows, search, searchFilter]);

  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sortValue) return filtered;
    const getVal = col.sortValue;
    return [...filtered].sort((a, b) => {
      const av = getVal(a);
      const bv = getVal(b);
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv));
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [filtered, columns, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paged = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sorted.slice(start, start + pageSize);
  }, [sorted, safePage, pageSize]);

  const toggleSort = (key: string) => {
    setPage(1);
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  return (
    <div className="space-y-3">
      {(searchFilter || filters) && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {searchFilter && (
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#5B6576]" />
              <input
                id="table-search-input"
                name="tableSearch"
                type="search"
                value={localSearch}
                onChange={(e) => {
                  setLocalSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={searchPlaceholder}
                className="w-full rounded-md border border-[#E3E7ED] bg-white pl-9 pr-3 py-1.5 text-sm text-[#111827] placeholder:text-[#5B6576] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          )}
          {filters && <div className="flex flex-wrap items-center gap-2">{filters}</div>}
        </div>
      )}

      {loading ? (
        <div className="rounded-lg border border-[#E3E7ED] bg-white p-4 space-y-2.5">
          {[1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      ) : paged.length === 0 ? (
        <EmptyState title={emptyTitle} description={emptyDescription} />
      ) : (
        <div className="overflow-hidden rounded-lg border border-[#E3E7ED] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#E3E7ED] bg-[#F7F8FA]">
                  {columns.map((col) => {
                    const sortable = Boolean(col.sortValue);
                    const active = sortKey === col.key;
                    return (
                      <th
                        key={col.key}
                        className={`px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-[#5B6576] whitespace-nowrap ${
                          col.align === "right" ? "text-right" : "text-left"
                        }`}
                      >
                        {sortable ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(col.key)}
                            className={`inline-flex items-center gap-1 hover:text-[#111827] cursor-pointer ${
                              col.align === "right" ? "flex-row-reverse" : ""
                            }`}
                          >
                            <span>{col.label}</span>
                            {active ? (
                              sortDir === "asc" ? (
                                <ArrowUp className="h-3 w-3 text-[#1D4ED8]" />
                              ) : (
                                <ArrowDown className="h-3 w-3 text-[#1D4ED8]" />
                              )
                            ) : null}
                          </button>
                        ) : (
                          col.label
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E7ED]">
                {paged.map((row) => (
                  <tr
                    key={rowKey(row)}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={
                      onRowClick
                        ? "hover:bg-[#F7F8FA] cursor-pointer transition-colors"
                        : "hover:bg-[#F7F8FA]/60"
                    }
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={`px-3.5 py-2.5 align-middle ${
                          col.align === "right" ? "text-right" : "text-left"
                        } ${col.className ?? ""}`}
                      >
                        {col.render(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {sorted.length > pageSize && (
            <div className="flex items-center justify-between border-t border-[#E3E7ED] bg-[#F7F8FA] px-4 py-2 text-xs text-[#5B6576]">
              <span className="tabular-nums">
                Showing {(safePage - 1) * pageSize + 1}–
                {Math.min(safePage * pageSize, sorted.length)} of {sorted.length}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded border border-[#E3E7ED] bg-white px-2 py-1 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Prev
                </button>
                <span className="px-2 tabular-nums">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded border border-[#E3E7ED] bg-white px-2 py-1 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
