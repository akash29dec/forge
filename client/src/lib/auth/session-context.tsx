"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiProblemError, createForgeApiClient, parseProblemResponse, type SessionResponse } from "@/lib/api/client";
import { isDemoMode } from "@/lib/data/mode";
import { OnlineStatusProvider, useOnlineStatus } from "@/lib/auth/online-context";

const LOGOUT_EVENT_STORAGE_KEY = "forge.auth.logout-at";
const LOGGED_OUT_SESSION_KEY = "forge.auth.logged-out";

function setLoggedOutMarkers() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(LOGGED_OUT_SESSION_KEY, "1");
    window.localStorage.setItem(LOGOUT_EVENT_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

function clearLoggedOutMarker() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(LOGGED_OUT_SESSION_KEY);
  } catch {
    // Ignore storage access errors
  }
}

function hasLoggedOutMarker(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(LOGGED_OUT_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

class InMemoryCsrfStore {
  private token: string | null = null;

  get(): string | null {
    return this.token;
  }

  set(nextToken: string | null): void {
    this.token = nextToken;
  }
}

export interface ApiFetchOptions {
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
  ifMatch?: string | number;
}

export interface ApiFetchResult<T> {
  data: T;
  etag: string | null;
}

export interface BranchSummary {
  id: string;
  name: string;
  timeZone: string;
  currency: string;
  defaultCountryCode: string;
  financialYearStartMonth: number;
  isDefault: boolean;
  activeMembers: number;
  staffCount: number;
  isCurrent: boolean;
}

interface SessionContextValue {
  loading: boolean;
  authenticated: boolean;
  mustChangePassword: boolean;
  online: boolean;
  user: SessionResponse["user"];
  branchId: string | null;
  branchName: string | null;
  branches: BranchSummary[];
  refreshSession: () => Promise<void>;
  refreshBranches: () => Promise<void>;
  switchBranch: (branchId: string) => Promise<void>;
  createBranch: (input: {
    name: string;
    timeZone?: string;
    currency?: string;
    defaultCountryCode?: string;
    financialYearStartMonth?: number;
  }) => Promise<BranchSummary>;
  getCsrfToken: () => string | null;
  setCsrfToken: (token: string | null) => void;
  logout: (options?: { redirect?: boolean }) => Promise<void>;
  apiFetch: <T>(path: string, options?: ApiFetchOptions) => Promise<ApiFetchResult<T>>;
  apiClient: ReturnType<typeof createForgeApiClient>;
}

const SessionContext = createContext<SessionContextValue | null>(null);
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function SessionProviderInner({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [branches, setBranches] = useState<BranchSummary[]>([]);
  // Kept strictly in memory (Part 1 section A6.1); never stored in localStorage/sessionStorage.
  const [csrfStore] = useState(() => new InMemoryCsrfStore());
  const inFlightSessionRef = useRef<Promise<SessionResponse | null> | null>(null);
  const sessionReqSeqRef = useRef<number>(0);
  const lastSessionCheckAtRef = useRef<number>(0);
  const online = useOnlineStatus();

  const getCsrfToken = useCallback(() => csrfStore.get(), [csrfStore]);
  const setCsrfToken = useCallback((token: string | null) => csrfStore.set(token), [csrfStore]);
  const apiClient = useMemo(() => createForgeApiClient(() => csrfStore.get()), [csrfStore]);

  const fetchSessionPayload = useCallback(async (force = false): Promise<SessionResponse | null> => {
    if (isDemoMode()) {
      csrfStore.set(null);
      return {
        authenticated: false,
        user: null,
        csrfToken: "",
        expiresAt: null,
        mustChangePassword: false,
      };
    }

    if (!force && inFlightSessionRef.current) {
      return inFlightSessionRef.current;
    }

    const reqSeq = ++sessionReqSeqRef.current;
    const requestPromise = (async (): Promise<SessionResponse | null> => {
      try {
        const { data } = await apiClient.GET("/api/v1/session");
        lastSessionCheckAtRef.current = Date.now();
        if (data) {
          csrfStore.set(data.csrfToken);
          if (data.authenticated) {
            clearLoggedOutMarker();
          }
          return data;
        }
        csrfStore.set(null);
        return null;
      } catch {
        csrfStore.set(null);
        return null;
      } finally {
        if (sessionReqSeqRef.current === reqSeq) {
          inFlightSessionRef.current = null;
        }
      }
    })();

    inFlightSessionRef.current = requestPromise;
    return requestPromise;
  }, [apiClient, csrfStore]);

  const refreshSession = useCallback(async () => {
    setLoading(true);
    const next = await fetchSessionPayload(true);
    setSession(next);
    setLoading(false);
  }, [fetchSessionPayload]);

  const apiFetch = useCallback(
    async <T,>(path: string, options: ApiFetchOptions = {}): Promise<ApiFetchResult<T>> => {
      const execute = async (retriedCsrf: boolean): Promise<ApiFetchResult<T>> => {
        const method = (options.method ?? "GET").toUpperCase();
        if (!SAFE_METHODS.has(method) && !csrfStore.get() && !isDemoMode()) {
          await fetchSessionPayload();
        }

        const headers = new Headers({ Accept: "application/json" });
        if (!SAFE_METHODS.has(method)) {
          const csrf = csrfStore.get();
          if (csrf) headers.set("X-CSRF-TOKEN", csrf);
        }
        if (options.idempotencyKey) {
          headers.set("Idempotency-Key", options.idempotencyKey);
        }
        if (options.ifMatch !== undefined) {
          const val = typeof options.ifMatch === "number" ? `"${options.ifMatch}"` : options.ifMatch;
          headers.set("If-Match", val);
        }
        if (options.body !== undefined) {
          headers.set("Content-Type", "application/json");
        }

        const response = await fetch(path, {
          method,
          credentials: "include",
          cache: "no-store",
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        });

        if (!response.ok) {
          const problemError = await parseProblemResponse(response);
          if (
            response.status === 403 &&
            !SAFE_METHODS.has(method) &&
            !retriedCsrf &&
            !isDemoMode() &&
            problemError.problem.type?.includes("csrf-validation-failed")
          ) {
            const refreshed = await fetchSessionPayload(true);
            setSession(refreshed);
            return execute(true);
          }
          if (response.status === 401 && !path.startsWith("/api/v1/auth/")) {
            const refreshed = await fetchSessionPayload(true);
            setSession(refreshed);
          }
          throw problemError;
        }

        const etag = response.headers.get("ETag");
        const text = await response.text();
        const parsed = text ? (JSON.parse(text) as T) : ({} as T);
        if (
          parsed &&
          typeof parsed === "object" &&
          "csrfToken" in parsed &&
          typeof (parsed as { csrfToken?: unknown }).csrfToken === "string"
        ) {
          csrfStore.set((parsed as { csrfToken: string }).csrfToken);
        }
        return { data: parsed, etag };
      };

      return execute(false);
    },
    [csrfStore, fetchSessionPayload],
  );

  const refreshBranches = useCallback(async () => {
    if (isDemoMode() || !session?.authenticated || session.mustChangePassword) {
      setBranches([]);
      return;
    }
    try {
      const { data } = await apiFetch<{ currentBranchId: string | null; items: BranchSummary[] }>("/api/v1/branches");
      setBranches(data.items);
    } catch {
      // Keep prior branch list if background refresh fails
    }
  }, [apiFetch, session]);

  const switchBranch = useCallback(async (nextBranchId: string) => {
    if (isDemoMode()) return;
    await apiFetch("/api/v1/auth/switch-branch", {
      method: "POST",
      body: { branchId: nextBranchId },
    });
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  }, [apiFetch]);

  const createBranch = useCallback(async (input: {
    name: string;
    timeZone?: string;
    currency?: string;
    defaultCountryCode?: string;
    financialYearStartMonth?: number;
  }): Promise<BranchSummary> => {
    const { data } = await apiFetch<{ branch: BranchSummary }>("/api/v1/branches", {
      method: "POST",
      body: {
        name: input.name.trim(),
        timeZone: input.timeZone?.trim() || null,
        currency: input.currency?.trim().toUpperCase() || null,
        defaultCountryCode: input.defaultCountryCode?.trim() || null,
        financialYearStartMonth: input.financialYearStartMonth ?? null,
      },
    });
    await refreshBranches();
    return data.branch;
  }, [apiFetch, refreshBranches]);

  useEffect(() => {
    if (isDemoMode() || !session?.authenticated || session.mustChangePassword) {
      return;
    }
    let active = true;
    void apiFetch<{ currentBranchId: string | null; items: BranchSummary[] }>("/api/v1/branches")
      .then(({ data }) => {
        if (active) setBranches(data.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, session?.authenticated, session?.mustChangePassword, session?.branchId]);

  const logout = useCallback(async (options?: { redirect?: boolean }) => {
    if (isDemoMode()) return;
    try {
      await apiFetch("/api/v1/auth/logout", { method: "POST" });
    } catch {
      // Ignore network/already-expired errors and clear client session state unconditionally
    }
    csrfStore.set(null);
    setSession(null);
    setLoggedOutMarkers();
    if (options?.redirect !== false && typeof window !== "undefined") {
      window.location.replace("/login");
      return;
    }
    await refreshSession();
  }, [apiFetch, csrfStore, refreshSession]);

  useEffect(() => {
    let active = true;
    const syncSession = (force = false) => {
      void fetchSessionPayload(force).then((next) => {
        if (!active) return;
        setSession(next);
        setLoading(false);
      });
    };

    syncSession(false);

    if (isDemoMode() || typeof window === "undefined") {
      return () => {
        active = false;
      };
    }

    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted || hasLoggedOutMarker()) {
        if (hasLoggedOutMarker()) setSession(null);
        setLoading(true);
        syncSession(true);
      }
    };

    const onPopState = () => {
      if (hasLoggedOutMarker()) setSession(null);
      syncSession(true);
    };

    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      if (hasLoggedOutMarker()) {
        setSession(null);
      } else if (Date.now() - lastSessionCheckAtRef.current < 2000) {
        return;
      }
      syncSession(true);
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key === LOGOUT_EVENT_STORAGE_KEY && event.newValue) {
        csrfStore.set(null);
        setSession(null);
        setLoading(false);
        const path = window.location.pathname;
        if (!["/", "/login", "/setup", "/offline", "/403", "/404"].includes(path)) {
          window.location.replace("/login");
        }
      }
    };

    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("popstate", onPopState);
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener("storage", onStorage);

    return () => {
      active = false;
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener("storage", onStorage);
    };
  }, [csrfStore, fetchSessionPayload]);

  const value = useMemo<SessionContextValue>(
    () => ({
      loading,
      authenticated: Boolean(session?.authenticated),
      mustChangePassword: Boolean(session?.mustChangePassword),
      online,
      user: session?.user ?? null,
      branchId: session?.branchId ?? null,
      branchName: session?.branchName ?? null,
      branches,
      refreshSession,
      refreshBranches,
      switchBranch,
      createBranch,
      getCsrfToken,
      setCsrfToken,
      logout,
      apiFetch,
      apiClient,
    }),
    [loading, session, online, branches, refreshSession, refreshBranches, switchBranch, createBranch, getCsrfToken, setCsrfToken, logout, apiFetch, apiClient],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  return (
    <OnlineStatusProvider>
      <SessionProviderInner>{children}</SessionProviderInner>
    </OnlineStatusProvider>
  );
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error("useSession must be used inside SessionProvider");
  }
  return ctx;
}

export { ApiProblemError };
