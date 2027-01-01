import React from "react";
import { useNavigate } from "react-router-dom";
import { LogOut, PauseCircle, ShieldCheck } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { BANK_CATALOG } from "../../types/portal";

export function SuspendedPage() {
  const { user, blockedState, logout, markBlockedState } = useAuth();
  const navigate = useNavigate();

  const bankId = user?.bankId ?? blockedState?.bankId ?? null;
  const bankLabel = bankId ? `${BANK_CATALOG[bankId]?.name ?? bankId} (${bankId})` : "your bank";

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA] px-4 py-12">
      <div className="w-full max-w-lg rounded-lg border border-[#E3E7ED] bg-white p-7 shadow-xs text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]">
          <PauseCircle className="h-6 w-6" />
        </div>

        <h1 className="mt-4 text-xl font-semibold text-[#111827]">Bank portal suspended</h1>
        <p className="mt-2 text-sm text-[#5B6576] leading-relaxed">
          Portal access for <span className="font-medium text-[#111827]">{bankLabel}</span> has been
          suspended by the Golden Hour Administrator. All portal views and bank data are locked for
          your officers.
        </p>

        <div className="mt-4 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-xs text-[#15803D] flex items-start gap-2.5 text-left">
          <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            <strong>Autonomous protection remains active:</strong> Golden Hour AI continues tracing
            stolen transfers and issuing freezes for your customers without interruption.
          </span>
        </div>

        <div className="mt-6 flex justify-center">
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
            <span>Back to Sign in</span>
          </button>
        </div>
      </div>
    </div>
  );
}
