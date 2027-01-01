import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DocumentDrawerProvider } from "./components/ui/DocumentDrawer";
import { ForbiddenState, PageSkeleton } from "./components/ui/FeedbackStates";
import { ToastProvider } from "./components/ui/Toast";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { RunProvider } from "./context/RunContext";
import { AdminBanksPage } from "./pages/admin/AdminBanksPage";
import { AdminCasesPage } from "./pages/admin/AdminCasesPage";
import { AdminFailuresPage } from "./pages/admin/AdminFailuresPage";
import { AdminLlmCostPage } from "./pages/admin/AdminLlmCostPage";
import { AdminOverviewPage } from "./pages/admin/AdminOverviewPage";
import { LoginPage } from "./pages/auth/LoginPage";
import { PendingApprovalPage } from "./pages/auth/PendingApprovalPage";
import { SignupPage } from "./pages/auth/SignupPage";
import { SuspendedPage } from "./pages/auth/SuspendedPage";
import { BankDashboardPage } from "./pages/bank/BankDashboardPage";
import { CaseDetailPage } from "./pages/bank/CaseDetailPage";
import { DocumentsPage } from "./pages/bank/DocumentsPage";
import { FreezesPage } from "./pages/bank/FreezesPage";
import { NoticesPage } from "./pages/bank/NoticesPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000,
      refetchOnWindowFocus: false,
    },
  },
});

function RoleGuard({
  allow,
  children,
}: {
  allow: Array<"admin" | "bank_officer">;
  children: React.ReactNode;
}) {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] p-6 max-w-6xl mx-auto">
        <PageSkeleton />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (user.role === "bank_officer") {
    if (user.bankStatus === "pending") {
      return <Navigate to="/pending" replace />;
    }
    if (user.bankStatus === "suspended") {
      return <Navigate to="/suspended" replace />;
    }
  }

  if (!allow.includes(user.role)) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] p-8 max-w-xl mx-auto">
        <ForbiddenState
          title="Permission Required"
          message="Your account role cannot access this console area."
        />
      </div>
    );
  }

  return <>{children}</>;
}

function HomeRedirect() {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] p-6 max-w-6xl mx-auto">
        <PageSkeleton />
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;
  if (user.role === "admin") return <Navigate to="/admin" replace />;
  if (user.bankStatus === "pending") return <Navigate to="/pending" replace />;
  if (user.bankStatus === "suspended") return <Navigate to="/suspended" replace />;
  return <Navigate to="/bank" replace />;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <AuthProvider>
            <RunProvider>
              <DocumentDrawerProvider>
                <Routes>
                  {/* Public Auth & Account State Routes */}
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/signup" element={<SignupPage />} />
                  <Route path="/pending" element={<PendingApprovalPage />} />
                  <Route path="/suspended" element={<SuspendedPage />} />

                  {/* Admin Routes */}
                  <Route
                    path="/admin"
                    element={
                      <RoleGuard allow={["admin"]}>
                        <AdminOverviewPage />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="/admin/banks"
                    element={
                      <RoleGuard allow={["admin"]}>
                        <AdminBanksPage />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="/admin/cases"
                    element={
                      <RoleGuard allow={["admin"]}>
                        <AdminCasesPage />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="/admin/cases/:caseUid"
                    element={
                      <RoleGuard allow={["admin"]}>
                        <CaseDetailPage mode="admin" />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="/admin/failures"
                    element={
                      <RoleGuard allow={["admin"]}>
                        <AdminFailuresPage />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="/admin/costs"
                    element={
                      <RoleGuard allow={["admin"]}>
                        <AdminLlmCostPage />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="/admin/notices"
                    element={
                      <RoleGuard allow={["admin"]}>
                        <NoticesPage />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="/admin/documents"
                    element={
                      <RoleGuard allow={["admin"]}>
                        <DocumentsPage />
                      </RoleGuard>
                    }
                  />

                  {/* Subscribed Bank Portal Routes */}
                  <Route
                    path="/bank"
                    element={
                      <RoleGuard allow={["bank_officer"]}>
                        <BankDashboardPage />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="/bank/cases/:caseUid"
                    element={
                      <RoleGuard allow={["bank_officer"]}>
                        <CaseDetailPage mode="bank" />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="/bank/freezes"
                    element={
                      <RoleGuard allow={["bank_officer"]}>
                        <FreezesPage />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="/bank/notices"
                    element={
                      <RoleGuard allow={["bank_officer"]}>
                        <NoticesPage />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="/bank/documents"
                    element={
                      <RoleGuard allow={["bank_officer"]}>
                        <DocumentsPage />
                      </RoleGuard>
                    }
                  />

                  <Route path="/" element={<HomeRedirect />} />
                  <Route path="*" element={<HomeRedirect />} />
                </Routes>
              </DocumentDrawerProvider>
            </RunProvider>
          </AuthProvider>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export default App;
