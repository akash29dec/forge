"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Building2,
  Check,
  LayoutGrid,
  Layers,
  MapPin,
  Palette,
  Pin,
  Plug,
  Plus,
  RotateCcw,
  Search,
  Shield,
  SlidersHorizontal,
  UserCheck,
} from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { AccountSecurityPanels } from "@/components/settings/account-security-panels";
import { DeskLayoutControls } from "@/components/settings/desk-layout-controls";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { useTheme, type ForgeThemeMode } from "@/lib/theme/theme-context";
import {
  ACCENT_PRESET_TOKENS,
  ALL_DASHBOARD_SECTIONS,
  DEFAULT_QUICK_ACTION_HREFS,
  ROLE_PRESETS,
  useCustomization,
  type AccentPreset,
  type RolePresetId,
} from "@/lib/customization/preferences";
import { cn } from "@/lib/utils";

interface SettingsPayload {
  branch: {
    id: string;
    name: string;
    timeZone: string;
    currency: string;
    defaultCountryCode: string;
    financialYearStartMonth: number;
    version: number;
  };
  policiesJson: string;
  preferencesJson?: string;
  integrations: { name: string; status: string }[];
}

interface BranchPolicyFields {
  maxFreezeDays: number;
  graceDays: number;
  duplicateCheckInMinutes: number;
  renewalWindowDays: number;
  bookingWindowDays: number;
}

type SettingsSectionId =
  | "all"
  | "branch"
  | "locations"
  | "desk"
  | "appearance"
  | "integrations"
  | "team"
  | "account";

const DEFAULT_POLICIES: BranchPolicyFields = {
  maxFreezeDays: 30,
  graceDays: 0,
  duplicateCheckInMinutes: 60,
  renewalWindowDays: 14,
  bookingWindowDays: 14,
};

const NAV_CUSTOMIZE_ITEMS: { label: string; href: string; roles?: string[] }[] = [
  { label: "Gym Desk", href: "/overview", roles: ["owner", "manager", "reception"] },
  { label: "Members", href: "/members", roles: ["owner", "manager", "reception", "trainer"] },
  { label: "Attendance", href: "/attendance", roles: ["owner", "manager", "reception"] },
  { label: "Classes", href: "/classes" },
  { label: "Payments & Invoices", href: "/billing", roles: ["owner", "manager", "reception"] },
  { label: "Plans", href: "/plans", roles: ["owner", "manager", "reception"] },
  { label: "Renewals", href: "/renewals", roles: ["owner", "manager", "reception"] },
  { label: "Expenses", href: "/expenses", roles: ["owner", "manager"] },
  { label: "Analytics", href: "/insights", roles: ["owner", "manager"] },
  { label: "Reports", href: "/reports", roles: ["owner", "manager"] },
  { label: "Leads", href: "/leads", roles: ["owner", "manager", "reception"] },
  { label: "Trainers", href: "/trainers", roles: ["owner", "manager", "reception", "trainer"] },
  { label: "Workouts", href: "/workouts", roles: ["owner", "manager", "trainer", "member"] },
  { label: "Assessments", href: "/assessments", roles: ["owner", "manager", "trainer", "member"] },
  { label: "Inventory", href: "/inventory", roles: ["owner", "manager", "reception"] },
  { label: "Maintenance", href: "/assets", roles: ["owner", "manager", "trainer"] },
  { label: "Announcements", href: "/announcements" },
  { label: "Staff", href: "/accounts", roles: ["owner", "manager"] },
  { label: "Import CSV", href: "/members/import", roles: ["owner", "manager"] },
  { label: "Audit", href: "/audit", roles: ["owner"] },
  { label: "Retention", href: "/retention", roles: ["owner"] },
  { label: "Reconciliation", href: "/admin/reconciliation", roles: ["owner"] },
];

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function parsePoliciesJson(raw: string): BranchPolicyFields {
  try {
    const obj = JSON.parse(raw || "{}") as Partial<BranchPolicyFields>;
    return {
      maxFreezeDays: Number.isFinite(obj.maxFreezeDays) ? Number(obj.maxFreezeDays) : DEFAULT_POLICIES.maxFreezeDays,
      graceDays: Number.isFinite(obj.graceDays) ? Number(obj.graceDays) : DEFAULT_POLICIES.graceDays,
      duplicateCheckInMinutes: Number.isFinite(obj.duplicateCheckInMinutes)
        ? Number(obj.duplicateCheckInMinutes)
        : DEFAULT_POLICIES.duplicateCheckInMinutes,
      renewalWindowDays: Number.isFinite(obj.renewalWindowDays)
        ? Number(obj.renewalWindowDays)
        : DEFAULT_POLICIES.renewalWindowDays,
      bookingWindowDays: Number.isFinite(obj.bookingWindowDays)
        ? Number(obj.bookingWindowDays)
        : DEFAULT_POLICIES.bookingWindowDays,
    };
  } catch {
    return { ...DEFAULT_POLICIES };
  }
}

function SettingsHubContent() {
  const demo = isDemoMode();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const {
    user,
    authenticated,
    branchId,
    branches,
    apiFetch,
    refreshSession,
    refreshBranches,
    switchBranch,
    createBranch,
  } = useSession();
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const {
    prefs,
    branchDefaults,
    hasPersonalOverride,
    updatePrefs,
    applyRolePreset,
    resetPrefs,
    saveAsBranchDefaults,
    savingBranchDefaults,
  } = useCustomization();

  const isOwnerOrManager = demo || user?.role === "owner" || user?.role === "manager";
  const isStaff = demo || user?.role === "owner" || user?.role === "manager" || user?.role === "reception";
  const rawSection = searchParams.get("section");
  const validSections = new Set<SettingsSectionId>(
    isOwnerOrManager
      ? ["all", "branch", "locations", "desk", "appearance", "integrations", "team", "account"]
      : isStaff
        ? ["all", "desk", "appearance", "account"]
        : ["all", "appearance", "account"],
  );
  const activeSection: SettingsSectionId =
    rawSection && validSections.has(rawSection as SettingsSectionId)
      ? (rawSection as SettingsSectionId)
      : "all";

  const selectSection = (section: SettingsSectionId) => {
    const next = new URLSearchParams(searchParams.toString());
    if (section === "all") {
      next.delete("section");
    } else {
      next.set("section", section);
    }
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const [data, setData] = useState<SettingsPayload | null>(null);
  const [name, setName] = useState("");
  const [timeZone, setTimeZone] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [defaultCountryCode, setDefaultCountryCode] = useState("");
  const [fyStartMonth, setFyStartMonth] = useState<number>(4);
  const [policies, setPolicies] = useState<BranchPolicyFields>(DEFAULT_POLICIES);
  const [rawPoliciesOverride, setRawPoliciesOverride] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [prefSavedMsg, setPrefSavedMsg] = useState<string | null>(null);
  const [prefSavedErr, setPrefSavedErr] = useState<string | null>(null);
  const [deskMsg, setDeskMsg] = useState<string | null>(null);
  const [deskErr, setDeskErr] = useState<string | null>(null);
  const [settingsQuery, setSettingsQuery] = useState("");

  const [newBranchName, setNewBranchName] = useState("");
  const [newBranchTimeZone, setNewBranchTimeZone] = useState("Asia/Kolkata");
  const [newBranchCurrency, setNewBranchCurrency] = useState("INR");
  const [branchBusy, setBranchBusy] = useState(false);
  const [branchMsg, setBranchMsg] = useState<string | null>(null);
  const [branchErr, setBranchErr] = useState<string | null>(null);

  const visibleNavItems = NAV_CUSTOMIZE_ITEMS.filter((item) =>
    demo
      ? !["/portal", "/members/import", "/retention", "/admin/reconciliation"].includes(item.href)
      : !item.roles || (user?.role ? item.roles.includes(user.role) : false),
  );

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void apiFetch<SettingsPayload>("/api/v1/settings")
      .then(({ data: res }) => {
        if (!active) return;
        setData(res);
        setName(res.branch.name);
        setTimeZone(res.branch.timeZone);
        setCurrency(res.branch.currency);
        setDefaultCountryCode(res.branch.defaultCountryCode);
        setFyStartMonth(res.branch.financialYearStartMonth);
        setPolicies(parsePoliciesJson(res.policiesJson));
        setRawPoliciesOverride(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load settings.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo]);

  const effectivePoliciesJson = rawPoliciesOverride ?? JSON.stringify(policies);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setError(null);
    setSaved(null);
    const clampedPolicies: BranchPolicyFields = {
      graceDays: Math.min(60, Math.max(0, policies.graceDays || 0)),
      maxFreezeDays: Math.min(180, Math.max(0, policies.maxFreezeDays || 0)),
      duplicateCheckInMinutes: Math.min(1440, Math.max(0, policies.duplicateCheckInMinutes || 0)),
      renewalWindowDays: Math.min(90, Math.max(1, policies.renewalWindowDays || 14)),
      bookingWindowDays: Math.min(90, Math.max(1, policies.bookingWindowDays || 14)),
    };
    const finalPoliciesJson = rawPoliciesOverride ?? JSON.stringify(clampedPolicies);
    try {
      await apiFetch("/api/v1/settings", {
        method: "PATCH",
        ifMatch: data.branch.version,
        body: {
          name: name.trim(),
          timeZone: timeZone.trim(),
          currency: currency.trim().toUpperCase(),
          defaultCountryCode: defaultCountryCode.trim(),
          financialYearStartMonth: fyStartMonth,
          policiesJson: finalPoliciesJson,
        },
      });
      const { data: refreshed } = await apiFetch<SettingsPayload>("/api/v1/settings");
      setData(refreshed);
      setPolicies(parsePoliciesJson(refreshed.policiesJson));
      setRawPoliciesOverride(null);
      await Promise.all([refreshSession(), refreshBranches()]);
      setSaved("Branch settings and policies saved cleanly. Historical attendance dates remain unchanged.");
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to save settings.");
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchName.trim()) return;
    setBranchBusy(true);
    setBranchErr(null);
    setBranchMsg(null);
    try {
      const created = await createBranch({
        name: newBranchName.trim(),
        timeZone: newBranchTimeZone.trim() || "Asia/Kolkata",
        currency: newBranchCurrency.trim().toUpperCase() || "INR",
      });
      setNewBranchName("");
      setBranchMsg(`Created "${created.name}".`);
    } catch (err) {
      setBranchErr(err instanceof Error ? err.message : "Failed to create branch.");
    } finally {
      setBranchBusy(false);
    }
  };

  const sectionSearchIndex: Record<Exclude<SettingsSectionId, "all">, string> = {
    branch: "branch identity name timezone currency country financial year policy rules freeze grace duplicate check-in renewal booking horizon json",
    locations: "locations branches switch create add gym multi-branch currency",
    desk: "gym desk layout dashboard sections order kpi overview active members attendance revenue outstanding quick actions shortcuts",
    appearance: "appearance branding theme color mode dark light system obsidian studio accent palette tagline add member role presets sidebar modules pins navigation menu reset branch default",
    integrations: "integrations payments sms whatsapp email biometric access control accounting xero quickbooks not connected",
    team: "team compliance staff accounts roles csv import audit log retention privacy gdpr reconciliation",
    account: "account security password passphrase totp mfa two-factor recovery codes sign out session",
  };

  const normalizedSearch = settingsQuery.trim().toLowerCase();
  const showSection = (id: Exclude<SettingsSectionId, "all">) => {
    if (normalizedSearch) {
      return sectionSearchIndex[id].includes(normalizedSearch);
    }
    return activeSection === "all" || activeSection === id;
  };

  const visibleMatchedCount = (
    ["branch", "locations", "desk", "appearance", "integrations", "team", "account"] as const
  ).filter((id) => {
    if (id === "branch" || id === "locations" || id === "integrations" || id === "team") {
      return isOwnerOrManager && showSection(id);
    }
    if (id === "desk") return isStaff && showSection(id);
    return showSection(id);
  }).length;

  const railItems: {
    group: string;
    items: { id: SettingsSectionId; label: string; badge?: string; icon: React.ComponentType<{ className?: string }> }[];
  }[] = [
    ...(isOwnerOrManager
      ? [
          {
            group: "Workspace",
            items: [
              { id: "branch" as const, label: "Branch & Policies", icon: Building2 },
              {
                id: "locations" as const,
                label: "Locations",
                badge: !demo && branches.length > 1 ? String(branches.length) : undefined,
                icon: MapPin,
              },
              { id: "integrations" as const, label: "Integrations", icon: Plug },
              { id: "team" as const, label: "Team & Compliance", icon: Shield },
            ],
          },
        ]
      : []),
    {
      group: "Personal",
      items: [
        ...(isStaff ? [{ id: "desk" as const, label: "Gym Desk Layout", icon: LayoutGrid }] : []),
        { id: "appearance" as const, label: "Appearance & Menu", icon: Palette },
        { id: "account" as const, label: "Account & Security", icon: UserCheck },
      ],
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        subtitle="Unified control center for branch rules, locations, appearance, navigation, and account preferences"
      />

      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {saved ? (
        <p role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">
          {saved}
        </p>
      ) : null}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {/* Left Settings Rail (Desktop) + Horizontal Pills (Mobile/Tablet) */}
        <aside className="shrink-0 lg:sticky lg:top-20 lg:w-64" aria-label="Settings sections">
          <div className="space-y-3 rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-2.5">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-text-secondary)]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Filter settings"
                value={settingsQuery}
                onChange={(e) => setSettingsQuery(e.target.value)}
                placeholder="Filter settings..."
                className="min-h-9 w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] py-1.5 pr-2.5 pl-8 text-xs text-[var(--color-text-primary)]"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setSettingsQuery("");
                selectSection("all");
              }}
              aria-current={activeSection === "all" && !normalizedSearch ? "page" : undefined}
              className={cn(
                "flex min-h-10 w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors",
                activeSection === "all" && !normalizedSearch
                  ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
                  : "text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]",
              )}
            >
              <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>All settings</span>
            </button>

            {railItems.map((group) => (
              <div key={group.group} className="space-y-1 border-t border-[var(--color-border)] pt-2.5">
                <p className="px-3 pb-0.5 text-[10px] font-semibold tracking-wider text-[var(--color-text-secondary)] uppercase">
                  {group.group}
                </p>
                <div className="flex flex-wrap gap-1 lg:flex-col">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = !normalizedSearch && activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSettingsQuery("");
                          selectSection(item.id);
                        }}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex min-h-9 items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-left text-xs font-medium transition-colors lg:w-full",
                          active
                            ? "bg-[var(--color-accent-soft)] font-semibold text-[var(--color-accent-text)]"
                            : "text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]",
                        )}
                      >
                        <span className="flex items-center gap-2">
                          <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{item.label}</span>
                        </span>
                        {item.badge ? (
                          <span className="rounded-md bg-[var(--color-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-accent-text)] tabular-nums">
                            {item.badge}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* Main Settings Content Column */}
        <div className="min-w-0 flex-1 space-y-6">
          {visibleMatchedCount === 0 ? (
            <Card className="space-y-3 py-8 text-center">
              <p className="text-sm font-medium text-[var(--color-text-primary)]">
                No settings match &ldquo;{settingsQuery.trim()}&rdquo;.
              </p>
              <div>
                <Button type="button" variant="secondary" onClick={() => setSettingsQuery("")}>
                  Clear settings filter
                </Button>
              </div>
            </Card>
          ) : null}
          {/* 1. Branch Identity & Operational Policies */}
          {isOwnerOrManager && showSection("branch") ? (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Branch Identity &amp; Operational Rules</CardTitle>
                  <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                    Configure timezone, currency, and attendance/renewal policy windows for the active branch.
                  </p>
                </div>
                {data ? <StatusBadge tone="active" label={`v${data.branch.version}`} /> : null}
              </div>

              {demo ? (
                <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
                  Branch timezone, currency, and operational policies are server-managed in Server Mode. Use Appearance &amp; Menu below to customize your workspace in Demo Mode.
                </p>
              ) : !data && !error ? (
                <div role="status" className="space-y-3" aria-busy="true" aria-label="Loading branch settings">
                  <div className="h-11 animate-pulse rounded-md bg-[var(--color-bg-subtle)]" />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="h-11 animate-pulse rounded-md bg-[var(--color-bg-subtle)]" />
                    <div className="h-11 animate-pulse rounded-md bg-[var(--color-bg-subtle)]" />
                  </div>
                  <div className="h-36 animate-pulse rounded-xl bg-[var(--color-bg-subtle)]" />
                </div>
              ) : (
                <form onSubmit={handleSave} className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label htmlFor="set-name" className="mb-1 block text-xs font-medium">
                        Branch name
                      </label>
                      <input
                        id="set-name"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        disabled={user?.role !== "owner"}
                        className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="set-tz" className="mb-1 block text-xs font-medium">
                        IANA time zone
                      </label>
                      <input
                        id="set-tz"
                        value={timeZone}
                        onChange={(e) => setTimeZone(e.target.value)}
                        disabled={user?.role !== "owner"}
                        className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="set-cc" className="mb-1 block text-xs font-medium">
                        Default country code
                      </label>
                      <input
                        id="set-cc"
                        value={defaultCountryCode}
                        onChange={(e) => setDefaultCountryCode(e.target.value)}
                        disabled={user?.role !== "owner"}
                        className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="set-curr" className="mb-1 block text-xs font-medium">
                        Currency (3-letter ISO)
                      </label>
                      <input
                        id="set-curr"
                        maxLength={3}
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                        disabled={user?.role !== "owner"}
                        className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 font-mono text-sm uppercase"
                      />
                    </div>
                    <div>
                      <label htmlFor="set-fy" className="mb-1 block text-xs font-medium">
                        Financial year start month
                      </label>
                      <select
                        id="set-fy"
                        value={fyStartMonth}
                        onChange={(e) => setFyStartMonth(Number(e.target.value))}
                        disabled={user?.role !== "owner"}
                        className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                      >
                        {MONTHS.map((m, idx) => (
                          <option key={m} value={idx + 1}>
                            {idx + 1} — {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5">
                    <p className="text-xs font-semibold text-[var(--color-text-primary)]">Gym Policy Rules</p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="pol-grace" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                          Membership grace days
                        </label>
                        <input
                          id="pol-grace"
                          type="number"
                          min={0}
                          max={60}
                          value={policies.graceDays}
                          disabled={user?.role !== "owner"}
                          onChange={(e) => {
                            setRawPoliciesOverride(null);
                            setPolicies((p) => ({ ...p, graceDays: Math.max(0, Number(e.target.value) || 0) }));
                          }}
                          className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="pol-freeze" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                          Max freeze days / cycle
                        </label>
                        <input
                          id="pol-freeze"
                          type="number"
                          min={0}
                          max={180}
                          value={policies.maxFreezeDays}
                          disabled={user?.role !== "owner"}
                          onChange={(e) => {
                            setRawPoliciesOverride(null);
                            setPolicies((p) => ({ ...p, maxFreezeDays: Math.max(0, Number(e.target.value) || 0) }));
                          }}
                          className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="pol-dup" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                          Duplicate check-in cooldown (min)
                        </label>
                        <input
                          id="pol-dup"
                          type="number"
                          min={0}
                          max={1440}
                          value={policies.duplicateCheckInMinutes}
                          disabled={user?.role !== "owner"}
                          onChange={(e) => {
                            setRawPoliciesOverride(null);
                            setPolicies((p) => ({
                              ...p,
                              duplicateCheckInMinutes: Math.max(0, Number(e.target.value) || 0),
                            }));
                          }}
                          className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="pol-renew" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                          Default renewal window (days)
                        </label>
                        <input
                          id="pol-renew"
                          type="number"
                          min={1}
                          max={90}
                          value={policies.renewalWindowDays === 0 ? "" : policies.renewalWindowDays}
                          disabled={user?.role !== "owner"}
                          onChange={(e) => {
                            setRawPoliciesOverride(null);
                            const raw = e.target.value;
                            setPolicies((p) => ({
                              ...p,
                              renewalWindowDays: raw === "" ? 0 : Math.min(90, Math.max(0, Number(raw) || 0)),
                            }));
                          }}
                          onBlur={() =>
                            setPolicies((p) => ({
                              ...p,
                              renewalWindowDays: Math.min(90, Math.max(1, p.renewalWindowDays || 14)),
                            }))
                          }
                          className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="pol-book" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                          Class booking horizon (days)
                        </label>
                        <input
                          id="pol-book"
                          type="number"
                          min={1}
                          max={90}
                          value={policies.bookingWindowDays === 0 ? "" : policies.bookingWindowDays}
                          disabled={user?.role !== "owner"}
                          onChange={(e) => {
                            setRawPoliciesOverride(null);
                            const raw = e.target.value;
                            setPolicies((p) => ({
                              ...p,
                              bookingWindowDays: raw === "" ? 0 : Math.min(90, Math.max(0, Number(raw) || 0)),
                            }));
                          }}
                          onBlur={() =>
                            setPolicies((p) => ({
                              ...p,
                              bookingWindowDays: Math.min(90, Math.max(1, p.bookingWindowDays || 14)),
                            }))
                          }
                          className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm tabular-nums"
                        />
                      </div>
                    </div>
                  </div>

                  <details className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3">
                    <summary className="cursor-pointer text-xs font-semibold text-[var(--color-text-primary)]">
                      Inspect raw policy JSON
                    </summary>
                    <div className="mt-2">
                      <label htmlFor="set-pol" className="sr-only">
                        Raw branch policy JSON
                      </label>
                      <textarea
                        id="set-pol"
                        rows={3}
                        value={effectivePoliciesJson}
                        onChange={(e) => setRawPoliciesOverride(e.target.value)}
                        disabled={user?.role !== "owner"}
                        className="w-full rounded-lg border border-[var(--color-border)] px-3 py-2 font-mono text-xs"
                      />
                    </div>
                  </details>

                  {user?.role === "owner" ? (
                    <Button type="submit">Save branch settings &amp; policies</Button>
                  ) : (
                    <p className="text-xs text-[var(--color-text-secondary)]">Only Owners can modify branch settings.</p>
                  )}
                </form>
              )}
            </Card>
          ) : null}

          {/* 2. Gym Locations & Multi-Branch Management */}
          {isOwnerOrManager && showSection("locations") ? (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Gym Locations &amp; Branches</CardTitle>
                  <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                    Switch active locations or provision a new gym branch. Assign staff access under{" "}
                    <Link href="/accounts" className="font-semibold text-[var(--color-accent-text)] hover:underline">
                      Staff Accounts
                    </Link>
                    .
                  </p>
                </div>
                {!demo ? <StatusBadge tone="neutral" label={`${branches.length || 1} total`} /> : null}
              </div>

              {branchMsg ? (
                <p role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-2.5 text-xs text-[var(--color-success-text)]">
                  {branchMsg}
                </p>
              ) : null}
              {branchErr ? (
                <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-2.5 text-xs text-[var(--color-danger-text)]">
                  {branchErr}
                </p>
              ) : null}

              {demo ? (
                <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
                  Multi-branch creation and isolated branch switching run in Server Mode.
                </p>
              ) : (
                <>
                  <div className="space-y-2">
                    {branches.map((b) => (
                      <div
                        key={b.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-[var(--color-text-primary)]">{b.name}</p>
                            {b.isCurrent ? <StatusBadge tone="active" label="Current" /> : null}
                          </div>
                          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] tabular-nums">
                            {b.activeMembers} active members · {b.staffCount} staff · {b.currency}
                          </p>
                        </div>
                        {!b.isCurrent ? (
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={branchBusy}
                            onClick={async () => {
                              setBranchBusy(true);
                              try {
                                await switchBranch(b.id);
                              } finally {
                                setBranchBusy(false);
                              }
                            }}
                          >
                            Switch to branch
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  {user?.role === "owner" ? (
                    <form onSubmit={handleCreateBranch} className="space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 p-3.5">
                      <p className="text-xs font-semibold text-[var(--color-text-primary)]">Add new branch location</p>
                      <div className="grid gap-3 sm:grid-cols-4">
                        <div className="sm:col-span-2">
                          <label htmlFor="new-loc-name" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                            Location name (required)
                          </label>
                          <input
                            id="new-loc-name"
                            required
                            placeholder="e.g. Forge Downtown"
                            value={newBranchName}
                            onChange={(e) => setNewBranchName(e.target.value)}
                            className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                          />
                        </div>
                        <div>
                          <label htmlFor="new-loc-tz" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                            Time zone
                          </label>
                          <input
                            id="new-loc-tz"
                            value={newBranchTimeZone}
                            onChange={(e) => setNewBranchTimeZone(e.target.value)}
                            className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                          />
                        </div>
                        <div>
                          <label htmlFor="new-loc-curr" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                            Currency
                          </label>
                          <input
                            id="new-loc-curr"
                            maxLength={3}
                            value={newBranchCurrency}
                            onChange={(e) => setNewBranchCurrency(e.target.value.toUpperCase())}
                            className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 font-mono text-sm uppercase"
                          />
                        </div>
                      </div>
                      <Button type="submit" loading={branchBusy}>
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Create branch</span>
                      </Button>
                    </form>
                  ) : null}
                </>
              )}
            </Card>
          ) : null}

          {/* 3. Gym Desk Layout, KPI Cards & Quick Actions */}
          {isStaff && showSection("desk") ? (
            <Card className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <LayoutGrid className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                  <div>
                    <CardTitle>Gym Desk Layout &amp; Widgets</CardTitle>
                    <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                      Show, hide, and reorder Gym Desk sections, KPI cards, and Quick Action shortcuts.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDeskMsg(null);
                    setDeskErr(null);
                    const base = branchDefaults?.dashboard ?? {
                      sectionOrder: ALL_DASHBOARD_SECTIONS.map((s) => s.id),
                      hiddenSections: [],
                      hiddenKpis: [],
                      quickActionHrefs: [...DEFAULT_QUICK_ACTION_HREFS],
                    };
                    updatePrefs((prev) => ({ ...prev, dashboard: base }));
                    setDeskMsg("Desk layout reset to branch default.");
                  }}
                  className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset desk layout</span>
                </button>
              </div>

              <DeskLayoutControls
                showPresets={false}
                idPrefix="settings-desk"
                onStatusMessage={(msg) => {
                  setDeskErr(null);
                  setDeskMsg(msg);
                }}
              />

              {deskMsg ? (
                <p role="status" className="text-xs font-medium text-[var(--color-success-text)]">
                  {deskMsg}
                </p>
              ) : null}
              {deskErr ? (
                <p role="alert" className="text-xs font-medium text-[var(--color-danger-text)]">
                  {deskErr}
                </p>
              ) : null}

              {!demo && user?.role === "owner" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3">
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    Save current Gym Desk widget order as default for all branch staff.
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    loading={savingBranchDefaults}
                    onClick={async () => {
                      setDeskMsg(null);
                      setDeskErr(null);
                      try {
                        await saveAsBranchDefaults();
                        setDeskMsg("Desk layout saved as default for all branch staff.");
                      } catch (err) {
                        setDeskErr(err instanceof Error ? err.message : "Failed to save branch default.");
                      }
                    }}
                  >
                    Save Desk as branch default
                  </Button>
                </div>
              ) : null}
            </Card>
          ) : null}

          {/* 4. Appearance, Branding, Role Presets & Sidebar Menu */}
          {showSection("appearance") ? (
            <Card className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Palette className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                  <CardTitle>Appearance, Branding &amp; Sidebar Navigation</CardTitle>
                  {!demo ? (
                    <StatusBadge
                      tone={hasPersonalOverride ? "active" : "neutral"}
                      label={hasPersonalOverride ? "Synced to account" : "Branch default"}
                    />
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPrefSavedMsg(null);
                    setPrefSavedErr(null);
                    setThemeMode("dark");
                    resetPrefs();
                    setPrefSavedMsg("Workspace UI preferences reset to defaults.");
                  }}
                  className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset UI defaults</span>
                </button>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="pref-theme" className="mb-1 block text-xs font-medium">
                    Color mode
                  </label>
                  <select
                    id="pref-theme"
                    value={themeMode}
                    onChange={(e) => setThemeMode(e.target.value as ForgeThemeMode)}
                    className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                  >
                    <option value="dark">Obsidian Dark</option>
                    <option value="light">Studio Light</option>
                    <option value="system">System Preference</option>
                  </select>
                </div>

                {isStaff ? (
                  <div>
                    <label htmlFor="pref-add-route" className="mb-1 block text-xs font-medium">
                      Top bar &ldquo;+ Add Member&rdquo; target
                    </label>
                    <select
                      id="pref-add-route"
                      value={prefs.primaryAddRoute}
                      onChange={(e) =>
                        updatePrefs((prev) => ({
                          ...prev,
                          primaryAddRoute: e.target.value === "/members/new" ? "/members/new" : "/enroll",
                        }))
                      }
                      className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                    >
                      <option value="/enroll">Full Enrollment (/enroll)</option>
                      <option value="/members/new">Profile Only (/members/new)</option>
                    </select>
                  </div>
                ) : null}

                <div className="sm:col-span-2">
                  <label htmlFor="pref-tagline" className="mb-1 block text-xs font-medium">
                    Sidebar brand tagline
                  </label>
                  <input
                    id="pref-tagline"
                    maxLength={48}
                    value={prefs.brandTagline}
                    onChange={(e) =>
                      updatePrefs((prev) => ({
                        ...prev,
                        brandTagline: e.target.value,
                      }))
                    }
                    placeholder="BUSINESS, IN MOTION"
                    className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                  />
                </div>
              </div>

              {isStaff ? (
                <div>
                  <p className="mb-2 text-xs font-semibold text-[var(--color-text-primary)]">Role workflow presets</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(Object.keys(ROLE_PRESETS) as RolePresetId[]).map((presetKey) => {
                      const spec = ROLE_PRESETS[presetKey];
                      return (
                        <button
                          key={presetKey}
                          type="button"
                          onClick={() => {
                            setPrefSavedMsg(null);
                            setPrefSavedErr(null);
                            applyRolePreset(presetKey);
                            setPrefSavedMsg(`Applied "${spec.label}" preset across Gym Desk and navigation.`);
                          }}
                          className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2 text-left transition-colors hover:border-[var(--color-accent)] hover:bg-[var(--color-accent-soft)]/50"
                        >
                          <p className="text-xs font-semibold text-[var(--color-text-primary)]">{spec.label}</p>
                          <p className="mt-0.5 text-[11px] leading-snug text-[var(--color-text-secondary)]">
                            {spec.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div>
                <p className="mb-2 text-xs font-semibold text-[var(--color-text-primary)]">Accent theme palette</p>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(ACCENT_PRESET_TOKENS) as AccentPreset[]).map((presetKey) => {
                    const preset = ACCENT_PRESET_TOKENS[presetKey];
                    const active = prefs.accentPreset === presetKey;
                    return (
                      <button
                        key={presetKey}
                        type="button"
                        onClick={() => updatePrefs((prev) => ({ ...prev, accentPreset: presetKey }))}
                        className={`inline-flex min-h-9 items-center gap-2 rounded-xl border px-3 text-xs font-medium transition-colors ${
                          active
                            ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-text-primary)]"
                            : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                        }`}
                      >
                        <span
                          className="h-3.5 w-3.5 rounded-full border border-[var(--color-border-strong)]"
                          style={{ backgroundColor: preset.swatch }}
                          aria-hidden="true"
                        />
                        <span>{preset.label.split(" ")[0]}</span>
                        {active ? <Check className="h-3 w-3 text-[var(--color-accent-text)]" aria-hidden="true" /> : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
                    <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                      Sidebar modules &amp; pins ({visibleNavItems.filter((item) => !prefs.nav.hiddenHrefs.includes(item.href)).length} visible, {prefs.nav.pinnedHrefs.length} pinned)
                    </p>
                  </div>
                </div>
                <div className="grid max-h-64 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                  {visibleNavItems.map((item) => {
                    const locked = item.href === "/overview";
                    const visible = !prefs.nav.hiddenHrefs.includes(item.href);
                    const pinned = prefs.nav.pinnedHrefs.includes(item.href);
                    return (
                      <div
                        key={item.href}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-1.5 text-xs"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 font-medium text-[var(--color-text-primary)]">
                          <input
                            type="checkbox"
                            checked={visible}
                            disabled={locked}
                            onChange={(e) => {
                              if (locked) return;
                              updatePrefs((prev) => ({
                                ...prev,
                                nav: {
                                  ...prev.nav,
                                  hiddenHrefs: e.target.checked
                                    ? prev.nav.hiddenHrefs.filter((h) => h !== item.href)
                                    : Array.from(new Set([...prev.nav.hiddenHrefs, item.href])),
                                },
                              }));
                            }}
                          />
                          <span className="truncate">{item.label}</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            updatePrefs((prev) => ({
                              ...prev,
                              nav: {
                                ...prev.nav,
                                pinnedHrefs: pinned
                                  ? prev.nav.pinnedHrefs.filter((h) => h !== item.href)
                                  : Array.from(new Set([...prev.nav.pinnedHrefs, item.href])),
                              },
                            }));
                          }}
                          aria-pressed={pinned}
                          className={cn(
                            "inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors",
                            pinned
                              ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
                              : "border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
                          )}
                        >
                          <Pin className="h-3 w-3" aria-hidden="true" />
                          <span>{pinned ? "Pinned" : "Pin"}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {prefSavedMsg ? (
                <p role="status" className="text-xs font-medium text-[var(--color-success-text)]">
                  {prefSavedMsg}
                </p>
              ) : null}
              {prefSavedErr ? (
                <p role="alert" className="text-xs font-medium text-[var(--color-danger-text)]">
                  {prefSavedErr}
                </p>
              ) : null}

              {!demo && user?.role === "owner" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3">
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    Push current appearance, sidebar modules, and table layouts as defaults for all branch staff.
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    loading={savingBranchDefaults}
                    onClick={async () => {
                      setPrefSavedMsg(null);
                      setPrefSavedErr(null);
                      try {
                        await saveAsBranchDefaults();
                        setPrefSavedMsg("Branch UI defaults saved for all staff.");
                      } catch (err) {
                        setPrefSavedErr(err instanceof Error ? err.message : "Failed to save branch defaults.");
                      }
                    }}
                  >
                    Save as branch default
                  </Button>
                </div>
              ) : null}
            </Card>
          ) : null}

          {/* 4. External Integrations */}
          {isOwnerOrManager && showSection("integrations") ? (
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>External Integrations</CardTitle>
                  <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                    External payment, messaging, biometric, and accounting connectors remain disconnected by default through M4.
                  </p>
                </div>
              </div>
              {demo ? (
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Connector statuses are monitored live in Server Mode.
                </p>
              ) : !data && error ? (
                <p role="alert" className="text-xs text-[var(--color-danger-text)]">
                  {error}
                </p>
              ) : !data ? (
                <p className="text-xs text-[var(--color-text-secondary)]">Loading connector statuses...</p>
              ) : (
                <ul className="grid gap-3 md:grid-cols-2">
                  {data.integrations.map((item) => (
                    <li
                      key={item.name}
                      className="flex items-center justify-between rounded-md border border-[var(--color-border)] p-3 text-sm"
                    >
                      <span className="font-medium">{item.name}</span>
                      <StatusBadge tone="neutral" label={item.status} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ) : null}

          {/* 5. Team, Data & Compliance Directory */}
          {isOwnerOrManager && showSection("team") ? (
            <Card className="space-y-3">
              <div>
                <CardTitle>Team, Data &amp; Compliance Tools</CardTitle>
                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                  Central shortcuts for staff provisioning, audit records, imports, and operational integrity checks.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Link
                  href="/accounts"
                  className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5 transition-colors hover:border-[var(--color-accent)]"
                >
                  <p className="text-sm font-semibold text-[var(--color-text-primary)]">Staff Accounts &amp; Roles</p>
                  <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                    Create staff logins, assign branches, reset passwords, and revoke sessions.
                  </p>
                </Link>
                <Link
                  href="/members/import"
                  className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5 transition-colors hover:border-[var(--color-accent)]"
                >
                  <p className="text-sm font-semibold text-[var(--color-text-primary)]">Bulk CSV Member Import</p>
                  <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                    Two-step validated preview and import for migrating existing member rosters.
                  </p>
                </Link>
                {demo || user?.role === "owner" ? (
                  <>
                    <Link
                      href="/audit"
                      className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5 transition-colors hover:border-[var(--color-accent)]"
                    >
                      <p className="text-sm font-semibold text-[var(--color-text-primary)]">Audit Log</p>
                      <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                        Append-only ledger of security, preference, billing, and membership events.
                      </p>
                    </Link>
                    <Link
                      href="/retention"
                      className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5 transition-colors hover:border-[var(--color-accent)]"
                    >
                      <p className="text-sm font-semibold text-[var(--color-text-primary)]">Health Retention &amp; Privacy</p>
                      <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                        Manage member consent, assessment privacy, and GDPR anonymization requests.
                      </p>
                    </Link>
                    <Link
                      href="/admin/reconciliation"
                      className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5 transition-colors hover:border-[var(--color-accent)] sm:col-span-2"
                    >
                      <p className="text-sm font-semibold text-[var(--color-text-primary)]">Financial Reconciliation</p>
                      <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                        Inspect ledger invariants, open balance discrepancies, and settlement checks.
                      </p>
                    </Link>
                  </>
                ) : null}
              </div>
            </Card>
          ) : null}

          {/* 7. Personal Account, Password & Two-Factor Authentication */}
          {showSection("account") ? <AccountSecurityPanels /> : null}
        </div>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading settings...</p>}>
      <SettingsHubContent />
    </Suspense>
  );
}
