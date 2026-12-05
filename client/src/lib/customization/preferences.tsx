"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { useTheme } from "@/lib/theme/theme-context";

export type AccentPreset = "violet" | "emerald" | "sky" | "amber" | "rose";

export type DashboardSectionId =
  | "kpis"
  | "frontDesk"
  | "revenueAndAttention"
  | "scheduleAndAttendance"
  | "quickActions"
  | "activity"
  | "forecastAndInsights";

export type SectionViewKey =
  | "members"
  | "attendance"
  | "classes"
  | "billing"
  | "plans"
  | "renewals"
  | "leads"
  | "trainers"
  | "audit";

export interface SectionViewPreference {
  hiddenColumns: string[];
  density: "comfortable" | "compact";
  pageSize: 20 | 30 | 50;
  defaultFilter: string;
}

export interface WorkspacePreferences {
  version: 1;
  accentPreset: AccentPreset;
  brandTagline: string;
  primaryAddRoute: "/enroll" | "/members/new";
  nav: {
    hiddenHrefs: string[];
    pinnedHrefs: string[];
    collapsedGroups: Record<string, boolean>;
  };
  dashboard: {
    sectionOrder: DashboardSectionId[];
    hiddenSections: DashboardSectionId[];
    quickActionHrefs: string[];
  };
  views: Record<SectionViewKey, SectionViewPreference>;
}

export const ALL_DASHBOARD_SECTIONS: { id: DashboardSectionId; label: string; description: string }[] = [
  { id: "kpis", label: "Key Business Metrics (KPIs)", description: "Active members, attendance, revenue, and open dues cards" },
  { id: "frontDesk", label: "Front-Desk Check-In & Instructions", description: "Live reception member check-in box, instructions, and launch checklist" },
  { id: "revenueAndAttention", label: "Revenue Chart & Attention Center", description: "Revenue performance graph and follow-up/maintenance alerts" },
  { id: "scheduleAndAttendance", label: "Today's Schedule & Attendance Trend", description: "Upcoming group sessions and weekly Mon-Sun comparison" },
  { id: "quickActions", label: "Quick Actions Strip", description: "One-click workflow shortcut bar" },
  { id: "activity", label: "Live Activity Feed", description: "Recent gym check-ins, payments, and audit events" },
  { id: "forecastAndInsights", label: "Growth Forecast & Insights", description: "30-day renewal outlook and operational signals" },
];

export const ALL_QUICK_ACTIONS: { label: string; href: string }[] = [
  { label: "Add Member", href: "/enroll" },
  { label: "New Profile Only", href: "/members/new" },
  { label: "Check In", href: "/attendance" },
  { label: "Billing", href: "/billing" },
  { label: "Plans", href: "/plans" },
  { label: "New Class", href: "/classes/new" },
  { label: "Trainers", href: "/trainers" },
  { label: "Renewals", href: "/renewals" },
  { label: "Add lead", href: "/leads" },
  { label: "Staff", href: "/accounts" },
  { label: "Import CSV", href: "/members/import" },
  { label: "Reports", href: "/reports" },
];

export const DEFAULT_QUICK_ACTION_HREFS = [
  "/enroll",
  "/attendance",
  "/billing",
  "/classes/new",
  "/trainers",
  "/leads",
  "/members/import",
];

export function createDefaultPreferences(): WorkspacePreferences {
  return {
    version: 1,
    accentPreset: "violet",
    brandTagline: "BUSINESS, IN MOTION",
    primaryAddRoute: "/enroll",
    nav: {
      hiddenHrefs: [],
      pinnedHrefs: [],
      collapsedGroups: {
        "Training & Floor": true,
        Administration: true,
      },
    },
    dashboard: {
      sectionOrder: [
        "kpis",
        "frontDesk",
        "revenueAndAttention",
        "scheduleAndAttendance",
        "quickActions",
        "activity",
        "forecastAndInsights",
      ],
      hiddenSections: [],
      quickActionHrefs: [...DEFAULT_QUICK_ACTION_HREFS],
    },
    views: {
      members: { hiddenColumns: [], density: "comfortable", pageSize: 50, defaultFilter: "all" },
      attendance: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
      classes: { hiddenColumns: [], density: "comfortable", pageSize: 50, defaultFilter: "week" },
      billing: { hiddenColumns: [], density: "comfortable", pageSize: 50, defaultFilter: "outstanding" },
      plans: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
      renewals: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "14" },
      leads: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
      trainers: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
      audit: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
    },
  };
}

export const ACCENT_PRESET_TOKENS: Record<
  AccentPreset,
  {
    label: string;
    swatch: string;
    dark: Record<string, string>;
    light: Record<string, string>;
  }
> = {
  violet: {
    label: "Lavender Violet (Default)",
    swatch: "#8B7FE8",
    dark: {
      "--color-accent": "#D9CFFF",
      "--color-accent-ink": "#171422",
      "--color-accent-hover": "#E6DFFF",
      "--color-accent-soft": "rgba(124, 111, 214, 0.24)",
      "--color-accent-text": "#C5B9FF",
    },
    light: {
      "--color-accent": "#5B4FD6",
      "--color-accent-ink": "#FFFFFF",
      "--color-accent-hover": "#4A3EC4",
      "--color-accent-soft": "rgba(91, 79, 214, 0.12)",
      "--color-accent-text": "#4B3EC4",
    },
  },
  emerald: {
    label: "Performance Emerald",
    swatch: "#10B981",
    dark: {
      "--color-accent": "#6EE7B7",
      "--color-accent-ink": "#06281E",
      "--color-accent-hover": "#A7F3D0",
      "--color-accent-soft": "rgba(16, 185, 129, 0.20)",
      "--color-accent-text": "#6EE7B7",
    },
    light: {
      "--color-accent": "#047857",
      "--color-accent-ink": "#FFFFFF",
      "--color-accent-hover": "#065F46",
      "--color-accent-soft": "rgba(4, 120, 87, 0.12)",
      "--color-accent-text": "#065F46",
    },
  },
  sky: {
    label: "Electric Sky",
    swatch: "#0EA5E9",
    dark: {
      "--color-accent": "#7DD3FC",
      "--color-accent-ink": "#082032",
      "--color-accent-hover": "#BAE6FD",
      "--color-accent-soft": "rgba(56, 189, 248, 0.20)",
      "--color-accent-text": "#7DD3FC",
    },
    light: {
      "--color-accent": "#0369A1",
      "--color-accent-ink": "#FFFFFF",
      "--color-accent-hover": "#075985",
      "--color-accent-soft": "rgba(3, 105, 161, 0.12)",
      "--color-accent-text": "#0369A1",
    },
  },
  amber: {
    label: "Iron Amber",
    swatch: "#F59E0B",
    dark: {
      "--color-accent": "#FCD34D",
      "--color-accent-ink": "#271603",
      "--color-accent-hover": "#FDE68A",
      "--color-accent-soft": "rgba(245, 158, 11, 0.20)",
      "--color-accent-text": "#FCD34D",
    },
    light: {
      "--color-accent": "#B45309",
      "--color-accent-ink": "#FFFFFF",
      "--color-accent-hover": "#92400E",
      "--color-accent-soft": "rgba(180, 83, 9, 0.12)",
      "--color-accent-text": "#92400E",
    },
  },
  rose: {
    label: "Pulse Crimson",
    swatch: "#F43F5E",
    dark: {
      "--color-accent": "#FDA4AF",
      "--color-accent-ink": "#2C0B14",
      "--color-accent-hover": "#FECDD3",
      "--color-accent-soft": "rgba(244, 63, 94, 0.20)",
      "--color-accent-text": "#FDA4AF",
    },
    light: {
      "--color-accent": "#BE123C",
      "--color-accent-ink": "#FFFFFF",
      "--color-accent-hover": "#9F1239",
      "--color-accent-soft": "rgba(190, 18, 60, 0.12)",
      "--color-accent-text": "#BE123C",
    },
  },
};

const VALID_SECTION_IDS = new Set<DashboardSectionId>(ALL_DASHBOARD_SECTIONS.map((s) => s.id));

export function normalizePreferences(raw: unknown, fallbackBase?: WorkspacePreferences): WorkspacePreferences {
  const base = fallbackBase ?? createDefaultPreferences();
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Partial<WorkspacePreferences>;

  const rawAccent = obj.accentPreset;
  const accentPreset: AccentPreset =
    rawAccent && rawAccent in ACCENT_PRESET_TOKENS ? rawAccent : base.accentPreset;

  const brandTagline =
    typeof obj.brandTagline === "string"
      ? obj.brandTagline.slice(0, 48)
      : base.brandTagline;

  const primaryAddRoute: "/enroll" | "/members/new" =
    obj.primaryAddRoute === "/members/new" ? "/members/new" : obj.primaryAddRoute === "/enroll" ? "/enroll" : base.primaryAddRoute;

  const rawNav = obj.nav && typeof obj.nav === "object" ? obj.nav : undefined;
  const navHidden = Array.isArray(rawNav?.hiddenHrefs)
    ? rawNav.hiddenHrefs.filter((h): h is string => typeof h === "string" && h !== "/overview" && h !== "/settings")
    : base.nav.hiddenHrefs;
  const navPinned = Array.isArray(rawNav?.pinnedHrefs)
    ? rawNav.pinnedHrefs.filter((h): h is string => typeof h === "string")
    : base.nav.pinnedHrefs;
  const navCollapsed =
    rawNav?.collapsedGroups && typeof rawNav.collapsedGroups === "object"
      ? { ...base.nav.collapsedGroups, ...rawNav.collapsedGroups }
      : base.nav.collapsedGroups;

  const rawDash = obj.dashboard && typeof obj.dashboard === "object" ? obj.dashboard : undefined;
  const providedOrder = Array.isArray(rawDash?.sectionOrder)
    ? rawDash.sectionOrder.filter((id): id is DashboardSectionId => VALID_SECTION_IDS.has(id as DashboardSectionId))
    : [];
  const mergedOrder: DashboardSectionId[] = [
    ...providedOrder,
    ...base.dashboard.sectionOrder.filter((id) => !providedOrder.includes(id)),
  ];
  const dashHidden = Array.isArray(rawDash?.hiddenSections)
    ? rawDash.hiddenSections.filter((id): id is DashboardSectionId => VALID_SECTION_IDS.has(id as DashboardSectionId))
    : base.dashboard.hiddenSections;
  const quickActionHrefs = Array.isArray(rawDash?.quickActionHrefs)
    ? rawDash.quickActionHrefs.filter((h): h is string => typeof h === "string")
    : base.dashboard.quickActionHrefs;

  const rawViews = obj.views && typeof obj.views === "object" ? obj.views : undefined;
  const views = { ...base.views };
  for (const key of Object.keys(base.views) as SectionViewKey[]) {
    const incoming = rawViews?.[key];
    if (incoming && typeof incoming === "object") {
      views[key] = {
        hiddenColumns: Array.isArray(incoming.hiddenColumns)
          ? incoming.hiddenColumns.filter((c): c is string => typeof c === "string")
          : base.views[key].hiddenColumns,
        density: incoming.density === "compact" ? "compact" : "comfortable",
        pageSize: incoming.pageSize === 20 || incoming.pageSize === 30 || incoming.pageSize === 50
          ? incoming.pageSize
          : base.views[key].pageSize,
        defaultFilter: typeof incoming.defaultFilter === "string"
          ? incoming.defaultFilter
          : base.views[key].defaultFilter,
      };
    }
  }

  return {
    version: 1,
    accentPreset,
    brandTagline,
    primaryAddRoute,
    nav: {
      hiddenHrefs: Array.from(new Set(navHidden)),
      pinnedHrefs: Array.from(new Set(navPinned)),
      collapsedGroups: navCollapsed,
    },
    dashboard: {
      sectionOrder: mergedOrder,
      hiddenSections: Array.from(new Set(dashHidden)),
      quickActionHrefs: Array.from(new Set(quickActionHrefs)),
    },
    views,
  };
}

function getStorageKey(branchId: string | null): string {
  const mode = isDemoMode() ? "demo" : "server";
  return `forge.workspace.prefs.v1.${mode}.${branchId ?? "default"}`;
}

function readStoredPrefs(key: string, fallbackBase: WorkspacePreferences): WorkspacePreferences {
  if (typeof window === "undefined") return fallbackBase;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallbackBase;
    return normalizePreferences(JSON.parse(raw), fallbackBase);
  } catch {
    return fallbackBase;
  }
}

interface CustomizationContextValue {
  prefs: WorkspacePreferences;
  branchDefaults: WorkspacePreferences | null;
  savingBranchDefaults: boolean;
  updatePrefs: (updater: (prev: WorkspacePreferences) => WorkspacePreferences) => void;
  updateSectionView: (key: SectionViewKey, patch: Partial<SectionViewPreference>) => void;
  resetSectionView: (key: SectionViewKey) => void;
  resetPrefs: () => void;
  saveAsBranchDefaults: () => Promise<void>;
  getSectionView: (key: SectionViewKey) => SectionViewPreference;
}

const CustomizationContext = createContext<CustomizationContextValue | null>(null);

export function CustomizationProvider({ children }: { children: React.ReactNode }) {
  const { authenticated, branchId, user, apiFetch } = useSession();
  const { resolved: resolvedTheme } = useTheme();
  const demo = isDemoMode();

  const [branchDefaults, setBranchDefaults] = useState<WorkspacePreferences | null>(null);
  const [localOverride, setLocalOverride] = useState<{ key: string; prefs: WorkspacePreferences } | null>(null);
  const [savingBranchDefaults, setSavingBranchDefaults] = useState(false);

  const storageKey = getStorageKey(demo ? "demo" : branchId);

  useEffect(() => {
    if (demo || !authenticated || !branchId) return;
    let active = true;
    void apiFetch<{ branchId: string; preferencesJson: string }>("/api/v1/preferences")
      .then(({ data }) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(data.preferencesJson || "{}") as unknown;
          setBranchDefaults(normalizePreferences(parsed));
        } catch {
          setBranchDefaults(createDefaultPreferences());
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo]);

  // Hydrate client localStorage after mount asynchronously to preserve SSR zero-mismatch
  useEffect(() => {
    const base = branchDefaults ?? createDefaultPreferences();
    const timer = window.setTimeout(() => {
      const stored = readStoredPrefs(storageKey, base);
      setLocalOverride({ key: storageKey, prefs: stored });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [branchDefaults, storageKey]);

  const effectivePrefs = useMemo(() => {
    if (localOverride && localOverride.key === storageKey) {
      return localOverride.prefs;
    }
    return branchDefaults ?? createDefaultPreferences();
  }, [branchDefaults, localOverride, storageKey]);

  // Apply chosen accent palette tokens onto :root matching resolvedTheme
  useEffect(() => {
    if (typeof document === "undefined") return;
    const preset = ACCENT_PRESET_TOKENS[effectivePrefs.accentPreset] ?? ACCENT_PRESET_TOKENS.violet;
    const palette = resolvedTheme === "light" ? preset.light : preset.dark;
    const root = document.documentElement;
    for (const [token, value] of Object.entries(palette)) {
      root.style.setProperty(token, value);
    }
  }, [effectivePrefs.accentPreset, resolvedTheme]);

  const persistLocal = useCallback(
    (next: WorkspacePreferences) => {
      setLocalOverride({ key: storageKey, prefs: next });
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
      }
    },
    [storageKey],
  );

  const updatePrefs = useCallback(
    (updater: (prev: WorkspacePreferences) => WorkspacePreferences) => {
      const current = localOverride && localOverride.key === storageKey
        ? localOverride.prefs
        : branchDefaults ?? createDefaultPreferences();
      const next = normalizePreferences(updater(current), current);
      persistLocal(next);
    },
    [branchDefaults, localOverride, persistLocal, storageKey],
  );

  const updateSectionView = useCallback(
    (key: SectionViewKey, patch: Partial<SectionViewPreference>) => {
      updatePrefs((prev) => ({
        ...prev,
        views: {
          ...prev.views,
          [key]: {
            ...prev.views[key],
            ...patch,
          },
        },
      }));
    },
    [updatePrefs],
  );

  const resetSectionView = useCallback(
    (key: SectionViewKey) => {
      const baseline = branchDefaults ?? createDefaultPreferences();
      updatePrefs((prev) => ({
        ...prev,
        views: {
          ...prev.views,
          [key]: { ...baseline.views[key] },
        },
      }));
    },
    [branchDefaults, updatePrefs],
  );

  const resetPrefs = useCallback(() => {
    const baseline = branchDefaults ?? createDefaultPreferences();
    setLocalOverride({ key: storageKey, prefs: baseline });
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // Ignore storage errors
      }
    }
  }, [branchDefaults, storageKey]);

  const saveAsBranchDefaults = useCallback(async () => {
    if (demo || !authenticated || user?.role !== "owner") return;
    setSavingBranchDefaults(true);
    try {
      const normalized = {
        ...effectivePrefs,
        brandTagline: effectivePrefs.brandTagline.trim() || "BUSINESS, IN MOTION",
      };
      const json = JSON.stringify(normalized);
      await apiFetch("/api/v1/preferences", {
        method: "PUT",
        body: { preferencesJson: json },
      });
      setBranchDefaults(normalized);
    } finally {
      setSavingBranchDefaults(false);
    }
  }, [apiFetch, authenticated, demo, effectivePrefs, user?.role]);

  const getSectionView = useCallback(
    (key: SectionViewKey) => effectivePrefs.views[key],
    [effectivePrefs],
  );

  const value = useMemo<CustomizationContextValue>(
    () => ({
      prefs: effectivePrefs,
      branchDefaults,
      savingBranchDefaults,
      updatePrefs,
      updateSectionView,
      resetSectionView,
      resetPrefs,
      saveAsBranchDefaults,
      getSectionView,
    }),
    [
      branchDefaults,
      effectivePrefs,
      getSectionView,
      resetPrefs,
      resetSectionView,
      saveAsBranchDefaults,
      savingBranchDefaults,
      updatePrefs,
      updateSectionView,
    ],
  );

  return <CustomizationContext.Provider value={value}>{children}</CustomizationContext.Provider>;
}

export function useCustomization(): CustomizationContextValue {
  const ctx = useContext(CustomizationContext);
  if (!ctx) {
    throw new Error("useCustomization must be used inside CustomizationProvider");
  }
  return ctx;
}
