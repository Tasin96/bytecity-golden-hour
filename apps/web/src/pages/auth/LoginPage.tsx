import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertCircle, ShieldAlert } from "lucide-react";
import { ApiError } from "../../api/client";
import { useAuth } from "../../context/AuthContext";

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await login(email.trim(), password);
      if (user.role === "admin") {
        navigate("/admin", { replace: true });
      } else if (user.bankStatus === "pending") {
        navigate("/pending", { replace: true });
      } else if (user.bankStatus === "suspended") {
        navigate("/suspended", { replace: true });
      } else {
        navigate("/bank", { replace: true });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "BANK_PENDING" || err.bankStatus === "pending") {
          navigate("/pending", { replace: true });
          return;
        }
        if (err.code === "BANK_SUSPENDED" || err.bankStatus === "suspended") {
          navigate("/suspended", { replace: true });
          return;
        }
        setError(err.message);
      } else {
        setError("Unable to sign in. Please try again.");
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
            <p className="text-xs text-[#5B6576]">Cross-Bank Fraud Operations Console</p>
          </div>
        </div>

        <div className="rounded-lg border border-[#E3E7ED] bg-white p-6 shadow-xs">
          <h1 className="text-lg font-semibold text-[#111827]">Sign in</h1>
          <p className="mt-1 text-xs text-[#5B6576]">
            Use your Administrator or Subscribed Bank Officer credentials.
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

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-xs font-medium text-[#111827] mb-1">
                Work email
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="officer@bank.local"
                className="w-full rounded-md border border-[#E3E7ED] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-medium text-[#111827] mb-1">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-md border border-[#E3E7ED] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-md bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
            >
              {submitting ? "Signing in..." : "Sign in"}
            </button>
          </form>

          <div className="mt-5 border-t border-[#E3E7ED] pt-4 text-center text-xs text-[#5B6576]">
            New bank officer?{" "}
            <Link to="/signup" className="font-medium text-[#1D4ED8] hover:underline">
              Create bank portal account
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
