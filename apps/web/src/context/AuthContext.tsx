import React, { createContext, useCallback, useContext, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, portalApi } from "../api/client";
import type { BankId, BankPortalStatus, PortalUser } from "../types/portal";

interface PendingSuspensionInfo {
  bankStatus: BankPortalStatus;
  bankId: BankId | null;
  message: string;
}

interface AuthContextValue {
  user: PortalUser | null;
  isLoading: boolean;
  blockedState: PendingSuspensionInfo | null;
  login: (email: string, password: string) => Promise<PortalUser>;
  registerBank: (payload: {
    email: string;
    password: string;
    bankId: BankId;
    displayName: string;
  }) => Promise<{ ok: true; bankStatus: BankPortalStatus; message: string }>;
  logout: () => Promise<void>;
  markBlockedState: (info: PendingSuspensionInfo | null) => void;
  refreshUser: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [blockedState, setBlockedState] = useState<PendingSuspensionInfo | null>(null);

  const meQuery = useQuery({
    queryKey: ["auth", "me"],
    queryFn: async () => {
      try {
        const res = await portalApi.getMe();
        if (
          res.user.role === "bank_officer" &&
          (res.user.bankStatus === "pending" || res.user.bankStatus === "suspended")
        ) {
          setBlockedState({
            bankStatus: res.user.bankStatus,
            bankId: res.user.bankId,
            message:
              res.user.bankStatus === "pending"
                ? "Bank portal access is awaiting Admin approval."
                : "Bank portal access is currently suspended.",
          });
        } else {
          setBlockedState(null);
        }
        return res.user;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          return null;
        }
        throw err;
      }
    },
    refetchInterval: 5000,
    retry: false,
  });

  const login = useCallback(
    async (email: string, password: string) => {
      setBlockedState(null);
      try {
        const res = await portalApi.login(email, password);
        queryClient.setQueryData(["auth", "me"], res.user);
        return res.user;
      } catch (err) {
        if (
          err instanceof ApiError &&
          err.status === 403 &&
          (err.bankStatus === "pending" || err.bankStatus === "suspended")
        ) {
          setBlockedState({
            bankStatus: err.bankStatus,
            bankId: err.bankId ?? null,
            message: err.message,
          });
        }
        throw err;
      }
    },
    [queryClient]
  );

  const registerBank = useCallback(
    async (payload: {
      email: string;
      password: string;
      bankId: BankId;
      displayName: string;
    }) => {
      const res = await portalApi.registerBank(payload);
      if (res.bankStatus === "pending") {
        setBlockedState({
          bankStatus: "pending",
          bankId: payload.bankId,
          message: res.message,
        });
      }
      return res;
    },
    []
  );

  const logout = useCallback(async () => {
    await portalApi.logout();
    setBlockedState(null);
    queryClient.setQueryData(["auth", "me"], null);
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "auth" });
  }, [queryClient]);

  const refreshUser = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
  }, [queryClient]);

  return (
    <AuthContext.Provider
      value={{
        user: meQuery.data ?? null,
        isLoading: meQuery.isLoading,
        blockedState,
        login,
        registerBank,
        logout,
        markBlockedState: setBlockedState,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
