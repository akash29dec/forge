"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MemberStatusBadge } from "@/components/ui/member-status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useDemoStore } from "@/demo/demo-store";
import type { DerivedMemberStatus } from "@/demo/types";
import { addDaysIso, formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";

interface ServerMemberProfile {
  id: string;
  memberCode: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  status: string;
  accessStatus: DerivedMemberStatus;
  outstandingMinor: number;
  unallocatedMinor: number;
  currency: string;
  version: number;
  memberships: { id: string; status: string; startDate: string; endDate: string }[];
  trainerHistory: { id: string; trainerId: string; assignedFrom: string; assignedTo: string | null }[];
  recentAttendance: { id: string; checkedInAt: string; gymDay: string; source: string }[];
  upcomingBookings: { id: string; classId: string; className: string; startsAt: string; status: string }[];
}

interface ServerPlanOption {
  id: string;
  name: string;
  active: boolean;
  versions: { id: string; versionNo: number; priceMinor: number; currency: string }[];
}

interface ServerTrainerOption {
  id: string;
  name: string;
  status: string;
}

function ServerMemberDetailView({ id }: { id: string }) {
  const { user, authenticated, apiFetch } = useSession();
  const [profile, setProfile] = useState<ServerMemberProfile | null>(null);
  const [plans, setPlans] = useState<ServerPlanOption[]>([]);
  const [trainers, setTrainers] = useState<ServerTrainerOption[]>([]);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [freezeStart, setFreezeStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [freezeResume, setFreezeResume] = useState(() => addDaysIso(new Date().toISOString().slice(0, 10), 7));
  const [freezeReason, setFreezeReason] = useState("");
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [anonymizeOpen, setAnonymizeOpen] = useState(false);
  const [anonymizeInput, setAnonymizeInput] = useState("");
  const [anonymizeReason, setAnonymizeReason] = useState("");
  const [renewPlanVersionId, setRenewPlanVersionId] = useState("");
  const [selectedTrainerId, setSelectedTrainerId] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadProfile = useCallback(async () => {
    try {
      const [{ data: mem }, { data: tr }, { data: pl }] = await Promise.all([
        apiFetch<ServerMemberProfile>(`/api/v1/members/${id}`),
        apiFetch<{ items: ServerTrainerOption[] }>("/api/v1/trainers"),
        apiFetch<{ items: ServerPlanOption[] }>("/api/v1/plans").catch(() => ({ data: { items: [] as ServerPlanOption[] } })),
      ]);
      setProfile(mem);
      setTrainers(tr.items);
      setPlans(pl.items);
      const firstActive = pl.items.find((p) => p.active);
      const latestVer = firstActive?.versions.at(-1);
      if (latestVer) {
        setRenewPlanVersionId((prev) => prev || latestVer.id);
      }
    } catch (err) {
      setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load member profile.");
    }
  }, [apiFetch, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void apiFetch<ServerMemberProfile>(`/api/v1/members/${id}`)
      .then(({ data }) => {
        if (active) setProfile(data);
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof ApiProblemError ? err.message : "Member not found.");
      });
    void apiFetch<{ items: ServerTrainerOption[] }>("/api/v1/trainers")
      .then(({ data }) => {
        if (active) setTrainers(data.items);
      })
      .catch(() => {});
    void apiFetch<{ items: ServerPlanOption[] }>("/api/v1/plans")
      .then(({ data }) => {
        if (!active) return;
        setPlans(data.items);
        const firstActive = data.items.find((p) => p.active);
        const latestVer = firstActive?.versions.at(-1);
        if (latestVer) {
          setRenewPlanVersionId(latestVer.id);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  if (loadError) {
    return (
      <div className="space-y-4">
        <PageHeader title="Member not found" backHref="/members" backLabel="Members" />
        <Card>
          <p role="alert" className="text-sm text-[var(--color-danger-text)]">
            {loadError}
          </p>
        </Card>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="space-y-4">
        <PageHeader title="Member profile" backHref="/members" backLabel="Members" />
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">Loading member profile...</p>
        </Card>
      </div>
    );
  }

  const currentMs =
    profile.memberships.find((m) => m.status === "active" || m.status === "frozen" || m.status === "scheduled") ??
    profile.memberships[0] ??
    null;

  const activeTrainerEntry = profile.trainerHistory.find((a) => !a.assignedTo);
  const currentTrainer = trainers.find((t) => t.id === activeTrainerEntry?.trainerId) ?? null;

  const runAction = async (fn: () => Promise<string>) => {
    setFeedback(null);
    try {
      const msg = await fn();
      setFeedback(msg);
      await loadProfile();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Action failed.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${profile.firstName} ${profile.lastName}`}
        subtitle={`${profile.memberCode} · ${profile.phone ?? "No phone"} · ${profile.email ?? "No email"}`}
        backHref="/members"
        backLabel="Members"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <MemberStatusBadge status={profile.accessStatus} />
            <Button asChild variant="secondary">
              <Link href={`/members/${profile.id}/history`}>History</Link>
            </Button>
            {user?.role === "owner" ? (
              <Button asChild variant="secondary">
                <a href={`/api/v1/members/${profile.id}/export?format=csv`} download>
                  Export CSV
                </a>
              </Button>
            ) : null}
          </div>
        }
      />

      {feedback ? (
        <p role="status" className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm text-[var(--color-text-primary)]">
          {feedback}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between">
            <CardTitle>Membership</CardTitle>
            {currentMs ? (
              <span className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                {currentMs.startDate} to {currentMs.endDate} ({currentMs.status})
              </span>
            ) : null}
          </div>

          {currentMs ? (
            <div className="flex flex-wrap gap-2">
              {currentMs.status === "active" ? (
                <Button type="button" variant="secondary" onClick={() => setFreezeOpen((v) => !v)}>
                  Freeze membership
                </Button>
              ) : null}
              {currentMs.status === "frozen" ? (
                <Button
                  type="button"
                  onClick={() =>
                    void runAction(async () => {
                      await apiFetch(`/api/v1/memberships/${currentMs.id}/resume`, {
                        method: "POST",
                        body: { reason: "Staff resume" },
                      });
                      return "Membership resumed.";
                    })
                  }
                >
                  Resume now
                </Button>
              ) : null}
              {currentMs.status !== "cancelled" && currentMs.status !== "expired" ? (
                <Button type="button" variant="danger" onClick={() => setCancelConfirmOpen(true)}>
                  Cancel membership
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-[var(--color-text-secondary)]">No membership on record.</p>
              <Button asChild>
                <Link href={`/enroll?memberId=${profile.id}`}>Enroll in plan</Link>
              </Button>
            </div>
          )}

          {freezeOpen && currentMs ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(async () => {
                  await apiFetch(`/api/v1/memberships/${currentMs.id}/freeze`, {
                    method: "POST",
                    body: { startDate: freezeStart, plannedResumeDate: freezeResume, reason: freezeReason },
                  });
                  setFreezeOpen(false);
                  return "Membership frozen.";
                });
              }}
              className="space-y-3 rounded-md bg-[var(--color-bg-subtle)] p-4"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="frz-start" className="mb-1 block text-xs font-medium">
                    Start date
                  </label>
                  <input
                    id="frz-start"
                    type="date"
                    required
                    value={freezeStart}
                    onChange={(e) => setFreezeStart(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                </div>
                <div>
                  <label htmlFor="frz-resume" className="mb-1 block text-xs font-medium">
                    Planned resume date
                  </label>
                  <input
                    id="frz-resume"
                    type="date"
                    required
                    min={freezeStart}
                    value={freezeResume}
                    onChange={(e) => setFreezeResume(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="frz-reason" className="mb-1 block text-xs font-medium">
                  Reason (required)
                </label>
                <input
                  id="frz-reason"
                  required
                  value={freezeReason}
                  onChange={(e) => setFreezeReason(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit">Confirm freeze</Button>
                <Button type="button" variant="secondary" onClick={() => setFreezeOpen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}

          {currentMs && (currentMs.status === "active" || currentMs.status === "expired") ? (
            <div className="border-t border-[var(--color-border)] pt-3">
              <p className="mb-2 text-xs font-semibold uppercase text-[var(--color-text-secondary)]">Quick renew</p>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Renewal plan"
                  value={renewPlanVersionId}
                  onChange={(e) => setRenewPlanVersionId(e.target.value)}
                  className="min-h-11 min-w-0 max-w-full flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                >
                  {plans.filter((p) => p.active && p.versions.length > 0).length === 0 ? (
                    <option value="">No active plans</option>
                  ) : null}
                  {plans
                    .filter((p) => p.active && p.versions.length > 0)
                    .map((p) => {
                      const v = p.versions.at(-1);
                      if (!v) return null;
                      return (
                        <option key={v.id} value={v.id}>
                          {p.name} ({formatMoneyMinor(v.priceMinor, v.currency)})
                        </option>
                      );
                    })}
                </select>
                <Button
                  type="button"
                  disabled={!renewPlanVersionId}
                  onClick={() =>
                    void runAction(async () => {
                      const { data } = await apiFetch<{ invoice: { number: string } }>(
                        `/api/v1/memberships/${currentMs.id}/renew`,
                        {
                          method: "POST",
                          idempotencyKey: crypto.randomUUID(),
                          body: { planVersionId: renewPlanVersionId, startDate: null },
                        },
                      );
                      return `Renewed! Created invoice ${data.invoice.number} (status: open).`;
                    })
                  }
                >
                  Renew membership
                </Button>
              </div>
            </div>
          ) : null}

          {user?.role === "owner" && profile.status !== "anonymized" ? (
            <div className="border-t border-[var(--color-border)] pt-3">
              <Button type="button" variant="danger" onClick={() => setAnonymizeOpen((v) => !v)}>
                Anonymize member (Owner privacy action)
              </Button>
              {anonymizeOpen ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (anonymizeInput !== `ANONYMIZE ${profile.memberCode}`) {
                      setFeedback(`Confirmation text must match exactly: ANONYMIZE ${profile.memberCode}`);
                      return;
                    }
                    void runAction(async () => {
                      await apiFetch(`/api/v1/members/${profile.id}/anonymize`, {
                        method: "POST",
                        body: { reason: anonymizeReason.trim() },
                      });
                      setAnonymizeOpen(false);
                      return "Member PII anonymized while preserving financial/attendance ledger links.";
                    });
                  }}
                  className="mt-3 space-y-3 rounded-md border border-[var(--color-danger)]/40 bg-[var(--color-danger-bg)] p-4 text-xs"
                >
                  <p className="font-semibold text-[var(--color-danger-text)]">
                    Irreversible action: clears PII and blocks future enrollment, check-ins, and bookings.
                  </p>
                  <input
                    aria-label="Anonymize reason"
                    required
                    placeholder="Approved deletion request reason..."
                    value={anonymizeReason}
                    onChange={(e) => setAnonymizeReason(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                  <input
                    aria-label="Anonymize confirmation"
                    required
                    placeholder={`Type ANONYMIZE ${profile.memberCode}`}
                    value={anonymizeInput}
                    onChange={(e) => setAnonymizeInput(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-sm font-mono text-[var(--color-text-primary)]"
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" variant="danger">
                      Confirm anonymization
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setAnonymizeOpen(false)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              ) : null}
            </div>
          ) : null}
        </Card>

        <div className="space-y-4">
          <Card>
            <CardTitle>Balances</CardTitle>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-[var(--color-text-secondary)]">Outstanding</dt>
                <dd className="tabular-nums font-semibold text-[var(--color-danger-text)]">
                  {formatMoneyMinor(profile.outstandingMinor, profile.currency)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--color-text-secondary)]">Unallocated credit</dt>
                <dd className="tabular-nums font-semibold text-[var(--color-success-text)]">
                  {formatMoneyMinor(profile.unallocatedMinor, profile.currency)}
                </dd>
              </div>
            </dl>
          </Card>

          <Card>
            <CardTitle>Trainer assignment</CardTitle>
            <p className="mt-1 text-sm">
              Current: <strong>{currentTrainer?.name ?? "Unassigned"}</strong>
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <select
                aria-label="Assign trainer"
                value={selectedTrainerId}
                onChange={(e) => setSelectedTrainerId(e.target.value)}
                className="min-h-11 min-w-0 flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
              >
                <option value="">Select trainer...</option>
                {trainers
                  .filter((t) => t.status === "active")
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
              <Button
                type="button"
                variant="secondary"
                disabled={!selectedTrainerId}
                onClick={() => {
                  if (!selectedTrainerId) return;
                  void runAction(async () => {
                    await apiFetch(`/api/v1/members/${profile.id}/trainer`, {
                      method: "POST",
                      body: { trainerId: selectedTrainerId },
                    });
                    return "Trainer assigned.";
                  });
                }}
              >
                Assign
              </Button>
            </div>
            {profile.trainerHistory.length > 0 ? (
              <ul className="mt-3 space-y-1 text-xs text-[var(--color-text-secondary)]">
                {profile.trainerHistory.map((a) => {
                  const t = trainers.find((tr) => tr.id === a.trainerId);
                  return (
                    <li key={a.id}>
                      {t?.name ?? a.trainerId}: {a.assignedFrom} → {a.assignedTo ?? "Present"}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </Card>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle>Last 10 check-ins</CardTitle>
          {profile.recentAttendance.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No check-ins recorded.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {profile.recentAttendance.map((a) => (
                <li key={a.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
                  <span className="tabular-nums">{a.gymDay}</span>
                  <span className="text-xs text-[var(--color-text-secondary)]">{a.source}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle>Upcoming class bookings</CardTitle>
          {profile.upcomingBookings.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No active bookings.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {profile.upcomingBookings.map((b) => (
                <li key={b.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
                  <Link href={`/classes/${b.classId}`} className="text-[var(--color-accent)] hover:underline">
                    {b.className}
                  </Link>
                  <span className="text-xs uppercase">{b.status}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {currentMs ? (
        <ConfirmDialog
          open={cancelConfirmOpen}
          onOpenChange={setCancelConfirmOpen}
          title="Cancel membership"
          description={`Cancel ${profile.firstName} ${profile.lastName}'s membership immediately?`}
          consequence="Status becomes cancelled immediately. No automatic refund is issued."
          confirmLabel="Cancel membership"
          onConfirm={async () => {
            await runAction(async () => {
              await apiFetch(`/api/v1/memberships/${currentMs.id}/cancel`, {
                method: "POST",
                body: { effectiveDate: null, reason: "Staff cancelled immediately" },
              });
              setCancelConfirmOpen(false);
              return "Membership cancelled (no automatic refund).";
            });
          }}
        />
      ) : null}
    </div>
  );
}

function DemoMemberDetailView({ id }: { id: string }) {
  const {
    state,
    getDerivedMemberStatus,
    getMemberActiveMembership,
    getMemberOutstandingMinor,
    getMemberUnallocatedMinor,
    getCurrentTrainerForMember,
    freezeMembership,
    resumeMembership,
    cancelMembership,
    renewMembership,
    assignTrainer,
  } = useDemoStore();

  const member = state.members.find((m) => m.id === id);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [freezeStart, setFreezeStart] = useState(state.todayGymDay);
  const [freezeResume, setFreezeResume] = useState(addDaysIso(state.todayGymDay, 7));
  const [freezeReason, setFreezeReason] = useState("");
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [renewPlanVersionId, setRenewPlanVersionId] = useState(state.plans[0]?.currentVersionId ?? "");
  const [selectedTrainerId, setSelectedTrainerId] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!member) {
    return (
      <div className="space-y-4">
        <PageHeader title="Member not found" backHref="/members" backLabel="Members" />
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No member record exists for ID {id}.</p>
        </Card>
      </div>
    );
  }

  const derivedStatus = getDerivedMemberStatus(member.id);
  const currentMs = getMemberActiveMembership(member.id);
  const outstanding = getMemberOutstandingMinor(member.id);
  const unallocated = getMemberUnallocatedMinor(member.id);
  const currentTrainer = getCurrentTrainerForMember(member.id);
  const memberCheckIns = state.attendance.filter((a) => a.memberId === member.id).slice(0, 10);
  const memberBookings = state.bookings.filter((b) => b.memberId === member.id && b.status !== "cancelled");
  const assignmentHistory = state.trainerAssignments.filter((a) => a.memberId === member.id);

  const handleFreeze = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentMs) return;
    const res = freezeMembership({
      membershipId: currentMs.id,
      startDate: freezeStart,
      plannedResumeDate: freezeResume,
      reason: freezeReason,
    });
    setFeedback(res.ok ? "Membership frozen." : res.error ?? "Freeze rejected.");
    if (res.ok) setFreezeOpen(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${member.firstName} ${member.lastName}`}
        subtitle={`${member.memberCode} · ${member.phone ?? "No phone"} · ${member.email ?? "No email"}`}
        backHref="/members"
        backLabel="Members"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <MemberStatusBadge status={derivedStatus} />
            <Button asChild variant="secondary">
              <Link href={`/members/${member.id}/history`}>History</Link>
            </Button>
          </div>
        }
      />

      {feedback ? (
        <p role="status" className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm text-[var(--color-text-primary)]">
          {feedback}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between">
            <CardTitle>Membership</CardTitle>
            {currentMs ? (
              <span className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                {currentMs.startDate} to {currentMs.endDate} ({currentMs.status})
              </span>
            ) : null}
          </div>

          {currentMs ? (
            <div className="flex flex-wrap gap-2">
              {currentMs.status === "active" ? (
                <Button type="button" variant="secondary" onClick={() => setFreezeOpen((v) => !v)}>
                  Freeze membership
                </Button>
              ) : null}
              {currentMs.status === "frozen" ? (
                <Button
                  type="button"
                  onClick={() => {
                    const res = resumeMembership(currentMs.id);
                    setFeedback(res.ok ? "Membership resumed." : res.error ?? "Resume failed.");
                  }}
                >
                  Resume now
                </Button>
              ) : null}
              {currentMs.status !== "cancelled" && currentMs.status !== "expired" ? (
                <Button type="button" variant="danger" onClick={() => setCancelConfirmOpen(true)}>
                  Cancel membership
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-[var(--color-text-secondary)]">No membership on record.</p>
              <Button asChild>
                <Link href={`/enroll?memberId=${member.id}`}>Enroll in plan</Link>
              </Button>
            </div>
          )}

          {freezeOpen && currentMs ? (
            <form onSubmit={handleFreeze} className="space-y-3 rounded-md bg-[var(--color-bg-subtle)] p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="frz-start" className="mb-1 block text-xs font-medium">
                    Start date
                  </label>
                  <input
                    id="frz-start"
                    type="date"
                    required
                    value={freezeStart}
                    onChange={(e) => setFreezeStart(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                </div>
                <div>
                  <label htmlFor="frz-resume" className="mb-1 block text-xs font-medium">
                    Planned resume date
                  </label>
                  <input
                    id="frz-resume"
                    type="date"
                    required
                    min={freezeStart}
                    value={freezeResume}
                    onChange={(e) => setFreezeResume(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="frz-reason" className="mb-1 block text-xs font-medium">
                  Reason (required)
                </label>
                <input
                  id="frz-reason"
                  required
                  value={freezeReason}
                  onChange={(e) => setFreezeReason(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit">Confirm freeze</Button>
                <Button type="button" variant="secondary" onClick={() => setFreezeOpen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}

          {currentMs && (currentMs.status === "active" || currentMs.status === "expired") ? (
            <div className="border-t border-[var(--color-border)] pt-3">
              <p className="mb-2 text-xs font-semibold uppercase text-[var(--color-text-secondary)]">Quick renew</p>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Renewal plan"
                  value={renewPlanVersionId}
                  onChange={(e) => setRenewPlanVersionId(e.target.value)}
                  className="min-h-11 min-w-0 max-w-full flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                >
                  {state.plans.filter((p) => p.active).length === 0 ? (
                    <option value="">No active plans</option>
                  ) : null}
                  {state.plans
                    .filter((p) => p.active)
                    .map((p) => {
                      const v = p.versions.find((ver) => ver.id === p.currentVersionId);
                      return (
                        <option key={p.id} value={p.currentVersionId}>
                          {p.name} ({v ? formatMoneyMinor(v.priceMinor, v.currency) : ""})
                        </option>
                      );
                    })}
                </select>
                <Button
                  type="button"
                  disabled={!renewPlanVersionId}
                  onClick={() => {
                    const res = renewMembership({
                      membershipId: currentMs.id,
                      planVersionId: renewPlanVersionId,
                    });
                    setFeedback(
                      res.ok && res.data
                        ? `Renewed! Created invoice ${res.data.invoice.number} (status: open).`
                        : res.error ?? "Renewal blocked.",
                    );
                  }}
                >
                  Renew membership
                </Button>
              </div>
            </div>
          ) : null}
        </Card>

        <div className="space-y-4">
          <Card>
            <CardTitle>Balances</CardTitle>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-[var(--color-text-secondary)]">Outstanding</dt>
                <dd className="tabular-nums font-semibold text-[var(--color-danger-text)]">
                  {formatMoneyMinor(outstanding, state.branch.currency)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--color-text-secondary)]">Unallocated credit</dt>
                <dd className="tabular-nums font-semibold text-[var(--color-success-text)]">
                  {formatMoneyMinor(unallocated, state.branch.currency)}
                </dd>
              </div>
            </dl>
          </Card>

          <Card>
            <CardTitle>Trainer assignment</CardTitle>
            <p className="mt-1 text-sm">
              Current: <strong>{currentTrainer?.name ?? "Unassigned"}</strong>
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <select
                aria-label="Assign trainer"
                value={selectedTrainerId}
                onChange={(e) => setSelectedTrainerId(e.target.value)}
                className="min-h-11 min-w-0 flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
              >
                <option value="">Select trainer...</option>
                {state.trainers
                  .filter((t) => t.status === "active")
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
              <Button
                type="button"
                variant="secondary"
                disabled={!selectedTrainerId}
                onClick={() => {
                  if (!selectedTrainerId) return;
                  const res = assignTrainer(member.id, selectedTrainerId);
                  setFeedback(res.ok ? "Trainer assigned." : res.error ?? "Assignment failed.");
                }}
              >
                Assign
              </Button>
            </div>
            {assignmentHistory.length > 0 ? (
              <ul className="mt-3 space-y-1 text-xs text-[var(--color-text-secondary)]">
                {assignmentHistory.map((a) => {
                  const t = state.trainers.find((tr) => tr.id === a.trainerId);
                  return (
                    <li key={a.id}>
                      {t?.name ?? a.trainerId}: {a.assignedFrom} → {a.assignedTo ?? "Present"}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </Card>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle>Last 10 check-ins</CardTitle>
          {memberCheckIns.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No check-ins recorded.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {memberCheckIns.map((a) => (
                <li key={a.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
                  <span className="tabular-nums">{a.gymDay}</span>
                  <span className="text-xs text-[var(--color-text-secondary)]">{a.source}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle>Upcoming class bookings</CardTitle>
          {memberBookings.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No active bookings.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {memberBookings.map((b) => {
                const cls = state.classes.find((c) => c.id === b.classId);
                return (
                  <li key={b.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
                    <Link href={`/classes/${b.classId}`} className="text-[var(--color-accent)] hover:underline">
                      {cls?.name ?? b.classId}
                    </Link>
                    <span className="text-xs uppercase">{b.status}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {currentMs ? (
        <ConfirmDialog
          open={cancelConfirmOpen}
          onOpenChange={setCancelConfirmOpen}
          title="Cancel membership"
          description={`Cancel ${member.firstName} ${member.lastName}'s membership immediately?`}
          consequence="Status becomes cancelled immediately. No automatic refund is issued."
          confirmLabel="Cancel membership"
          onConfirm={() => {
            cancelMembership(currentMs.id);
            setCancelConfirmOpen(false);
            setFeedback("Membership cancelled (no automatic refund).");
          }}
        />
      ) : null}
    </div>
  );
}

export default function MemberDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return isDemoMode() ? <DemoMemberDetailView id={id} /> : <ServerMemberDetailView id={id} />;
}
