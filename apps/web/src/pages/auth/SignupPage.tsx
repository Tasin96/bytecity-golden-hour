import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertCircle, CheckCircle2, ShieldAlert } from "lucide-react";
import { ApiError } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { BANK_CATALOG, type BankId } from "../../types/portal";

const BANK_OPTIONS: BankId[] = ["BCB", "DOEL", "NEON", "OHB", "SKY"];

export function SignupPage() {
  const { registerBank } = useAuth();
  const navigate = useNavigate();

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [bankId, setBankId] = useState<BankId>("BCB");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Password and confirmation do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await registerBank({
        displayName: displayName.trim(),
        email: email.trim(),
        bankId,
        password,
      });
      if (res.bankStatus === "pending") {
        navigate("/pending", { replace: true });
        return;
      }
      setSuccessMsg(res.message);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Could not register bank officer account.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA] px-4 py-12">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center justify-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0F1E33] text-white">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-lg font-semibold text-[#111827]">Golden Hour</span>
              <span className="h-2 w-2 rounded-full bg-[#B7791F]" aria-hidden="true" />
            </div>
            <p className="text-xs text-[#5B6576]">Bank Officer Onboarding</p>
          </div>
        </div>

        <div className="rounded-lg border border-[#E3E7ED] bg-white p-6 shadow-xs">
          <h1 className="text-lg font-semibold text-[#111827]">Bank officer sign up</h1>
          <p className="mt-1 text-xs text-[#5B6576]">
            Select your bank. Access unlocks once Golden Hour Admin approves your bank.
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#B91C1C]"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="mt-4 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-3 text-xs text-[#15803D] space-y-2">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{successMsg}</span>
              </div>
              <div>
                <Link
                  to="/login"
                  className="inline-block rounded bg-[#15803D] px-3 py-1 font-medium text-white hover:bg-[#166534]"
                >
                  Proceed to Sign in
                </Link>
              </div>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3.5">
            <div>
              <label htmlFor="signup-name" className="block text-xs font-medium text-[#111827] mb-1">
                Full name
              </label>
              <input
                id="signup-name"
                type="text"
                required
                minLength={2}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Tariq Rahman"
                className="w-full rounded-md border border-[#E3E7ED] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="signup-email" className="block text-xs font-medium text-[#111827] mb-1">
                Work email
              </label>
              <input
                id="signup-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="officer@bank.local"
                className="w-full rounded-md border border-[#E3E7ED] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="signup-bank" className="block text-xs font-medium text-[#111827] mb-1">
                Bank
              </label>
              <select
                id="signup-bank"
                value={bankId}
                onChange={(e) => setBankId(e.target.value as BankId)}
                className="w-full rounded-md border border-[#E3E7ED] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
              >
                {BANK_OPTIONS.map((id) => (
                  <option key={id} value={id}>
                    {BANK_CATALOG[id].name} ({id})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="signup-password" className="block text-xs font-medium text-[#111827] mb-1">
                  Password
                </label>
                <input
                  id="signup-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-md border border-[#E3E7ED] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="signup-confirm" className="block text-xs font-medium text-[#111827] mb-1">
                  Confirm password
                </label>
                <input
                  id="signup-confirm"
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-md border border-[#E3E7ED] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-md bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
            >
              {submitting ? "Creating account..." : "Create officer account"}
            </button>
          </form>

          <div className="mt-5 border-t border-[#E3E7ED] pt-4 text-center text-xs text-[#5B6576]">
            Already registered?{" "}
            <Link to="/login" className="font-medium text-[#1D4ED8] hover:underline">
              Sign in
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
