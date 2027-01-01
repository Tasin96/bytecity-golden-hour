import type {
  AdminActivityAction,
  AdminBankRow,
  AdminFailedJob,
  AdminLlmUsageResponse,
  AdminOverviewResponse,
  BankDocumentItem,
  BankId,
  BankNoticeItem,
  BankPortalStatus,
  CaseDetailResponse,
  CaseListItem,
  FreezeListItem,
  PortalUser,
  RunSummary,
} from "../types/portal";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly bankStatus?: BankPortalStatus | null,
    public readonly bankId?: BankId | null
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  if (init?.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(path, {
    credentials: "include",
    ...init,
    headers: {
      ...headers,
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let body: { error?: string; message?: string; bankStatus?: BankPortalStatus; bankId?: BankId } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      // keep empty fallback
    }
    throw new ApiError(
      res.status,
      body.error ?? `HTTP_${res.status}`,
      body.message ?? res.statusText ?? "Request failed",
      body.bankStatus ?? null,
      body.bankId ?? null
    );
  }

  return (await res.json()) as T;
}

export const portalApi = {
  getMe: () => apiFetch<{ user: PortalUser }>("/api/auth/me"),

  login: (email: string, password: string) =>
    apiFetch<{ user: PortalUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  registerBank: (payload: {
    email: string;
    password: string;
    bankId: BankId;
    displayName: string;
  }) =>
    apiFetch<{ ok: true; bankStatus: BankPortalStatus; message: string }>("/api/auth/register-bank", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  logout: () => apiFetch<{ ok: true }>("/api/auth/logout", { method: "POST" }),

  getRuns: () => apiFetch<{ runs: RunSummary[] }>("/api/runs"),

  getCases: (runUid: string, status?: string) => {
    const qs = new URLSearchParams({ runUid });
    if (status) qs.set("status", status);
    return apiFetch<{ cases: CaseListItem[] }>(`/api/cases?${qs.toString()}`);
  },

  getCaseDetail: (caseUid: string) => apiFetch<CaseDetailResponse>(`/api/cases/${encodeURIComponent(caseUid)}`),

  getFreezes: (runUid: string, bankId?: BankId) => {
    const qs = new URLSearchParams({ runUid });
    if (bankId) qs.set("bankId", bankId);
    return apiFetch<{ runUid: string | null; freezes: FreezeListItem[] }>(`/api/freezes?${qs.toString()}`);
  },

  submitCorrection: (
    caseUid: string,
    payload: {
      decisionId?: string;
      accountId: string;
      bankId: BankId;
      suggestedAdjustment: "up" | "down";
      reason: string;
    }
  ) =>
    apiFetch<{ ok: true; correctionId: string }>(`/api/cases/${encodeURIComponent(caseUid)}/corrections`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getNotices: () => apiFetch<{ notices: BankNoticeItem[] }>("/api/notices"),

  createNotice: (payload: { bankId: BankId; title: string; body: string }) =>
    apiFetch<{ ok: true; noticeId: string }>("/api/notices", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateNotice: (noticeId: string, payload: { active?: boolean; title?: string; body?: string }) =>
    apiFetch<{ ok: true }>(`/api/notices/${encodeURIComponent(noticeId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteNotice: (noticeId: string) =>
    apiFetch<{ ok: true }>(`/api/notices/${encodeURIComponent(noticeId)}`, { method: "DELETE" }),

  getDocuments: (runUid?: string) => {
    const qs = runUid ? `?runUid=${encodeURIComponent(runUid)}` : "";
    return apiFetch<{ documents: BankDocumentItem[] }>(`/api/admin/documents${qs}`);
  },

  // Admin endpoints
  getAdminOverview: (runUid: string) =>
    apiFetch<AdminOverviewResponse>(`/api/admin/overview?runUid=${encodeURIComponent(runUid)}`),

  getAdminBanks: (runUid?: string) => {
    const qs = runUid ? `?runUid=${encodeURIComponent(runUid)}` : "";
    return apiFetch<{ runUid: string | null; banks: AdminBankRow[] }>(`/api/admin/banks${qs}`);
  },

  setBankStatus: (bankId: BankId, status: BankPortalStatus) =>
    apiFetch<{ ok: true; bank_id: BankId; status: BankPortalStatus }>(
      `/api/admin/banks/${encodeURIComponent(bankId)}/status`,
      {
        method: "POST",
        body: JSON.stringify({ status }),
      }
    ),

  getAdminActivity: (runUid: string, failuresOnly = false) => {
    const qs = new URLSearchParams({ runUid });
    if (failuresOnly) qs.set("failuresOnly", "true");
    return apiFetch<{ runUid: string | null; actions: AdminActivityAction[]; failedJobs: AdminFailedJob[] }>(
      `/api/admin/activity?${qs.toString()}`
    );
  },

  getAdminLlmUsage: (runUid: string) =>
    apiFetch<AdminLlmUsageResponse>(`/api/admin/llm-usage?runUid=${encodeURIComponent(runUid)}`),

  syncDocuments: () =>
    apiFetch<{ ok: true; summary: Record<string, unknown> }>("/api/admin/documents/sync", {
      method: "POST",
    }),
};
