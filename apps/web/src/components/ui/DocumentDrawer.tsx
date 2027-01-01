import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ExternalLink, FileText, ShieldAlert, X } from "lucide-react";
import { portalApi } from "../../api/client";
import type { BankDocumentItem } from "../../types/portal";
import { BankTag } from "./BankTag";

interface DocumentDrawerContextValue {
  openDocument: (docId: string, runUid?: string) => void;
  closeDocument: () => void;
}

const DocumentDrawerContext = createContext<DocumentDrawerContextValue | null>(null);

export function DocumentDrawerProvider({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = useState<{ docId: string; runUid?: string } | null>(null);
  const [viewMode, setViewMode] = useState<"text" | "pdf">("text");

  const openDocument = useCallback((docId: string, runUid?: string) => {
    setTarget({ docId, runUid });
    setViewMode("text");
  }, []);

  const closeDocument = useCallback(() => {
    setTarget(null);
  }, []);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDocument();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [target, closeDocument]);

  const docsQuery = useQuery({
    queryKey: ["documents", target?.runUid ?? "global"],
    queryFn: () => portalApi.getDocuments(target?.runUid),
    enabled: Boolean(target),
    staleTime: 30_000,
  });

  const doc: BankDocumentItem | undefined = docsQuery.data?.documents.find(
    (d) => d.doc_id === target?.docId
  );

  return (
    <DocumentDrawerContext.Provider value={{ openDocument, closeDocument }}>
      {children}
      {target && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/35">
          <div className="relative flex h-full w-full max-w-2xl flex-col border-l border-[#E3E7ED] bg-white shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-[#E3E7ED] px-5 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded px-2 py-0.5">
                    {target.docId}
                  </span>
                  {doc && <BankTag bankId={doc.issuer} />}
                  {doc && !doc.is_authorized_issuer && (
                    <span className="inline-flex items-center gap-1 rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-xs font-medium text-[#B91C1C]">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      Unauthorized issuer
                    </span>
                  )}
                  {doc && (doc.withdrawn_by_doc_id || doc.replaced_by_doc_id) && (
                    <span className="inline-flex items-center rounded border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-xs font-medium text-[#B45309]">
                      Replaced by {doc.withdrawn_by_doc_id ?? doc.replaced_by_doc_id}
                    </span>
                  )}
                </div>
                <h2 className="mt-1.5 text-base font-semibold text-[#111827] leading-snug">
                  {doc?.title ?? (docsQuery.isLoading ? "Loading rule document..." : "Rule Document")}
                </h2>
                {doc && (
                  <p className="mt-1 text-xs text-[#5B6576]">
                    Issued: {doc.issued_date ?? "—"} · Effective: {doc.effective_date ?? "—"}
                    {doc.replaces_doc_id ? ` · Replaces ${doc.replaces_doc_id}` : ""}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={closeDocument}
                className="rounded p-1.5 text-[#5B6576] hover:bg-[#F7F8FA] hover:text-[#111827]"
                aria-label="Close document drawer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {doc && (
              <div className="flex items-center justify-between gap-3 border-b border-[#E3E7ED] bg-[#F7F8FA] px-5 py-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setViewMode("text")}
                    className={`rounded-md px-3 py-1 text-xs font-medium ${
                      viewMode === "text"
                        ? "bg-white text-[#111827] border border-[#E3E7ED]"
                        : "text-[#5B6576] hover:text-[#111827]"
                    }`}
                  >
                    Extracted Text & Rules
                  </button>
                  {doc.has_pdf && (
                    <button
                      type="button"
                      onClick={() => setViewMode("pdf")}
                      className={`rounded-md px-3 py-1 text-xs font-medium ${
                        viewMode === "pdf"
                          ? "bg-white text-[#111827] border border-[#E3E7ED]"
                          : "text-[#5B6576] hover:text-[#111827]"
                      }`}
                    >
                      Original PDF
                    </button>
                  )}
                </div>
                {doc.has_pdf && (
                  <a
                    href={`/api/documents/${encodeURIComponent(doc.doc_id)}/pdf`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline"
                  >
                    <span>Open PDF tab</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-5">
              {docsQuery.isLoading ? (
                <div className="text-sm text-[#5B6576]">Loading document content...</div>
              ) : !doc ? (
                <div className="rounded-lg border border-[#E3E7ED] bg-[#F7F8FA] p-4 text-sm text-[#5B6576]">
                  Document <span className="font-mono font-semibold">{target.docId}</span> is restricted to another bank or not present in this environment.
                </div>
              ) : viewMode === "pdf" && doc.has_pdf ? (
                <iframe
                  title={`PDF ${doc.doc_id}`}
                  src={`/api/documents/${encodeURIComponent(doc.doc_id)}/pdf`}
                  className="h-full min-h-[540px] w-full rounded border border-[#E3E7ED]"
                />
              ) : (
                <div className="space-y-4">
                  <div className="rounded-lg border border-[#E3E7ED] bg-[#F7F8FA] p-4">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#5B6576] mb-2">
                      <FileText className="h-3.5 w-3.5" />
                      <span>Document Content ({doc.format})</span>
                    </div>
                    <pre className="whitespace-pre-wrap break-words font-bangla text-sm leading-relaxed text-[#111827]">
                      {doc.extracted_text || doc.body_text || "No text available."}
                    </pre>
                  </div>

                  {Array.isArray(doc.cards) && doc.cards.length > 0 && (
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-[#5B6576] mb-2">
                        Compiled Rule Cards ({doc.cards.length})
                      </h3>
                      <div className="space-y-2">
                        {doc.cards.map((card, i) => (
                          <pre
                            key={i}
                            className="overflow-x-auto rounded-lg border border-[#E3E7ED] bg-white p-3 font-mono text-xs text-[#111827]"
                          >
                            {JSON.stringify(card, null, 2)}
                          </pre>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </DocumentDrawerContext.Provider>
  );
}

export function useDocumentDrawer() {
  const ctx = useContext(DocumentDrawerContext);
  if (!ctx) throw new Error("useDocumentDrawer must be used inside DocumentDrawerProvider");
  return ctx;
}

export function DocumentLink({
  docId,
  runUid,
}: {
  docId: string | null | undefined;
  runUid?: string;
}) {
  const { openDocument } = useDocumentDrawer();
  if (!docId || docId === "—") return <span className="text-xs text-[#5B6576]">—</span>;

  return (
    <button
      type="button"
      onClick={() => openDocument(docId, runUid)}
      className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 font-mono text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] cursor-pointer"
      title={`Inspect rule document ${docId}`}
    >
      <BookOpen className="h-3 w-3 shrink-0" />
      <span>{docId}</span>
    </button>
  );
}
