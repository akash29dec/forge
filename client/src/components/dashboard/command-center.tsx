"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Calendar,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  CreditCard,
  Dumbbell,
  Fingerprint,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Upload,
  UserPlus,
  Users,
} from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { formatMoneyMinor } from "@/lib/format";
import { cn } from "@/lib/utils";

export type RevenueRange = "7D" | "30D" | "90D" | "YTD";
export type RevenueMetricTab = "revenue" | "membership_sales" | "renewals" | "personal_training";

export interface RevenuePoint {
  label: string;
  revenueMinor: number;
  membershipSalesMinor: number;
  renewalsMinor: number;
  personalTrainingMinor: number;
}

export interface AttentionItem {
  id: string;
  severity: "critical" | "warning" | "info" | "success";
  title: string;
  detail: string;
  actionLabel: string;
  href: string;
}

export interface ScheduleItem {
  id: string;
  timeLabel: string;
  name: string;
  bookedCount: number;
  capacity: number;
  trainerName: string | null;
}

export interface WeeklyAttendanceDay {
  dayLabel: string;
  current: number;
  previous: number;
}

export interface ActivityFeedItem {
  id: string;
  timeAgo: string;
  title: string;
  detail: string;
  href?: string;
}

export interface OnboardingChecklistState {
  hasMember: boolean;
  hasPlan: boolean;
  hasClass: boolean;
  hasPaymentConfig: boolean;
  hasCheckIn: boolean;
}

export interface QuickCheckInMemberMatch {
  id: string;
  memberCode: string;
  displayName: string;
  phone?: string | null;
  derivedStatus: string;
}

export interface CommandCenterProps {
  ownerName: string;
  branchName: string;
  totalBranches?: number;
  staffCount?: number;
  dateLabel: string;
  currency: string;
  activeMembers: number;
  activeMembersTrendLabel: string;
  activeMembersTrendPositive: boolean | null;
  activeMembersContext: string;
  checkInsToday: number;
  attendanceTrendLabel: string;
  attendanceTrendPositive: boolean | null;
  attendanceContext: string;
  monthlyRevenueMinor: number;
  revenueTrendLabel: string;
  revenueTrendPositive: boolean | null;
  revenueContext: string;
  outstandingMinor: number;
  outstandingTrendLabel: string;
  outstandingTrendPositive: boolean | null;
  outstandingContext: string;
  renewalsDueCount: number;
  paymentIssuesCount: number;
  revenueSeries: RevenuePoint[];
  attentionItems: AttentionItem[];
  todaySchedule: ScheduleItem[];
  weeklyAttendance: WeeklyAttendanceDay[];
  activityFeed: ActivityFeedItem[];
  forecastRenewalsCount: number;
  forecastProjectedMinor: number | null;
  forecastProjectionTitle?: string;
  forecastProjectionSubtitle?: string;
  forecastChurnLabel: string;
  insightsObservations: { title: string; detail: string; tone: "positive" | "warning" | "neutral" }[];
  isFreshWorkspace: boolean;
  onboarding: OnboardingChecklistState;
  quickCheckInQuery?: string;
  onQuickCheckInQueryChange?: (value: string) => void;
  quickCheckInMatches?: QuickCheckInMemberMatch[];
  onQuickCheckInSubmit?: (memberId: string, displayName: string) => Promise<{ ok: boolean; message: string }>;
  error?: string | null;
  loading?: boolean;
}

function getSeriesValue(point: RevenuePoint, tab: RevenueMetricTab): number {
  switch (tab) {
    case "membership_sales":
      return point.membershipSalesMinor;
    case "renewals":
      return point.renewalsMinor;
    case "personal_training":
      return point.personalTrainingMinor;
    default:
      return point.revenueMinor;
  }
}

function getSeverityDotClass(severity: AttentionItem["severity"]) {
  switch (severity) {
    case "critical":
      return "bg-[var(--color-danger)]";
    case "warning":
      return "bg-[var(--color-warning)]";
    case "info":
      return "bg-[#60A5FA]";
    case "success":
      return "bg-[var(--color-success)]";
  }
}

export function CommandCenterView(props: CommandCenterProps) {
  const [range, setRange] = useState<RevenueRange>("30D");
  const [metricTab, setMetricTab] = useState<RevenueMetricTab>("revenue");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [checkInBusyId, setCheckInBusyId] = useState<string | null>(null);
  const [checkInStatus, setCheckInStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const slicedSeries = useMemo(() => {
    const len = props.revenueSeries.length;
    if (len === 0) return [];
    if (range === "7D") return props.revenueSeries.slice(Math.max(0, len - 7));
    if (range === "30D") return props.revenueSeries.slice(Math.max(0, len - 30));
    if (range === "90D") return props.revenueSeries.slice(Math.max(0, len - 90));
    return props.revenueSeries;
  }, [props.revenueSeries, range]);

  const seriesValues = useMemo(
    () => slicedSeries.map((pt) => getSeriesValue(pt, metricTab)),
    [slicedSeries, metricTab],
  );
  const seriesTotalMinor = useMemo(
    () => seriesValues.reduce((sum, v) => sum + v, 0),
    [seriesValues],
  );
  const maxSeriesMinor = Math.max(100, ...seriesValues);

  const chartCoords = useMemo(() => {
    const w = 640;
    const h = 190;
    const padX = 12;
    const padY = 16;
    const count = slicedSeries.length;
    if (count === 0) return { points: [] as { x: number; y: number; val: number; label: string }[], linePath: "", areaPath: "" };
    const pts = slicedSeries.map((pt, i) => {
      const x = count === 1 ? w / 2 : padX + (i / (count - 1)) * (w - padX * 2);
      const val = getSeriesValue(pt, metricTab);
      const y = h - padY - (val / maxSeriesMinor) * (h - padY * 2);
      return { x, y, val, label: pt.label };
    });
    const linePath = pts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    const areaPath = `${linePath} L ${last.x.toFixed(1)} ${(h - padY).toFixed(1)} L ${first.x.toFixed(1)} ${(h - padY).toFixed(1)} Z`;
    return { points: pts, linePath, areaPath };
  }, [slicedSeries, metricTab, maxSeriesMinor]);

  const activePoint =
    hoverIdx !== null && chartCoords.points[hoverIdx]
      ? chartCoords.points[hoverIdx]
      : chartCoords.points[chartCoords.points.length - 1] ?? null;

  const maxWeeklyAttendance = Math.max(
    1,
    ...props.weeklyAttendance.map((d) => Math.max(d.current, d.previous)),
  );

  const onboardingSteps = [
    { label: "Add your first member", done: props.onboarding.hasMember, href: "/enroll" },
    { label: "Create a membership plan", done: props.onboarding.hasPlan, href: "/plans" },
    { label: "Create your first class", done: props.onboarding.hasClass, href: "/classes/new" },
    { label: "Configure payments", done: props.onboarding.hasPaymentConfig, href: "/settings" },
    { label: "Check in first member", done: props.onboarding.hasCheckIn, href: "/attendance" },
  ];
  const onboardingDoneCount = onboardingSteps.filter((s) => s.done).length;
  const formattedDate = /^\d{4}-\d{2}-\d{2}$/.test(props.dateLabel)
    ? new Date(`${props.dateLabel}T00:00:00Z`).toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : props.dateLabel;
  const activeAttentionCount = props.attentionItems.filter(
    (item) => item.severity === "critical" || item.severity === "warning",
  ).length;

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-xl font-bold tracking-tight text-[var(--color-text-primary)] sm:text-[22px]">
              Gym Desk
            </h1>
            <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 py-0.5 text-xs font-medium text-[var(--color-text-secondary)]">
              <Building2 className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
              <span>{props.branchName}</span>
            </span>
            {props.totalBranches && props.totalBranches > 1 ? (
              <span className="rounded-lg border border-[var(--color-accent)]/30 bg-[var(--color-accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-accent-text)] tabular-nums">
                {props.totalBranches} branches active
              </span>
            ) : null}
          </div>
          <h2 className="sr-only">Overview</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-secondary)]">
          <span>{formattedDate}</span>
          <span>·</span>
          <span className="tabular-nums">{props.renewalsDueCount} renewals due</span>
          <span>·</span>
          <span className="tabular-nums">{props.paymentIssuesCount} open invoices</span>
        </div>
      </div>

      {props.error ? (
        <p
          role="alert"
          className="rounded-2xl border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-4 text-sm text-[var(--color-danger-text)]"
        >
          {props.error}
        </p>
      ) : null}

      {/* Row 1: Core KPI Strip (Always visible for immediate Gym Desk situational awareness) */}
      <section aria-label="Key business metrics" className="grid gap-4 @lg:grid-cols-2 @4xl:grid-cols-4">
        {[
          {
            label: "Active Members",
            value: String(props.activeMembers),
            trend: props.activeMembersTrendLabel,
            positive: props.activeMembersTrendPositive,
            context: props.activeMembersContext,
          },
          {
            label: "Today's Attendance",
            value: String(props.checkInsToday),
            trend: props.attendanceTrendLabel,
            positive: props.attendanceTrendPositive,
            context: props.attendanceContext,
          },
          {
            label: "Revenue",
            value: formatMoneyMinor(props.monthlyRevenueMinor, props.currency),
            trend: props.revenueTrendLabel,
            positive: props.revenueTrendPositive,
            context: props.revenueContext,
          },
          {
            label: "Outstanding Dues",
            value: formatMoneyMinor(props.outstandingMinor, props.currency),
            trend: props.outstandingTrendLabel,
            positive: props.outstandingTrendPositive,
            context: props.outstandingContext,
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="flex min-h-[108px] flex-col justify-between rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4"
          >
            <p className="text-xs font-medium text-[var(--color-text-secondary)]">{kpi.label}</p>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <p className="font-display tabular-nums text-2xl font-bold tracking-tight text-[var(--color-text-primary)]">
                {kpi.value}
              </p>
              <span
                className={cn(
                  "inline-flex items-center gap-1 text-xs font-semibold tabular-nums",
                  kpi.positive === true
                    ? "text-[var(--color-success-text)]"
                    : kpi.positive === false
                      ? "text-[var(--color-warning-text)]"
                      : "text-[var(--color-text-secondary)]",
                )}
              >
                {kpi.positive === true ? (
                  <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : kpi.positive === false ? (
                  <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                ) : null}
                <span>{kpi.trend}</span>
              </span>
            </div>
            <p className="mt-1.5 text-xs text-[var(--color-text-secondary)]">{kpi.context}</p>
          </div>
        ))}
      </section>

      {/* Row 2: Front-Desk Quick Check-In + Desk Operating Instructions & Setup */}
      <div className="grid min-w-0 gap-5 @4xl:grid-cols-12">
        <Card className="flex flex-col justify-between space-y-4 @4xl:col-span-7">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Front-Desk Check-In &amp; Shift Hub</CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Admit members at reception or launch common desk workflows
                </p>
              </div>
              <Link
                href="/attendance"
                className="text-xs font-semibold text-[var(--color-accent-text)] hover:underline"
              >
                Full check-in log →
              </Link>
            </div>

            {props.onQuickCheckInQueryChange ? (
              <div className="space-y-2.5">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    aria-label="Quick member check-in search"
                    placeholder="Type member name, phone, or code (e.g. FG-0001) to check in..."
                    value={props.quickCheckInQuery ?? ""}
                    onChange={(e) => {
                      setCheckInStatus(null);
                      props.onQuickCheckInQueryChange?.(e.target.value);
                    }}
                    className="min-h-11 w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] pr-3 pl-9 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)]"
                  />
                </div>

                {checkInStatus ? (
                  <p
                    role="status"
                    className={cn(
                      "rounded-lg border px-3 py-2 text-xs font-medium",
                      checkInStatus.ok
                        ? "border-[var(--color-success)]/35 bg-[var(--color-success)]/10 text-[var(--color-success-text)]"
                        : "border-[var(--color-warning)]/35 bg-[var(--color-warning)]/10 text-[var(--color-warning-text)]",
                    )}
                  >
                    {checkInStatus.message}
                  </p>
                ) : null}

                {props.quickCheckInMatches && props.quickCheckInMatches.length > 0 ? (
                  <ul className="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70">
                    {props.quickCheckInMatches.slice(0, 4).map((m) => (
                      <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                        <div className="min-w-0">
                          <Link
                            href={`/members/${m.id}`}
                            className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                          >
                            {m.displayName}
                          </Link>
                          <p className="text-[11px] text-[var(--color-text-secondary)] tabular-nums">
                            {m.memberCode}
                            {m.phone ? ` · ${m.phone}` : ""} · Status:{" "}
                            <span className="capitalize text-[var(--color-text-primary)]">{m.derivedStatus}</span>
                          </p>
                        </div>
                        {props.onQuickCheckInSubmit ? (
                          <button
                            type="button"
                            disabled={checkInBusyId === m.id}
                            onClick={async () => {
                              setCheckInBusyId(m.id);
                              try {
                                const res = await props.onQuickCheckInSubmit!(m.id, m.displayName);
                                setCheckInStatus(res);
                              } finally {
                                setCheckInBusyId(null);
                              }
                            }}
                            className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-[var(--color-accent)] px-3 text-xs font-semibold text-[var(--color-accent-ink)] disabled:opacity-50"
                          >
                            <Fingerprint className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{checkInBusyId === m.id ? "Checking in..." : "Check in"}</span>
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (props.quickCheckInQuery ?? "").trim().length >= 2 ? (
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    No matching member found in {props.branchName}.{" "}
                    <Link href="/enroll" className="font-semibold text-[var(--color-accent-text)] underline underline-offset-2">
                      Enroll new member →
                    </Link>
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-2 border-t border-[var(--color-border)] pt-3 sm:grid-cols-4">
            {[
              { label: "Enroll Member", href: "/enroll", icon: Plus },
              { label: "Collect Payment", href: "/billing", icon: CreditCard },
              { label: "Schedule Class", href: "/classes/new", icon: Calendar },
              { label: "Staff & Branches", href: "/accounts", icon: Users },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.label}
                  href={item.href}
                  className="flex items-center gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-2 text-xs font-medium text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-accent-text)]"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </Card>

        <Card className="flex flex-col justify-between space-y-3 @4xl:col-span-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                <CardTitle>Desk Instructions</CardTitle>
              </div>
              <span className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-text-secondary)] tabular-nums">
                {onboardingDoneCount} / {onboardingSteps.length} setup
              </span>
            </div>

            <ul className="space-y-1.5 text-xs text-[var(--color-text-secondary)]">
              <li className="flex items-start gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/60 px-2.5 py-1.5">
                <ClipboardCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                <span>
                  <strong className="text-[var(--color-text-primary)]">Enrollments:</strong> Use{" "}
                  <Link href="/enroll" className="font-semibold text-[var(--color-accent-text)] underline underline-offset-2">
                    Enroll Member
                  </Link>{" "}
                  to activate membership + generate open invoice in one step.
                </span>
              </li>
              <li className="flex items-start gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/60 px-2.5 py-1.5">
                <Fingerprint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                <span>
                  <strong className="text-[var(--color-text-primary)]">Check-in overrides:</strong> Expired or frozen
                  members require a documented override reason on{" "}
                  <Link href="/attendance" className="font-semibold text-[var(--color-accent-text)] underline underline-offset-2">
                    Attendance
                  </Link>
                  .
                </span>
              </li>
              <li className="flex items-start gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/60 px-2.5 py-1.5">
                <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                <span>
                  <strong className="text-[var(--color-text-primary)]">Multi-branch &amp; staff:</strong> Switch or add
                  gym locations from the top bar; assign staff branch access in{" "}
                  <Link href="/accounts" className="font-semibold text-[var(--color-accent-text)] underline underline-offset-2">
                    Staff Accounts
                  </Link>
                  .
                </span>
              </li>
            </ul>
          </div>

          {onboardingDoneCount < onboardingSteps.length ? (
            <div className="border-t border-[var(--color-border)] pt-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-[var(--color-text-secondary)]">
                <span>Branch setup checklist</span>
                <span className="tabular-nums">
                  {onboardingDoneCount} / {onboardingSteps.length} Complete
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {onboardingSteps.map((step) => (
                  <Link
                    key={step.label}
                    href={step.href}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors",
                      step.done
                        ? "border-[var(--color-success)]/30 bg-[var(--color-success)]/10 text-[var(--color-success-text)] line-through"
                        : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)] hover:border-[var(--color-accent)]/50",
                    )}
                  >
                    {step.done ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                    ) : (
                      <Circle className="h-3 w-3 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                    )}
                    <span>{step.label}</span>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </Card>
      </div>

      {/* Row 3: Main Work Area (7 cols Revenue Performance + 5 cols Attention Center) */}
      <div className="grid min-w-0 gap-6 @4xl:grid-cols-12">
        <Card className="space-y-4 @4xl:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>Revenue Performance</CardTitle>
              <p className="mt-0.5 tabular-nums text-xs text-[var(--color-text-secondary)]">
                {formatMoneyMinor(seriesTotalMinor, props.currency)} in selected window
                {activePoint ? ` · ${activePoint.label}: ${formatMoneyMinor(activePoint.val, props.currency)}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(["7D", "30D", "90D", "YTD"] as RevenueRange[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={cn(
                    "min-h-8 rounded-lg px-2.5 text-xs font-semibold transition-colors",
                    range === r
                      ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]"
                      : "border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: "revenue", label: "Revenue" },
                { id: "membership_sales", label: "Membership Sales" },
                { id: "renewals", label: "Renewals" },
                { id: "personal_training", label: "Personal Training" },
              ] as { id: RevenueMetricTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMetricTab(tab.id)}
                className={cn(
                  "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                  metricTab === tab.id
                    ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
                    : "text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div
            role="region"
            aria-label="Revenue performance area chart"
            className="relative overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-canvas)]/60 p-3"
          >
            {chartCoords.points.length > 0 ? (
              <>
                <svg
                  viewBox="0 0 640 190"
                  aria-hidden="true"
                  className="h-48 w-full"
                  onMouseLeave={() => setHoverIdx(null)}
                >
                  <defs>
                    <linearGradient id="forgeRevFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.28" />
                      <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0.02" />
                    </linearGradient>
                  </defs>
                  <path d={chartCoords.areaPath} fill="url(#forgeRevFill)" />
                  <path d={chartCoords.linePath} fill="none" stroke="var(--color-accent)" strokeWidth="2.25" />
                  {chartCoords.points.map((pt, idx) => (
                    <g key={pt.label}>
                      <rect
                        x={Math.max(0, pt.x - 10)}
                        y={0}
                        width={20}
                        height={190}
                        fill="transparent"
                        onMouseEnter={() => setHoverIdx(idx)}
                      />
                      {hoverIdx === idx ? (
                        <circle cx={pt.x} cy={pt.y} r="4.5" fill="var(--color-accent)" />
                      ) : null}
                    </g>
                  ))}
                </svg>
                {chartCoords.points.length > 1 ? (
                  <input
                    type="range"
                    aria-label="Inspect revenue data point by date"
                    min={0}
                    max={chartCoords.points.length - 1}
                    value={hoverIdx ?? chartCoords.points.length - 1}
                    onChange={(e) => setHoverIdx(Number(e.target.value))}
                    onBlur={() => setHoverIdx(null)}
                    className="sr-only focus:not-sr-only focus:mt-2 focus:block focus:w-full"
                  />
                ) : null}
              </>
            ) : (
              <p className="py-16 text-center text-xs text-[var(--color-text-secondary)]">
                No payment activity recorded in this window yet.
              </p>
            )}
          </div>
        </Card>

        <Card className="space-y-4 @4xl:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle>Attention Center</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">Issues requiring action</p>
            </div>
            <span
              className={cn(
                "rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums",
                activeAttentionCount > 0
                  ? "border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]"
                  : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]",
              )}
            >
              {activeAttentionCount > 0 ? `${activeAttentionCount} open` : "All clear"}
            </span>
          </div>

          <ul className="divide-y divide-[var(--color-border)] text-sm">
            {props.attentionItems.map((item) => (
              <li key={item.id} className="flex min-w-0 items-center justify-between gap-3 py-3 first:pt-1 last:pb-1">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span
                    className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", getSeverityDotClass(item.severity))}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--color-text-primary)]">{item.title}</p>
                    <p className="text-xs text-[var(--color-text-secondary)]">{item.detail}</p>
                  </div>
                </div>
                <Link
                  href={item.href}
                  className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 text-xs font-semibold text-[var(--color-text-primary)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-accent-text)]"
                >
                  <span>{item.actionLabel}</span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {/* Row 3: Today's Operations (Today's Schedule + Attendance Trend) */}
      <div className="grid gap-6 @3xl:grid-cols-2">
        <Card className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>Today&apos;s Schedule</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">Classes and trainer assignments</p>
            </div>
            <Link href="/classes" className="text-xs font-semibold text-[var(--color-accent-text)] hover:underline">
              View all
            </Link>
          </div>
          {props.todaySchedule.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--color-border)] p-5 text-center text-xs text-[var(--color-text-secondary)]">
              No classes scheduled yet.{" "}
              <Link href="/classes/new" className="font-semibold text-[var(--color-accent-text)] hover:underline">
                Create a class
              </Link>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--color-border)] text-sm">
              {props.todaySchedule.map((cls) => (
                <li key={cls.id}>
                  <Link
                    href={`/classes/${cls.id}`}
                    className="flex items-center justify-between gap-3 py-3 transition-colors hover:text-[var(--color-accent-text)]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="tabular-nums w-14 shrink-0 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-1 text-center text-xs font-semibold text-[var(--color-text-primary)]">
                        {cls.timeLabel}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[var(--color-text-primary)]">{cls.name}</p>
                        <p className="truncate text-xs text-[var(--color-text-secondary)]">
                          {cls.trainerName ? `Trainer: ${cls.trainerName}` : "Trainer unassigned"}
                        </p>
                      </div>
                    </div>
                    <span className="tabular-nums shrink-0 text-xs font-semibold text-[var(--color-text-secondary)]">
                      {cls.bookedCount}/{cls.capacity} booked
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>Attendance Trend</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">Mon–Sun check-ins comparison</p>
            </div>
            <div className="flex items-center gap-3 text-xs text-[var(--color-text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[var(--color-accent)]" aria-hidden="true" />
                <span>Current</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[var(--color-border-strong)]" aria-hidden="true" />
                <span>Previous</span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-7 items-end gap-2 pt-3" role="img" aria-label="Weekly attendance bar chart">
            {props.weeklyAttendance.map((day) => {
              const curPct = Math.round((day.current / maxWeeklyAttendance) * 100);
              const prevPct = Math.round((day.previous / maxWeeklyAttendance) * 100);
              return (
                <div key={day.dayLabel} className="flex flex-col items-center gap-2">
                  <div className="flex h-36 w-full items-end justify-center gap-1">
                    <div
                      title={`${day.dayLabel} previous: ${day.previous}`}
                      className="w-2.5 rounded-t bg-[var(--color-border-strong)]"
                      style={{ height: `${Math.max(6, prevPct)}%` }}
                    />
                    <div
                      title={`${day.dayLabel} current: ${day.current}`}
                      className="w-2.5 rounded-t bg-[var(--color-accent)]"
                      style={{ height: `${Math.max(6, curPct)}%` }}
                    />
                  </div>
                  <span className="text-xs font-medium text-[var(--color-text-secondary)]">{day.dayLabel}</span>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Row 4: Quick Actions Strip */}
      <section aria-label="Quick actions">
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-4 py-3">
          <span className="pr-1 text-xs font-semibold text-[var(--color-text-secondary)]">Quick actions</span>
          {[
            { label: "Add Member", href: "/enroll", icon: Plus },
            { label: "Check In", href: "/attendance", icon: Fingerprint },
            { label: "Billing", href: "/billing", icon: CreditCard },
            { label: "New Class", href: "/classes/new", icon: Calendar },
            { label: "Trainers", href: "/trainers", icon: Dumbbell },
            { label: "Add lead", href: "/leads", icon: UserPlus },
            { label: "Import CSV", href: "/members/import", icon: Upload },
          ].map((act) => {
            const Icon = act.icon;
            return (
              <Link
                key={act.label}
                href={act.href}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-accent-text)]"
              >
                <Icon className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
                <span>{act.label}</span>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Row 5: Live Activity Feed */}
      <Card className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle>Live Activity Feed</CardTitle>
            <p className="text-xs text-[var(--color-text-secondary)]">Recent operational events across the gym</p>
          </div>
          <Activity className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
        </div>

        {props.activityFeed.length === 0 ? (
          <p className="text-xs text-[var(--color-text-secondary)]">No recent events recorded yet.</p>
        ) : (
          <ul className="divide-y divide-[var(--color-border)] text-sm">
            {props.activityFeed.map((ev) => (
              <li key={ev.id} className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="tabular-nums w-10 shrink-0 font-mono text-xs text-[var(--color-text-secondary)]">
                    {ev.timeAgo}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[var(--color-text-primary)]">{ev.title}</p>
                    <p className="truncate text-xs text-[var(--color-text-secondary)]">{ev.detail}</p>
                  </div>
                </div>
                {ev.href ? (
                  <Link
                    href={ev.href}
                    className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--color-accent-text)] hover:underline"
                  >
                    <span>Open</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Row 6: Forecasts & Insights */}
      <div className="grid gap-6 @3xl:grid-cols-2">
        <Card className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>Membership Growth Forecast</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">30-day renewal and retention outlook</p>
            </div>
            <RefreshCw className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
          </div>
          <div className="grid gap-3 @xl:grid-cols-3">
            <div className="flex flex-col justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5">
              <p className="text-xs text-[var(--color-text-secondary)]">Renewals (30d)</p>
              <p className="font-display tabular-nums mt-1.5 text-lg font-bold text-[var(--color-text-primary)]">
                {props.forecastRenewalsCount}
              </p>
              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Scheduled window</p>
            </div>
            <div className="flex flex-col justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5">
              <p className="text-xs text-[var(--color-text-secondary)]">Churn risk</p>
              <p className="font-display tabular-nums mt-1.5 text-lg font-bold text-[var(--color-warning-text)]">
                {props.forecastChurnLabel}
              </p>
              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Expiring or unpaid</p>
            </div>
            <div className="flex flex-col justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5">
              <p className="text-xs text-[var(--color-text-secondary)]">
                {props.forecastProjectionTitle ?? "Open balance"}
              </p>
              <p className="font-display tabular-nums mt-1.5 text-lg font-bold text-[var(--color-success-text)]">
                {props.forecastProjectedMinor !== null
                  ? formatMoneyMinor(props.forecastProjectedMinor, props.currency)
                  : "See Renewals"}
              </p>
              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                {props.forecastProjectionSubtitle ?? "Pending invoices"}
              </p>
            </div>
          </div>
        </Card>

        <Card className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>Business Insights</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">Operational signals from Forge</p>
            </div>
            <Sparkles className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
          </div>
          <ul className="space-y-2.5 text-sm">
            {props.insightsObservations.map((obs) => (
              <li
                key={obs.title}
                className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/60 px-3.5 py-2.5"
              >
                <p className="font-medium text-[var(--color-text-primary)]">{obs.title}</p>
                <p className="text-xs text-[var(--color-text-secondary)]">{obs.detail}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
