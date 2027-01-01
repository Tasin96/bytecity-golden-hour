import React from "react";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  HelpCircle,
  Hourglass,
  Lock,
  PauseCircle,
  Search,
  Send,
  ShieldCheck,
  Unlock,
  XCircle,
} from "lucide-react";

type Tone = "success" | "warning" | "danger" | "info" | "neutral";

const TONE_CLASS: Record<Tone, string> = {
  success: "bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]",
  warning: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
  danger: "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]",
  info: "bg-[#F0F9FF] text-[#0369A1] border-[#BAE6FD]",
  neutral: "bg-[#F7F8FA] text-[#5B6576] border-[#E3E7ED]",
};

function BadgePill({
  icon: Icon,
  label,
  tone,
  title,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  tone: Tone;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${TONE_CLASS[tone]}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

/**
 * Case status mapping based directly on backend statuses:
 * open -> Investigating / Open
 * awaiting_info -> Waiting for caller
 * awaiting_action -> Action pending
 * closed -> Closed
 */
export function CaseStatusBadge({ status }: { status: string }) {
  switch (status) {
    case "open":
      return <BadgePill icon={Search} label="Investigating" tone="info" />;
    case "awaiting_info":
      return <BadgePill icon={Hourglass} label="Waiting for caller" tone="warning" />;
    case "awaiting_action":
      return <BadgePill icon={Send} label="Action pending" tone="info" />;
    case "closed":
      return <BadgePill icon={CheckCircle2} label="Closed" tone="neutral" />;
    default:
      return <BadgePill icon={Clock} label={status} tone="neutral" />;
  }
}

export function CaseOutcomeBadge({ outcome }: { outcome: string | null | undefined }) {
  if (!outcome) return null;
  switch (outcome) {
    case "RECOVERED":
      return <BadgePill icon={ShieldCheck} label="Recovered" tone="success" />;
    case "PARTIAL":
      return <BadgePill icon={CheckCircle2} label="Partial" tone="warning" />;
    case "LOST":
      return <BadgePill icon={XCircle} label="Lost" tone="danger" />;
    case "REJECTED":
      return <BadgePill icon={Ban} label="Rejected" tone="neutral" />;
    case "DUPLICATE":
      return <BadgePill icon={AlertCircle} label="Duplicate" tone="neutral" />;
    case "RELEASED":
      return <BadgePill icon={Unlock} label="Released" tone="info" />;
    case "RELEASE_REFUSED":
      return <BadgePill icon={Lock} label="Release refused" tone="warning" />;
    default:
      return <BadgePill icon={AlertCircle} label={outcome} tone="neutral" />;
  }
}

/**
 * Freeze states mapped strictly from Section 6:
 * Requested, Temporary, Confirmed, Released, Rejected, Unknown (+ Lapsed).
 */
export function FreezeStatusBadge({
  state,
  reason,
}: {
  state: string;
  reason?: string | null;
}) {
  switch (state.toUpperCase()) {
    case "REQUESTED":
    case "STARTING":
      return <BadgePill icon={Send} label="Requested" tone="info" />;
    case "TEMPORARY":
      return <BadgePill icon={Clock} label="Temporary" tone="warning" title={reason ?? undefined} />;
    case "CONFIRMED":
    case "PERMANENT":
    case "ACTIVE":
      return <BadgePill icon={ShieldCheck} label="Confirmed" tone="success" title={reason ?? undefined} />;
    case "RELEASED":
      return <BadgePill icon={Unlock} label="Released" tone="info" />;
    case "REJECTED":
    case "FAILED":
      return (
        <BadgePill
          icon={XCircle}
          label={reason ? `Rejected (${reason})` : "Rejected"}
          tone="danger"
          title={reason ?? undefined}
        />
      );
    case "UNKNOWN":
      return (
        <BadgePill
          icon={HelpCircle}
          label="Unknown"
          tone="warning"
          title={reason ?? "No answer from bank (timeout)"}
        />
      );
    case "LAPSED":
      return <BadgePill icon={AlertCircle} label="Lapsed" tone="neutral" />;
    default:
      return <BadgePill icon={Clock} label={state} tone="neutral" />;
  }
}

export function BankPortalStatusBadge({ status }: { status: string }) {
  switch (status) {
    case "approved":
      return <BadgePill icon={CheckCircle2} label="Active" tone="success" />;
    case "pending":
      return <BadgePill icon={Hourglass} label="Pending" tone="warning" />;
    case "suspended":
      return <BadgePill icon={PauseCircle} label="Suspended" tone="danger" />;
    default:
      return <BadgePill icon={AlertCircle} label={status} tone="neutral" />;
  }
}
