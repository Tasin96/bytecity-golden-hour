import React, { useEffect } from "react";
import { AlertTriangle, X } from "lucide-react";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "danger";
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "primary",
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const confirmStyle =
    tone === "danger"
      ? "bg-[#B91C1C] hover:bg-[#991B1B] text-white"
      : "bg-[#1D4ED8] hover:bg-[#1E40AF] text-white";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md rounded-lg border border-[#E3E7ED] bg-white shadow-lg">
        <div className="flex items-start justify-between gap-3 border-b border-[#E3E7ED] px-5 py-4">
          <div className="flex items-center gap-2.5">
            {tone === "danger" && <AlertTriangle className="h-5 w-5 text-[#B91C1C] shrink-0" />}
            <h3 id="confirm-dialog-title" className="text-base font-semibold text-[#111827]">
              {title}
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded p-1 text-[#5B6576] hover:bg-[#F7F8FA] hover:text-[#111827]"
            aria-label="Close confirmation dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 py-4 text-sm text-[#5B6576] leading-relaxed">{description}</div>

        <div className="flex items-center justify-end gap-2 border-t border-[#E3E7ED] px-5 py-3 bg-[#F7F8FA] rounded-b-lg">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-md border border-[#E3E7ED] bg-white px-3.5 py-1.5 text-sm font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`rounded-md px-3.5 py-1.5 text-sm font-medium disabled:opacity-50 ${confirmStyle}`}
          >
            {busy ? "Working..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
