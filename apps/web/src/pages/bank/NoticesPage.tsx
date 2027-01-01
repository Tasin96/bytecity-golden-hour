import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Info, Pencil, Plus, Trash2 } from "lucide-react";
import { ApiError, portalApi } from "../../api/client";
import { AppShell } from "../../components/layout/AppShell";
import { BankTag } from "../../components/ui/BankTag";
import { CityTime } from "../../components/ui/CityTime";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { EmptyState, ErrorState, PageSkeleton } from "../../components/ui/FeedbackStates";
import { useToast } from "../../components/ui/Toast";
import { useAuth } from "../../context/AuthContext";
import type { BankId, BankNoticeItem } from "../../types/portal";

const BANKS: BankId[] = ["BCB", "DOEL", "NEON", "OHB", "SKY"];

export function NoticesPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [selectedBank, setSelectedBank] = useState<BankId>(user?.bankId ?? "BCB");
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const [editing, setEditing] = useState<BankNoticeItem | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  const [confirmReplace, setConfirmReplace] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<BankNoticeItem | null>(null);

  const noticesQuery = useQuery({
    queryKey: ["notices"],
    queryFn: () => portalApi.getNotices(),
    refetchInterval: 5000,
  });

  const createMutation = useMutation({
    mutationFn: (payload: { bankId: BankId; title: string; body: string }) =>
      portalApi.createNotice(payload),
    onSuccess: () => {
      pushToast("success", "Notice published", "Customer Q&A will reflect this immediately.");
      setNewTitle("");
      setNewBody("");
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ["notices"] });
    },
    onError: (err: Error) => {
      if (err instanceof ApiError) {
        setFormError(err.message);
      } else {
        setFormError("Unable to publish notice.");
      }
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      noticeId,
      payload,
    }: {
      noticeId: string;
      payload: { active?: boolean; title?: string; body?: string };
    }) => portalApi.updateNotice(noticeId, payload),
    onSuccess: () => {
      pushToast("success", "Notice updated");
      setEditing(null);
      setConfirmReplace(false);
      setEditError(null);
      void queryClient.invalidateQueries({ queryKey: ["notices"] });
    },
    onError: (err: Error) => {
      setConfirmReplace(false);
      if (err instanceof ApiError) {
        setEditError(err.message);
        pushToast("error", "Guardrail blocked update", err.message);
      } else {
        pushToast("error", "Update failed", err.message);
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (noticeId: string) => portalApi.deleteNotice(noticeId),
    onSuccess: () => {
      pushToast("success", "Notice removed");
      setConfirmDelete(null);
      void queryClient.invalidateQueries({ queryKey: ["notices"] });
    },
    onError: (err: Error) => {
      pushToast("error", "Delete failed", err.message);
      setConfirmDelete(null);
    },
  });

  const notices = noticesQuery.data?.notices ?? [];
  const effectiveBankId = user?.role === "admin" ? selectedBank : user?.bankId ?? "BCB";

  return (
    <AppShell
      title="Bank Notices"
      subtitle="Live customer advisories for Q&A replies — changes take effect without redeploy"
    >
      <div className="space-y-5">
        {/* Required helper banner */}
        <div className="flex items-start gap-2.5 rounded-lg border border-[#BAE6FD] bg-[#F0F9FF] px-4 py-3 text-sm text-[#0369A1]">
          <Info className="h-4 w-4 shrink-0 mt-0.5" />
          <span>Notices help answer customer questions. They can never allow a freeze.</span>
        </div>

        {/* Add Notice Form */}
        <section className="rounded-lg border border-[#E3E7ED] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#111827]">Publish New Notice</h2>

          {formError && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setFormError(null);
              createMutation.mutate({
                bankId: effectiveBankId,
                title: newTitle.trim(),
                body: newBody.trim(),
              });
            }}
            className="mt-3 space-y-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              {user?.role === "admin" && (
                <div>
                  <label className="block text-xs font-medium text-[#111827] mb-1">Bank</label>
                  <select
                    value={selectedBank}
                    onChange={(e) => setSelectedBank(e.target.value as BankId)}
                    className="w-full rounded-md border border-[#E3E7ED] bg-white px-3 py-2 text-sm text-[#111827]"
                  >
                    {BANKS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className={user?.role === "admin" ? "md:col-span-3" : "md:col-span-4"}>
                <label htmlFor="notice-title" className="block text-xs font-medium text-[#111827] mb-1">
                  Title
                </label>
                <input
                  id="notice-title"
                  type="text"
                  required
                  minLength={2}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Eid / Holiday Branch Hours"
                  className="w-full rounded-md border border-[#E3E7ED] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="notice-body" className="block text-xs font-medium text-[#111827] mb-1">
                Notice text (Bangla or English supported)
              </label>
              <textarea
                id="notice-body"
                rows={3}
                required
                minLength={5}
                value={newBody}
                onChange={(e) => setNewBody(e.target.value)}
                placeholder="e.g. Sunday to Thursday 10:00 AM – 4:00 PM. Scheduled maintenance tonight 2:00–3:00 AM."
                className="w-full rounded-md border border-[#E3E7ED] bg-white px-3 py-2 font-bangla text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>{createMutation.isPending ? "Publishing..." : "Add Notice"}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Notices List */}
        {noticesQuery.isLoading ? (
          <PageSkeleton />
        ) : noticesQuery.isError ? (
          <ErrorState
            message={(noticesQuery.error as Error)?.message ?? "Failed to load notices"}
            onRetry={() => void noticesQuery.refetch()}
          />
        ) : notices.length === 0 ? (
          <EmptyState
            title="No notices published yet"
            description="Add an operational advisory above so customer Q&A replies stay accurate."
          />
        ) : (
          <div className="space-y-3">
            {notices.map((n) => {
              const isEditing = editing?.notice_id === n.notice_id;
              return (
                <div
                  key={n.notice_id}
                  className={`rounded-lg border bg-white p-4 ${
                    n.active ? "border-[#E3E7ED]" : "border-[#E3E7ED] opacity-70"
                  }`}
                >
                  {isEditing ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#1D4ED8]">
                          Replace / Edit Notice
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(null);
                            setEditError(null);
                          }}
                          className="text-xs text-[#5B6576] hover:text-[#111827]"
                        >
                          Cancel
                        </button>
                      </div>
                      {editError && (
                        <div className="rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                          {editError}
                        </div>
                      )}
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full rounded-md border border-[#E3E7ED] px-3 py-1.5 text-sm"
                      />
                      <textarea
                        rows={3}
                        value={editBody}
                        onChange={(e) => setEditBody(e.target.value)}
                        className="w-full rounded-md border border-[#E3E7ED] px-3 py-2 font-bangla text-sm"
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => setConfirmReplace(true)}
                          className="rounded-md bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] cursor-pointer"
                        >
                          Save Replacement
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <BankTag bankId={n.bank_id} />
                          <h3 className="text-sm font-semibold text-[#111827]">{n.title}</h3>
                          <span
                            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
                              n.active
                                ? "bg-[#F0FDF4] text-[#15803D]"
                                : "bg-[#F7F8FA] text-[#5B6576]"
                            }`}
                          >
                            {n.active && <CheckCircle2 className="h-3 w-3" />}
                            {n.active ? "Active" : "Paused"}
                          </span>
                        </div>
                        <p className="font-bangla text-sm text-[#111827] whitespace-pre-wrap">
                          {n.body}
                        </p>
                        <p className="text-xs text-[#5B6576]">
                          Updated <CityTime cityIso={n.updated_at} includeDate />
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            updateMutation.mutate({
                              noticeId: n.notice_id,
                              payload: { active: !n.active },
                            })
                          }
                          className="rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] cursor-pointer"
                        >
                          {n.active ? "Pause" : "Activate"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(n);
                            setEditTitle(n.title);
                            setEditBody(n.body);
                            setEditError(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" />
                          Replace
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(n)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEE2E2] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                          Remove
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmReplace && Boolean(editing)}
        title="Replace this notice?"
        description="Customer Q&A responses will immediately use the updated notice wording without restarting the server."
        confirmLabel="Confirm Replace"
        busy={updateMutation.isPending}
        onCancel={() => setConfirmReplace(false)}
        onConfirm={() => {
          if (!editing) return;
          updateMutation.mutate({
            noticeId: editing.notice_id,
            payload: { title: editTitle.trim(), body: editBody.trim() },
          });
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Remove bank notice?"
        description={`"${confirmDelete?.title ?? ""}" will be deleted permanently and no longer referenced in customer Q&A.`}
        confirmLabel="Remove Notice"
        tone="danger"
        busy={deleteMutation.isPending}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (!confirmDelete) return;
          deleteMutation.mutate(confirmDelete.notice_id);
        }}
      />
    </AppShell>
  );
}
