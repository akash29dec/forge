"use client";

import React, { useEffect, useState } from "react";
import { Check, Palette, RotateCcw, SlidersHorizontal } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { useTheme, type ForgeThemeMode } from "@/lib/theme/theme-context";
import {
  ACCENT_PRESET_TOKENS,
  useCustomization,
  type AccentPreset,
} from "@/lib/customization/preferences";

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

const DEFAULT_POLICIES: BranchPolicyFields = {
  maxFreezeDays: 30,
  graceDays: 0,
  duplicateCheckInMinutes: 60,
  renewalWindowDays: 14,
  bookingWindowDays: 14,
};

const NAV_CUSTOMIZE_ITEMS: { label: string; href: string; roles?: string[] }[] = [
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

export default function SettingsPage() {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch, refreshSession, refreshBranches } = useSession();
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const {
    prefs,
    updatePrefs,
    resetPrefs,
    saveAsBranchDefaults,
    savingBranchDefaults,
  } = useCustomization();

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
  }, [apiFetch, authenticated, demo]);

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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Branch Settings & Customization"
        subtitle="Configure branch policies, currency, branding, sidebar visibility, and workspace defaults"
      />

      {error ? <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">{error}</p> : null}
      {saved ? <p role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">{saved}</p> : null}

      <div className="grid gap-6 xl:grid-cols-12">
        {/* Left: Server Branch Configuration & Structured Policies */}
        <Card className="space-y-4 xl:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Branch Identity &amp; Operational Rules</CardTitle>
            {data ? <StatusBadge tone="active" label={`v${data.branch.version}`} /> : null}
          </div>

          {demo ? (
            <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
              Branch timezone, currency, and operational policies are server-managed in Server Mode. Use the right-hand panel to customize appearance, navigation, and dashboard sections in Demo Mode.
            </p>
          ) : !data && !error ? (
            <div className="space-y-3" aria-busy="true">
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

        {/* Right: Appearance, Branding & Navigation Customizer */}
        <Card className="space-y-5 xl:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
              <CardTitle>Appearance, Branding &amp; Navigation</CardTitle>
            </div>
            <button
              type="button"
              onClick={() => {
                setPrefSavedMsg(null);
                setPrefSavedErr(null);
                setThemeMode("dark");
                resetPrefs();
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
                      className="h-3.5 w-3.5 rounded-full border border-white/20"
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
            <div className="mb-2 flex items-center gap-2">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
              <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                Visible sidebar modules ({visibleNavItems.filter((item) => !prefs.nav.hiddenHrefs.includes(item.href)).length} enabled)
              </p>
            </div>
            <div className="grid max-h-52 grid-cols-2 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-3">
              {visibleNavItems.map((item) => {
                const visible = !prefs.nav.hiddenHrefs.includes(item.href);
                return (
                  <label
                    key={item.href}
                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-primary)]"
                  >
                    <input
                      type="checkbox"
                      checked={visible}
                      onChange={(e) => {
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
      </div>

      {!demo ? (
        <Card>
          <CardTitle className="mb-3">External Integrations</CardTitle>
          <p className="mb-4 text-xs text-[var(--color-text-secondary)]">
            External payment, messaging, biometric, and accounting connectors remain disconnected by default through M4.
          </p>
          {!data ? (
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
    </div>
  );
}
