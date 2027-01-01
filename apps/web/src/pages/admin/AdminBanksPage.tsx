import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, PauseCircle, Users, WifiOff } from "lucide-react";
import { portalApi } from "../../api/client";
import { AppShell } from "../../components/layout/AppShell";
import { BankTag } from "../../components/ui/BankTag";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { ErrorState, PageSkeleton } from "../../components/ui/FeedbackStates";
import { MoneyText } from "../../components/ui/MoneyText";
import { BankPortalStatusBadge } from "../../components/ui/StatusBadge";
import { useToast } from "../../components/ui/Toast";
import { useRun } from "../../context/RunContext";
import type { AdminBankRow, BankId, BankPortalStatus } from "../../types/portal";

export function AdminBanksPage() {
  const { selectedRunUid, selectedRun } = useRun();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [pendingAction, setPendingAction] = useState<{
    bank: AdminBankRow;
    nextStatus: BankPortalStatus;
  } | null>(null);

  const banksQuery = useQuery({
    queryKey: ["admin", "banks", selectedRunUid],
    queryFn: () => portalApi.getAdminBanks(selectedRunUid ?? undefined),
    refetchInterval: 3000,
  });

  const mutation = useMutation({
    mutationFn: ({ bankId, status }: { bankId: BankId; status: BankPortalStatus }) =>
      portalApi.setBankStatus(bankId, status),
    onSuccess: (res) => {
      pushToast(
        "success",
        `${res.bank_id} updated to ${res.status === "approved" ? "Active" : res.status}`
      );
      setPendingAction(null);
      void queryClient.invalidateQueries({ queryKey: ["admin", "banks"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "overview"] });
    },
    onError: (err: Error) => {
      pushToast("error", "Status update failed", err.message);
      setPendingAction(null);
    },
  });

  const banks = banksQuery.data?.banks ?? [];

  return (
    <AppShell
      title="Subscribed Banks & Officers"
      subtitle={
        selectedRun
          ? `Portal subscription status (Pending / Active / Suspended) vs ${selectedRun.city_run_id} live connection`
          : "Approve or suspend bank portal access cleanly on the server"
      }
    >
      {banksQuery.isLoading ? (
        <PageSkeleton />
      ) : banksQuery.isError ? (
        <ErrorState
          message={(banksQuery.error as Error)?.message ?? "Failed to fetch banks"}
          onRetry={() => void banksQuery.refetch()}
        />
      ) : (
        <div className="space-y-4">
          <div className="rounded-lg border border-[#E3E7ED] bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#E3E7ED] bg-[#F7F8FA] text-xs uppercase text-[#5B6576]">
                  <tr>
                    <th className="px-4 py-3">Bank</th>
                    <th className="px-4 py-3">Portal Status</th>
                    <th className="px-4 py-3">Current Run Connection</th>
                    <th className="px-4 py-3">Registered Officers</th>
                    <th className="px-4 py-3 text-right">Frozen in Run</th>
                    <th className="px-4 py-3 text-right">Access Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E3E7ED]">
                  {banks.map((b) => (
                    <tr key={b.bank_id} className="align-top hover:bg-[#F7F8FA]/50">
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2">
                          <BankTag bankId={b.bank_id} />
                          <span className="font-semibold text-[#111827]">{b.name}</span>
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <BankPortalStatusBadge status={b.status} />
                      </td>

                      <td className="px-4 py-3.5">
                        {b.run_connected ? (
                          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-2 py-0.5 text-xs font-medium text-[#15803D]">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Connected
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#E3E7ED] bg-[#F7F8FA] px-2 py-0.5 text-xs font-medium text-[#5B6576]">
                            <WifiOff className="h-3.5 w-3.5" />
                            Disconnected
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        {b.officers.length === 0 ? (
                          <span className="text-xs text-[#5B6576]">No registered officers</span>
                        ) : (
                          <div className="space-y-1">
                            <div className="inline-flex items-center gap-1 text-xs font-medium text-[#111827]">
                              <Users className="h-3.5 w-3.5 text-[#5B6576]" />
                              <span>{b.officers.length} officer(s)</span>
                            </div>
                            <ul className="space-y-0.5 text-xs text-[#5B6576]">
                              {b.officers.map((o) => (
                                <li key={o.user_id} className="truncate max-w-xs">
                                  <span className="text-[#111827] font-medium">{o.display_name}</span>{" "}
                                  <span className="font-mono text-[11px]">({o.email})</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3.5 text-right">
                        <MoneyText amount={b.frozen_total} className="font-semibold text-[#15803D]" />
                        <div className="text-[11px] text-[#5B6576] tabular-nums">
                          {b.freeze_count} active freeze(s)
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {b.status !== "approved" && (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingAction({ bank: b, nextStatus: "approved" })
                              }
                              className="inline-flex items-center gap-1 rounded-md bg-[#15803D] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#166534] cursor-pointer"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Approve
                            </button>
                          )}
                          {b.status !== "suspended" && (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingAction({ bank: b, nextStatus: "suspended" })
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEE2E2] cursor-pointer"
                            >
                              <PauseCircle className="h-3.5 w-3.5" />
                              Suspend
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={
          pendingAction?.nextStatus === "suspended"
            ? `Suspend ${pendingAction.bank.name} (${pendingAction.bank.bank_id})?`
            : `Approve ${pendingAction?.bank.name ?? ""} (${pendingAction?.bank.bank_id ?? ""})?`
        }
        description={
          pendingAction?.nextStatus === "suspended"
            ? "All bank officers for this bank will immediately lose portal access and API data visibility. Autonomous AI fraud freezes continue running normally."
            : "Officers belonging to this bank will immediately be allowed to sign in and view isolated cases, freezes, notices, and documents for their bank."
        }
        confirmLabel={
          pendingAction?.nextStatus === "suspended" ? "Suspend Portal" : "Approve Bank"
        }
        tone={pendingAction?.nextStatus === "suspended" ? "danger" : "primary"}
        busy={mutation.isPending}
        onCancel={() => setPendingAction(null)}
        onConfirm={() => {
          if (!pendingAction) return;
          mutation.mutate({
            bankId: pendingAction.bank.bank_id,
            status: pendingAction.nextStatus,
          });
        }}
      />
    </AppShell>
  );
}
