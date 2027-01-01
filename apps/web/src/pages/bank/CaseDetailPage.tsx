import React, { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  Coins,
  FileText,
  GitBranch,
  HelpCircle,
  Lock,
  MessageSquare,
  Shield,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { ApiError, portalApi } from "../../api/client";
import { MoneyMapFlow } from "../../components/cases/MoneyMapFlow";
import { AppShell } from "../../components/layout/AppShell";
import { BankTag } from "../../components/ui/BankTag";
import { CityTime, ExpiryCountdown } from "../../components/ui/CityTime";
import { ConfidenceMeter } from "../../components/ui/ConfidenceMeter";
import { DocumentLink } from "../../components/ui/DocumentDrawer";
import { EvidenceChip } from "../../components/ui/EvidenceChip";
import { ErrorState, ForbiddenState, PageSkeleton } from "../../components/ui/FeedbackStates";
import { formatUsd, MoneyText } from "../../components/ui/MoneyText";
import { CaseOutcomeBadge, CaseStatusBadge, FreezeStatusBadge } from "../../components/ui/StatusBadge";
import { Timeline } from "../../components/ui/Timeline";
import { useToast } from "../../components/ui/Toast";
import { UnsureBadge, UrgencyBadge } from "../../components/ui/UrgencyBadge";
import { useAuth } from "../../context/AuthContext";
import { useRun } from "../../context/RunContext";
import type { BankId, CaseDecisionItem } from "../../types/portal";

type DetailTab = "overview" | "timeline" | "messages" | "map" | "llm";

export function CaseDetailPage({ mode }: { mode: "bank" | "admin" }) {
  const { caseUid } = useParams<{ caseUid: string }>();
  const { user } = useAuth();
  const { selectedRunUid } = useRun();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const rawTab = (searchParams.get("tab") as DetailTab | null) ?? "overview";
  const activeTab: DetailTab =
    rawTab === "llm" && user?.role !== "admin" ? "overview" : rawTab;

  const setTab = (tab: DetailTab) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("tab", tab);
        return next;
      },
      { replace: true }
    );
  };

  // Officer correction drawer state
  const [correctingDecision, setCorrectingDecision] = useState<CaseDecisionItem | null>(null);
  const [adjustment, setAdjustment] = useState<"up" | "down">("down");
  const [correctionReason, setCorrectionReason] = useState("");

  const detailQuery = useQuery({
    queryKey: ["caseDetail", caseUid],
    queryFn: () => portalApi.getCaseDetail(caseUid!),
    enabled: Boolean(caseUid),
    refetchInterval: 3000,
    retry: false,
  });

  const correctionMutation = useMutation({
    mutationFn: (payload: {
      decisionId: string;
      accountId: string;
      bankId: BankId;
      suggestedAdjustment: "up" | "down";
      reason: string;
    }) => portalApi.submitCorrection(caseUid!, payload),
    onSuccess: () => {
      pushToast("success", "Officer feedback recorded", "Will inform future similar cases.");
      setCorrectingDecision(null);
      setCorrectionReason("");
      void queryClient.invalidateQueries({ queryKey: ["caseDetail", caseUid] });
    },
    onError: (err: Error) => {
      pushToast("error", "Could not save correction", err.message);
    },
  });

  const backPath =
    mode === "admin"
      ? `/admin/cases${selectedRunUid ? `?run=${encodeURIComponent(selectedRunUid)}` : ""}`
      : `/bank${selectedRunUid ? `?run=${encodeURIComponent(selectedRunUid)}` : ""}`;

  const d = detailQuery.data;

  return (
    <AppShell
      title={
        d
          ? `Case ${d.meta.cityCaseId ?? d.case.caseUid.slice(0, 8)}`
          : "Case Detail"
      }
      subtitle={
        d
          ? `Run ${d.meta.cityRunId ?? d.meta.runUid.slice(0, 8)} · Originating bank ${d.case.originBankId}`
          : "Investigating case file"
      }
    >
      <div className="mb-4">
        <Link
          to={backPath}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6576] hover:text-[#111827]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to cases</span>
        </Link>
      </div>

      {detailQuery.isLoading ? (
        <PageSkeleton />
      ) : detailQuery.error instanceof ApiError && detailQuery.error.status === 403 ? (
        <ForbiddenState
          title="Restricted to participating bank"
          message={detailQuery.error.message}
        />
      ) : detailQuery.isError || !d ? (
        <ErrorState
          title="Case unavailable"
          message={(detailQuery.error as Error)?.message ?? "Case not found"}
          onRetry={() => void detailQuery.refetch()}
        />
      ) : (
        <div className="space-y-5">
          {/* Header Card */}
          <section className="rounded-lg border border-[#E3E7ED] bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-base font-semibold text-[#111827]">
                    {d.meta.cityCaseId ?? d.case.caseUid.slice(0, 8)}
                  </span>
                  <BankTag bankId={d.case.originBankId} showName />
                  <CaseStatusBadge status={d.case.status} />
                  <CaseOutcomeBadge outcome={d.case.outcome} />
                  <UrgencyBadge urgent={d.case.urgent} />
                  <UnsureBadge unsure={d.case.unsure} />
                </div>

                <div className="flex items-center gap-4 text-xs text-[#5B6576] flex-wrap">
                  <span>
                    Opened: <CityTime cityIso={d.meta.createdAt} includeDate />
                  </span>
                  <span>
                    Updated: <CityTime cityIso={d.meta.updatedAt} includeDate />
                  </span>
                  <ConfidenceMeter tier={d.meta.caseConfidence} compact />
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Coins className="h-3.5 w-3.5 text-[#B7791F]" />
                    LLM cost: <strong className="text-[#111827]">{formatUsd(d.case.totalLlmCostUsd)}</strong>
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4 rounded-md border border-[#E3E7ED] bg-[#F7F8FA] px-4 py-2.5 text-right">
                <div>
                  <div className="text-[11px] text-[#5B6576]">Reported</div>
                  <MoneyText amount={d.meta.reportedAmount} className="text-sm font-semibold text-[#111827]" />
                </div>
                <div>
                  <div className="text-[11px] text-[#5B6576]">Traced</div>
                  <MoneyText amount={d.meta.tracedAmount} className="text-sm font-semibold text-[#1D4ED8]" />
                </div>
                <div>
                  <div className="text-[11px] text-[#5B6576]">Frozen (Perm)</div>
                  <MoneyText amount={d.meta.frozenAmount} className="text-sm font-semibold text-[#15803D]" />
                  {d.meta.tempFrozenAmount > 0 && (
                    <div className="text-[10px] text-[#B45309] tabular-nums">
                      +<MoneyText amount={d.meta.tempFrozenAmount} /> temp
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* 30-second plain-language summary */}
            <div className="mt-4 rounded-md border border-[#E3E7ED] bg-[#F7F8FA] px-4 py-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6576]">
                Summary
              </div>
              <p className="mt-1 text-sm text-[#111827] leading-relaxed font-bangla">
                {d.meta.summary}
              </p>
            </div>
          </section>

          {/* Linked Cases bar */}
          {d.linkedCases.length > 0 && (
            <section className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/60 px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#1D4ED8] mb-2">
                <GitBranch className="h-4 w-4" />
                <span>Linked Cases Sharing Criminal Accounts ({d.linkedCases.length})</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {d.linkedCases.map((lk) => {
                  const base = mode === "admin" ? "/admin/cases" : "/bank/cases";
                  const suffix = selectedRunUid ? `?run=${encodeURIComponent(selectedRunUid)}` : "";
                  return (
                    <button
                      key={`${lk.linked_case_uid}-${lk.shared_account_id}`}
                      type="button"
                      onClick={() => navigate(`${base}/${lk.linked_case_uid}${suffix}`)}
                      className="inline-flex items-center gap-2 rounded-md border border-[#BFDBFE] bg-white px-3 py-1.5 text-xs hover:border-[#1D4ED8] cursor-pointer"
                    >
                      <span className="font-mono font-semibold text-[#1D4ED8]">
                        {lk.city_case_id ?? lk.linked_case_uid.slice(0, 8)}
                      </span>
                      <BankTag bankId={lk.origin_bank_id} />
                      <span className="font-mono text-[#5B6576]">via {lk.shared_account_id}</span>
                      {lk.outcome && <CaseOutcomeBadge outcome={lk.outcome} />}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Tab Navigation */}
          <div className="border-b border-[#E3E7ED] flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: "overview", label: `Decisions & Freezes (${d.decisions.length})` },
                { id: "timeline", label: `Timeline (${d.timeline.length})` },
                { id: "messages", label: `Messages & Files (${d.messages.length})` },
                { id: "map", label: `Money Map (${d.case.accounts.length} accts)` },
                ...(user?.role === "admin"
                  ? [{ id: "llm" as DetailTab, label: `LLM Calls (${d.llmCalls.length})` }]
                  : []),
              ] as Array<{ id: DetailTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap cursor-pointer ${
                  activeTab === t.id
                    ? "border-[#1D4ED8] text-[#1D4ED8]"
                    : "border-transparent text-[#5B6576] hover:text-[#111827]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Tab 1: Freezes, Decisions, Unknowns & Corrections */}
          {activeTab === "overview" && (
            <div className="space-y-5">
              {/* Freezes on this case (Immediate view for officers & judges) */}
              <div className="space-y-2.5">
                <h2 className="text-sm font-semibold text-[#111827]">
                  Freezes ({d.freezes.length})
                </h2>
                {d.freezes.length === 0 && d.freezeRequests.length === 0 ? (
                  <div className="rounded-lg border border-[#E3E7ED] bg-white p-4 text-sm text-[#5B6576]">
                    No freezes issued for your bank on this case.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-[#E3E7ED] bg-white">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-[#E3E7ED] bg-[#F7F8FA] text-xs uppercase text-[#5B6576]">
                        <tr>
                          <th className="px-3.5 py-2.5">Freeze ID</th>
                          <th className="px-3.5 py-2.5">Account</th>
                          <th className="px-3.5 py-2.5 text-right">Amount</th>
                          <th className="px-3.5 py-2.5">Type</th>
                          <th className="px-3.5 py-2.5">Status</th>
                          <th className="px-3.5 py-2.5">Expiry</th>
                          <th className="px-3.5 py-2.5">Rule Doc</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E3E7ED]">
                        {d.freezes.map((f) => {
                          const state =
                            f.status === "STARTING"
                              ? "REQUESTED"
                              : f.status === "RELEASED"
                                ? "RELEASED"
                                : f.status === "LAPSED"
                                  ? "LAPSED"
                                  : f.kind === "PERMANENT"
                                    ? "CONFIRMED"
                                    : "TEMPORARY";
                          return (
                            <tr key={f.freeze_uid}>
                              <td className="px-3.5 py-2.5 font-mono text-xs font-medium">{f.city_freeze_id}</td>
                              <td className="px-3.5 py-2.5">
                                <div className="flex items-center gap-1.5">
                                  <BankTag bankId={f.bank_id} />
                                  <span className="font-mono text-xs">{f.account_id}</span>
                                </div>
                              </td>
                              <td className="px-3.5 py-2.5 text-right">
                                <MoneyText amount={f.amount} />
                              </td>
                              <td className="px-3.5 py-2.5 text-xs text-[#5B6576]">{f.kind}</td>
                              <td className="px-3.5 py-2.5">
                                <FreezeStatusBadge state={state} />
                              </td>
                              <td className="px-3.5 py-2.5">
                                <ExpiryCountdown confirmByIso={f.confirm_by} />
                              </td>
                              <td className="px-3.5 py-2.5">
                                <DocumentLink docId={f.basis_doc_id} runUid={d.meta.runUid} />
                              </td>
                            </tr>
                          );
                        })}
                        {d.freezeRequests
                          .filter((r) => ["pending", "submitted", "rejected", "unknown", "failed"].includes(r.status))
                          .map((r) => (
                            <tr key={r.action_uid}>
                              <td className="px-3.5 py-2.5 font-mono text-xs text-[#5B6576]">
                                {r.action_uid.slice(0, 8)}
                              </td>
                              <td className="px-3.5 py-2.5">
                                <div className="flex items-center gap-1.5">
                                  <BankTag bankId={r.bank_id} />
                                  <span className="font-mono text-xs">{r.account_id ?? "—"}</span>
                                </div>
                              </td>
                              <td className="px-3.5 py-2.5 text-right">
                                <MoneyText amount={r.amount} />
                              </td>
                              <td className="px-3.5 py-2.5 text-xs text-[#5B6576]">{r.action_type}</td>
                              <td className="px-3.5 py-2.5">
                                <FreezeStatusBadge
                                  state={r.status === "unknown" ? "UNKNOWN" : r.status === "rejected" || r.status === "failed" ? "REJECTED" : "REQUESTED"}
                                  reason={r.error_code}
                                />
                              </td>
                              <td className="px-3.5 py-2.5 text-xs text-[#5B6576]">—</td>
                              <td className="px-3.5 py-2.5">
                                <DocumentLink docId={r.basis} runUid={d.meta.runUid} />
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Decisions */}
              <div className="space-y-3">
                <h2 className="text-sm font-semibold text-[#111827]">
                  Account Decisions & Rule Basis ({d.decisions.length})
                </h2>

                {d.decisions.length === 0 ? (
                  <div className="rounded-lg border border-[#E3E7ED] bg-white p-5 text-sm text-[#5B6576]">
                    No account verdict decisions recorded yet.
                  </div>
                ) : (
                  d.decisions.map((dec) => {
                    const signalsFor = dec.reasons.filter((r) => r.weight > 0);
                    const signalsAgainst = dec.reasons.filter((r) => r.weight < 0);

                    return (
                      <div
                        key={dec.decision_id}
                        className="rounded-lg border border-[#E3E7ED] bg-white p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            {dec.bank_id && <BankTag bankId={dec.bank_id} />}
                            <span className="font-mono text-sm font-semibold text-[#111827]">
                              {dec.account_id ?? "—"}
                            </span>
                            <ConfidenceMeter
                              tier={dec.tier}
                              score={dec.score}
                              confidence={dec.confidence}
                            />
                          </div>
                          <div className="flex items-center gap-2">
                            {dec.doc_id && (
                              <DocumentLink docId={dec.doc_id} runUid={d.meta.runUid} />
                            )}
                            {!dec.restricted && dec.account_id && dec.bank_id && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCorrectingDecision(dec);
                                  setAdjustment(dec.tier === "Strong" ? "down" : "up");
                                  setCorrectionReason("");
                                }}
                                className="rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] cursor-pointer"
                              >
                                Mark decision as wrong
                              </button>
                            )}
                          </div>
                        </div>

                        {dec.restricted && dec.restrictedToBank ? (
                          <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#B45309] flex items-center gap-2">
                            <Lock className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              Restricted to {dec.restrictedToBank}: scoring reasons, rule documents, and evidence details belong to another bank.
                            </span>
                          </div>
                        ) : (
                          <>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <div className="rounded-md border border-[#BBF7D0] bg-[#F0FDF4]/60 p-3">
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#15803D] mb-1.5">
                                  Signals For Fraud ({signalsFor.length})
                                </div>
                                {signalsFor.length === 0 ? (
                                  <p className="text-xs text-[#5B6576]">None recorded.</p>
                                ) : (
                                  <ul className="space-y-1 text-xs text-[#111827]">
                                    {signalsFor.map((s, idx) => (
                                      <li key={idx} className="flex items-start justify-between gap-2">
                                        <span>{s.explanation}</span>
                                        <span className="font-mono font-semibold text-[#15803D] shrink-0">
                                          +{s.weight}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>

                              <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2]/60 p-3">
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#B91C1C] mb-1.5">
                                  Signals Against Fraud ({signalsAgainst.length})
                                </div>
                                {signalsAgainst.length === 0 ? (
                                  <p className="text-xs text-[#5B6576]">None recorded.</p>
                                ) : (
                                  <ul className="space-y-1 text-xs text-[#111827]">
                                    {signalsAgainst.map((s, idx) => (
                                      <li key={idx} className="flex items-start justify-between gap-2">
                                        <span>{s.explanation}</span>
                                        <span className="font-mono font-semibold text-[#B91C1C] shrink-0">
                                          {s.weight}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            </div>

                            {/* What the system was unsure about */}
                            {dec.unknowns.length > 0 && (
                              <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5">
                                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#B45309]">
                                  <HelpCircle className="h-3.5 w-3.5" />
                                  <span>What the system was unsure about</span>
                                </div>
                                <ul className="mt-1 list-disc pl-5 text-xs text-[#111827] space-y-0.5">
                                  {dec.unknowns.map((u, idx) => (
                                    <li key={idx}>{u}</li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {/* Evidence IDs & Applied Past Corrections */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[11px] text-[#5B6576]">Evidence:</span>
                                {dec.evidence_ids.length === 0 ? (
                                  <span className="text-xs text-[#5B6576]">—</span>
                                ) : (
                                  dec.evidence_ids.map((eid) => <EvidenceChip key={eid} id={eid} />)
                                )}
                              </div>
                              <span className="text-xs text-[#5B6576]">
                                Decided <CityTime cityIso={dec.city_time ?? dec.real_time} realIso={dec.real_time} />
                              </span>
                            </div>

                            {dec.applied_corrections.length > 0 && (
                              <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs">
                                <div className="font-semibold text-[#1D4ED8] mb-1">
                                  Applied Prior Officer Corrections ({dec.applied_corrections.length})
                                </div>
                                <ul className="space-y-1 text-[#111827]">
                                  {dec.applied_corrections.map((c) => (
                                    <li key={c.correction_id}>
                                      Adjusted <strong>{c.suggested_adjustment}</strong>: {c.reason}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Officer Correction inline card */}
              {correctingDecision && (
                <div className="rounded-lg border border-[#1D4ED8]/40 bg-white p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#111827]">
                      Mark decision wrong for {correctingDecision.account_id}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setCorrectingDecision(null)}
                      className="text-xs text-[#5B6576] hover:text-[#111827]"
                    >
                      Cancel
                    </button>
                  </div>
                  <p className="text-xs text-[#5B6576]">
                    Feedback trains verdict calibration on future similar cases. It does not change active bank freezes.
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={() => setAdjustment("down")}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                        adjustment === "down"
                          ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]"
                          : "border-[#E3E7ED] bg-white text-[#5B6576]"
                      }`}
                    >
                      <ThumbsDown className="h-3.5 w-3.5" />
                      Score too high (false positive)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdjustment("up")}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                        adjustment === "up"
                          ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]"
                          : "border-[#E3E7ED] bg-white text-[#5B6576]"
                      }`}
                    >
                      <ThumbsUp className="h-3.5 w-3.5" />
                      Score too low (missed fraud)
                    </button>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#111827] mb-1">
                      Reason (required)
                    </label>
                    <textarea
                      rows={2}
                      value={correctionReason}
                      onChange={(e) => setCorrectionReason(e.target.value)}
                      placeholder="Explain why the verdict was wrong so future cases apply this insight..."
                      className="w-full rounded-md border border-[#E3E7ED] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={correctionReason.trim().length < 3 || correctionMutation.isPending}
                      onClick={() => {
                        if (!correctingDecision.account_id || !correctingDecision.bank_id) return;
                        correctionMutation.mutate({
                          decisionId: correctingDecision.decision_id,
                          accountId: correctingDecision.account_id,
                          bankId: correctingDecision.bank_id,
                          suggestedAdjustment: adjustment,
                          reason: correctionReason.trim(),
                        });
                      }}
                      className="rounded-md bg-[#1D4ED8] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
                    >
                      {correctionMutation.isPending ? "Saving..." : "Submit Feedback"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Timeline */}
          {activeTab === "timeline" && <Timeline steps={d.timeline} />}

          {/* Tab 3: Messages & Attached Files */}
          {activeTab === "messages" && (
            <div className="space-y-4">
              {d.meta.filesRestrictedToBank && (
                <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-sm text-[#B45309] flex items-center gap-2">
                  <Lock className="h-4 w-4 shrink-0" />
                  <span>
                    Customer messages, replies, and uploaded attachments are restricted to{" "}
                    <strong>{d.meta.filesRestrictedToBank}</strong>.
                  </span>
                </div>
              )}

              {d.messages.map((m) => (
                <div key={m.city_message_id} className="rounded-lg border border-[#E3E7ED] bg-white p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <MessageSquare className="h-4 w-4 text-[#1D4ED8]" />
                      <span className="font-mono text-xs font-semibold">{m.city_message_id}</span>
                      <BankTag bankId={m.bank_id} />
                      <span className="text-xs text-[#5B6576]">{m.customer_name}</span>
                    </div>
                    <CityTime cityIso={m.city_at} includeDate />
                  </div>

                  {m.redacted ? (
                    <div className="rounded border border-[#E3E7ED] bg-[#F7F8FA] px-3 py-2 text-xs text-[#5B6576]">
                      Restricted to {m.restrictedToBank ?? d.case.originBankId}.
                    </div>
                  ) : (
                    <>
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6576] mb-1">
                          Original Customer Message
                        </div>
                        <p dir="auto" className="font-bangla text-sm text-[#111827] whitespace-pre-wrap leading-relaxed rounded border border-[#E3E7ED] bg-[#F7F8FA] p-3">
                          {m.text}
                        </p>
                      </div>

                      {m.replied_text && (
                        <div>
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#15803D] mb-1">
                            Reply Sent to Customer
                          </div>
                          <p dir="auto" className="font-bangla text-sm text-[#111827] whitespace-pre-wrap rounded border border-[#BBF7D0] bg-[#F0FDF4] p-3">
                            {m.replied_text}
                          </p>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))}

              {d.meta.messageToCaller && (
                <div className="rounded-lg border border-[#BBF7D0] bg-white p-4">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#15803D] mb-1">
                    Final Closing Message to Caller
                  </div>
                  <p className="font-bangla text-sm text-[#111827] whitespace-pre-wrap">
                    {d.meta.messageToCaller}
                  </p>
                </div>
              )}

              {d.meta.reportToBank && (
                <div className="rounded-lg border border-[#E3E7ED] bg-white p-4">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#5B6576] mb-1">
                    Report to Bank
                  </div>
                  <p className="font-bangla text-sm text-[#111827] whitespace-pre-wrap">
                    {d.meta.reportToBank}
                  </p>
                </div>
              )}

              {d.evidenceFiles.length > 0 && (
                <div className="rounded-lg border border-[#E3E7ED] bg-white p-4 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#5B6576]">
                    <FileText className="h-3.5 w-3.5" />
                    <span>Attached Customer Files ({d.evidenceFiles.length})</span>
                  </div>
                  <div className="space-y-2">
                    {d.evidenceFiles.map((f) => (
                      <div key={f.evidence_id} className="rounded border border-[#E3E7ED] bg-[#F7F8FA] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-[#111827]">
                            {f.evidence_id}
                          </span>
                          <a
                            href={`/api/cases/${encodeURIComponent(d.case.caseUid)}/files/${encodeURIComponent(f.evidence_id)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs font-medium text-[#1D4ED8] hover:underline"
                          >
                            Open Attachment
                          </a>
                        </div>
                        {f.text_content && (
                          <pre className="mt-2 whitespace-pre-wrap font-bangla text-xs text-[#5B6576]">
                            {f.text_content}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Tab 4: Money Map (React Flow) */}
          {activeTab === "map" && (
            <MoneyMapFlow
              originBankId={d.case.originBankId}
              accounts={d.case.accounts}
              transfers={d.case.transfers}
            />
          )}

          {/* Tab 5: Admin LLM Calls */}
          {activeTab === "llm" && user?.role === "admin" && (
            <div className="overflow-x-auto rounded-lg border border-[#E3E7ED] bg-white">
              {d.llmCalls.length === 0 ? (
                <div className="p-6 text-sm text-[#5B6576]">
                  No LLM calls were needed for this case ($0.0000).
                </div>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E3E7ED] bg-[#F7F8FA] text-xs uppercase text-[#5B6576]">
                    <tr>
                      <th className="px-3.5 py-2.5">Purpose</th>
                      <th className="px-3.5 py-2.5">Model</th>
                      <th className="px-3.5 py-2.5 text-right">Prompt</th>
                      <th className="px-3.5 py-2.5 text-right">Completion</th>
                      <th className="px-3.5 py-2.5 text-right">Total Tokens</th>
                      <th className="px-3.5 py-2.5 text-right">Cost</th>
                      <th className="px-3.5 py-2.5 text-right">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3E7ED] tabular-nums">
                    {d.llmCalls.map((c) => (
                      <tr key={c.call_id}>
                        <td className="px-3.5 py-2.5 font-medium">{c.purpose}</td>
                        <td className="px-3.5 py-2.5 font-mono text-xs">{c.model}</td>
                        <td className="px-3.5 py-2.5 text-right">{c.prompt_tokens}</td>
                        <td className="px-3.5 py-2.5 text-right">{c.completion_tokens}</td>
                        <td className="px-3.5 py-2.5 text-right font-medium">{c.total_tokens}</td>
                        <td className="px-3.5 py-2.5 text-right font-mono">{formatUsd(c.cost_usd)}</td>
                        <td className="px-3.5 py-2.5 text-right text-[#5B6576]">{c.latency_ms}ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}
