import React, { useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Briefcase,
  Building2,
  Coins,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Radio,
  Shield,
  ShieldAlert,
  X,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useRun } from "../../context/RunContext";
import { BANK_CATALOG } from "../../types/portal";
import { BankTag } from "../ui/BankTag";
import { CityTime } from "../ui/CityTime";

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
}

const ADMIN_NAV: NavItem[] = [
  { to: "/admin", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/admin/banks", label: "Banks", icon: Building2 },
  { to: "/admin/cases", label: "Cases", icon: Briefcase },
  { to: "/admin/failures", label: "Failures", icon: AlertTriangle },
  { to: "/admin/costs", label: "LLM Cost", icon: Coins },
  { to: "/admin/notices", label: "Bank Notices", icon: Megaphone },
  { to: "/admin/documents", label: "Rule Library", icon: BookOpen },
];

const BANK_NAV: NavItem[] = [
  { to: "/bank", label: "Cases", icon: Briefcase, end: true },
  { to: "/bank/freezes", label: "Freezes", icon: Shield },
  { to: "/bank/notices", label: "Notices", icon: Megaphone },
  { to: "/bank/documents", label: "Documents", icon: BookOpen },
];

export function AppShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const { user, logout } = useAuth();
  const { runs, selectedRunUid, selectedRun, setSelectedRunUid, updatedSecondsAgo } = useRun();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();

  const navItems = user?.role === "admin" ? ADMIN_NAV : BANK_NAV;
  const runQuerySuffix = selectedRunUid ? `?run=${encodeURIComponent(selectedRunUid)}` : "";

  const renderNav = () => (
    <div className="flex h-full flex-col bg-[#0F1E33] text-[#C9D3E3]">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[#1D4ED8] text-white">
            <ShieldAlert className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-semibold tracking-tight text-white">Golden Hour</span>
              <span className="h-1.5 w-1.5 rounded-full bg-[#B7791F]" aria-hidden="true" />
            </div>
            <p className="text-[11px] text-[#C9D3E3]/70">
              {user?.role === "admin" ? "Operations Console" : "Bank Portal"}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden rounded p-1 text-[#C9D3E3] hover:bg-white/10"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {user?.role === "bank_officer" && user.bankId && (
        <div className="border-b border-white/10 px-4 py-3">
          <div className="text-[11px] uppercase tracking-wider text-[#C9D3E3]/60 mb-1">
            Subscribed Bank
          </div>
          <div className="text-xs font-semibold text-white">
            {BANK_CATALOG[user.bankId]?.name ?? user.bankId} ({user.bankId})
          </div>
        </div>
      )}

      <nav className="flex-1 space-y-1 px-2.5 py-3 overflow-y-auto" aria-label="Primary navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          const target = `${item.to}${runQuerySuffix}`;
          return (
            <NavLink
              key={item.to}
              to={target}
              end={item.end}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                  isActive ||
                  (item.to.endsWith("/cases") && location.pathname.includes("/cases/"))
                    ? "bg-[#1D4ED8] text-white"
                    : "text-[#C9D3E3] hover:bg-white/8 hover:text-white"
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-white/10 px-4 py-3 text-[11px] text-[#C9D3E3]/70">
        <div className="flex items-center gap-1.5">
          <Activity className="h-3.5 w-3.5 text-[#15803D]" />
          <span>AI Autonomous Engine</span>
        </div>
        <p className="mt-1 leading-snug text-[#C9D3E3]/60">
          Cases are traced and protected automatically without manual freeze approval.
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F7F8FA] text-[#111827]">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 border-r border-[#E3E7ED]">{renderNav()}</aside>

      {/* Mobile/tablet sidebar overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="fixed inset-0 bg-black/40" onClick={() => setSidebarOpen(false)} />
          <aside className="relative z-50 w-64 max-w-[80vw] shrink-0">{renderNav()}</aside>
        </div>
      )}

      {/* Main area */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-20 border-b border-[#E3E7ED] bg-white px-4 sm:px-6 py-3">
          <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="lg:hidden rounded-md border border-[#E3E7ED] p-1.5 text-[#111827] hover:bg-[#F7F8FA]"
                aria-label="Open menu"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <h1 className="text-[22px] font-semibold tracking-tight text-[#111827] leading-tight truncate">
                  {title}
                </h1>
                {subtitle && <p className="text-xs text-[#5B6576] truncate">{subtitle}</p>}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
              {/* Run Selector */}
              <div className="flex items-center gap-2 rounded-md border border-[#E3E7ED] bg-[#F7F8FA] px-2.5 py-1">
                <span className="text-xs font-medium text-[#5B6576]">Run</span>
                <select
                  aria-label="Select run"
                  value={selectedRunUid ?? ""}
                  onChange={(e) => {
                    if (e.target.value) setSelectedRunUid(e.target.value);
                  }}
                  className="bg-transparent text-xs font-semibold text-[#111827] focus:outline-none cursor-pointer"
                >
                  {runs.length === 0 ? (
                    <option value="">No runs yet</option>
                  ) : (
                    runs.map((r) => (
                      <option key={r.run_uid} value={r.run_uid}>
                        {r.city_run_id} · {r.status} ({r.case_count} cases)
                      </option>
                    ))
                  )}
                </select>
                {selectedRun?.latest_city_at && (
                  <span className="hidden xl:inline-flex items-center border-l border-[#E3E7ED] pl-2 text-xs text-[#5B6576]">
                    City: <CityTime cityIso={selectedRun.latest_city_at} className="ml-1" />
                  </span>
                )}
              </div>

              {/* Live indicator */}
              <div
                className="inline-flex items-center gap-1.5 rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1 text-xs text-[#5B6576] tabular-nums"
                title="Live polling active every 3 seconds"
              >
                <Radio
                  className={`h-3.5 w-3.5 ${
                    selectedRun?.status === "RUNNING" ? "text-[#15803D]" : "text-[#0369A1]"
                  }`}
                />
                <span>Updated {updatedSecondsAgo}s ago</span>
              </div>

              {/* User menu */}
              {user && (
                <div className="flex items-center gap-2 border-l border-[#E3E7ED] pl-2.5">
                  {user.bankId && <BankTag bankId={user.bankId} />}
                  <div className="hidden sm:block text-right leading-tight">
                    <div className="text-xs font-medium text-[#111827]">{user.displayName}</div>
                    <div className="text-[11px] text-[#5B6576]">
                      {user.role === "admin" ? "Platform Admin" : "Bank Officer"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E3E7ED] bg-white px-2.5 py-1 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] cursor-pointer"
                    title="Sign out"
                  >
                    <LogOut className="h-3.5 w-3.5 text-[#5B6576]" />
                    <span className="hidden md:inline">Sign out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 py-5">
          <div className="mx-auto max-w-[1400px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
