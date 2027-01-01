import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { portalApi } from "../api/client";
import type { RunSummary } from "../types/portal";
import { useAuth } from "./AuthContext";

interface RunContextValue {
  runs: RunSummary[];
  selectedRunUid: string | null;
  selectedRun: RunSummary | null;
  setSelectedRunUid: (runUid: string) => void;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  updatedSecondsAgo: number;
  refetchRuns: () => void;
}

const RunContext = createContext<RunContextValue | null>(null);

export function RunProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const enabled =
    Boolean(user) &&
    (user?.role === "admin" || user?.bankStatus === "approved");

  const runsQuery = useQuery({
    queryKey: ["runs"],
    queryFn: () => portalApi.getRuns(),
    enabled,
    refetchInterval: 3000,
  });

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const runs = runsQuery.data?.runs ?? [];
  const urlRun = searchParams.get("run");

  const selectedRunUid = useMemo(() => {
    if (runs.length === 0) return urlRun;
    if (urlRun && runs.some((r) => r.run_uid === urlRun)) return urlRun;
    return runs[0]!.run_uid;
  }, [runs, urlRun]);

  const selectedRun = useMemo(
    () => runs.find((r) => r.run_uid === selectedRunUid) ?? null,
    [runs, selectedRunUid]
  );

  const setSelectedRunUid = useCallback(
    (runUid: string) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("run", runUid);
          return next;
        },
        { replace: false }
      );
    },
    [setSearchParams]
  );

  const updatedSecondsAgo = runsQuery.dataUpdatedAt
    ? Math.max(0, Math.floor((nowMs - runsQuery.dataUpdatedAt) / 1000))
    : 0;

  return (
    <RunContext.Provider
      value={{
        runs,
        selectedRunUid,
        selectedRun,
        setSelectedRunUid,
        isLoading: runsQuery.isLoading,
        isError: runsQuery.isError,
        error: runsQuery.error as Error | null,
        updatedSecondsAgo,
        refetchRuns: () => void runsQuery.refetch(),
      }}
    >
      {children}
    </RunContext.Provider>
  );
}

export function useRun() {
  const ctx = useContext(RunContext);
  if (!ctx) throw new Error("useRun must be used inside RunProvider");
  return ctx;
}
