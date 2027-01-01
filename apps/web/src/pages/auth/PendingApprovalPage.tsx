import React from "react";
import { useNavigate } from "react-router-dom";
import { Hourglass, LogOut, RefreshCw } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { BANK_CATALOG } from "../../types/portal";

export function PendingApprovalPage() {
  const { user, blockedState, logout, refreshUser, markBlockedState } = useAuth();
  const navigate = useNavigate();

  const bankId = user?.bankId ?? blockedState?.bankId ?? null;
  const bankLabel = bankId ? `${BANK_CATALOG[bankId]?.name ?? bankId} (${bankId})` : "your bank";

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA] px-4 py-12">
      <div className="w-full max-w-lg rounded-lg border border-[#E3E7ED] bg-white p-7 shadow-xs text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]">
          <Hourglass className="h-6 w-6" />
        </div>

        <h1 className="mt-4 text-xl font-semibold text-[#111827]">Waiting for Admin approval</h1>
        <p className="mt-2 text-sm text-[#5B6576] leading-relaxed">
          Portal access for <span className="font-medium text-[#111827]">{bankLabel}</span> is currently{" "}
          <span className="font-semibold text-[#B45309]">Pending Approval</span>. No bank records,
          cases, or customer messages are exposed until a Golden Hour Administrator approves this bank.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          {user && (
            <button
              type="button"
              onClick={() => refreshUser()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E3E7ED] bg-white px-4 py-2 text-sm font-medium text-[#111827] hover:bg-[#F7F8FA] cursor-pointer"
            >
              <RefreshCw className="h-4 w-4 text-[#5B6576]" />
              <span>Check status</span>
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              markBlockedState(null);
              if (user) await logout();
              navigate("/login", { replace: true });
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F1E33] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E293B] cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            <span>{user ? "Back to Sign in" : "Try Sign in"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
