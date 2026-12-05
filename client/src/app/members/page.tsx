"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Plus, Search, X } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MemberStatusBadge } from "@/components/ui/member-status-badge";
import { useDemoStore } from "@/demo/demo-store";
import type { DerivedMemberStatus } from "@/demo/types";
import { diffDaysIso, formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";

interface ServerMemberSummary {
  id: string;
  memberCode: string;
  displayName: string;
  phone: string | null;
  accessStatus: DerivedMemberStatus;
  version: number;
}

interface ServerMemberDetail {
  id: string;
  memberCode: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  accessStatus: DerivedMemberStatus;
  outstandingMinor: number;
  currency: string;
}

interface ServerTrainerOption {
  id: string;
  name: string;
}

function ServerMembersContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { authenticated, apiFetch } = useSession();

  const urlQuery = searchParams.get("q") ?? "";
  const urlStatus = searchParams.get("status") ?? "all";
  const urlTrainer = searchParams.get("trainerId") ?? "all";
  const urlRenewalDue = searchParams.get("renewalDue") === "true";
  const previewId = searchParams.get("preview");

  const [searchInput, setSearchInput] = useState(urlQuery);
  const [items, setItems] = useState<ServerMemberSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [trainers, setTrainers] = useState<ServerTrainerOption[]>([]);
  const [previewMember, setPreviewMember] = useState<ServerMemberDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput === urlQuery) return;
      const next = new URLSearchParams(searchParams.toString());
      if (searchInput.trim()) next.set("q", searchInput.trim());
      else next.delete("q");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, urlQuery, pathname, router, searchParams]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void apiFetch<{ items: ServerTrainerOption[] }>("/api/v1/trainers")
      .then(({ data }) => {
        if (active) setTrainers(data.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    const qs = new URLSearchParams();
    if (urlQuery.trim()) qs.set("q", urlQuery.trim());
    if (urlStatus !== "all") qs.set("status", urlStatus);
    if (urlTrainer !== "all") qs.set("trainerId", urlTrainer);
    if (urlRenewalDue) qs.set("renewalDue", "true");
    qs.set("limit", "25");

    void apiFetch<{ items: ServerMemberSummary[]; nextCursor: string | null }>(`/api/v1/members?${qs.toString()}`)
      .then(({ data }) => {
        if (!active) return;
        setItems(data.items);
        setNextCursor(data.nextCursor);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load members.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, urlQuery, urlStatus, urlTrainer, urlRenewalDue]);

  useEffect(() => {
    if (!authenticated || !previewId) {
      return;
    }
    let active = true;
    void apiFetch<ServerMemberDetail>(`/api/v1/members/${previewId}`)
      .then(({ data }) => {
        if (active) setPreviewMember(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, previewId]);

  const loadMore = async () => {
    if (!nextCursor) return;
    const qs = new URLSearchParams();
    if (urlQuery.trim()) qs.set("q", urlQuery.trim());
    if (urlStatus !== "all") qs.set("status", urlStatus);
    if (urlTrainer !== "all") qs.set("trainerId", urlTrainer);
    if (urlRenewalDue) qs.set("renewalDue", "true");
    qs.set("limit", "25");
    qs.set("cursor", nextCursor);
    try {
      const { data } = await apiFetch<{ items: ServerMemberSummary[]; nextCursor: string | null }>(`/api/v1/members?${qs.toString()}`);
      setItems((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load next page.");
    }
  };

  const updateFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams.toString());
    if (value && value !== "all" && value !== "false") next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const openPreview = (memberId: string) => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("preview", memberId);
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const closePreview = () => {
    setPreviewMember(null);
    const next = new URLSearchParams(searchParams.toString());
    next.delete("preview");
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Members"
        subtitle="Search and manage branch members"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="secondary">
              <Link href="/members/import">Import CSV</Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href="/enroll">Enroll</Link>
            </Button>
            <Button asChild>
              <Link href="/members/new">
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add member</span>
              </Link>
            </Button>
          </div>
        }
      />

      {error ? (
        <p role="alert" className="rounded-md bg-[#FEF2F2] p-3 text-sm text-[#B91C1C]">
          {error}
        </p>
      ) : null}

      <Card>
        <div className="grid gap-3 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search members"
              placeholder="Search name, phone, email, or code (e.g. M-000001)..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-white py-2 pr-3 pl-9 text-sm"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={urlStatus}
            onChange={(e) => updateFilter("status", e.target.value)}
            className="min-h-11 rounded-md border border-[var(--color-border)] bg-white px-3 text-sm"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="frozen">Frozen</option>
            <option value="scheduled">Scheduled</option>
            <option value="expired">Expired</option>
            <option value="none">No plan</option>
          </select>

          <select
            aria-label="Filter by trainer"
            value={urlTrainer}
            onChange={(e) => updateFilter("trainerId", e.target.value)}
            className="min-h-11 rounded-md border border-[var(--color-border)] bg-white px-3 text-sm"
          >
            <option value="all">All trainers</option>
            {trainers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={urlRenewalDue}
              onChange={(e) => updateFilter("renewalDue", e.target.checked ? "true" : null)}
            />
            <span>Renewal due (14-day window)</span>
          </label>

          <button
            type="button"
            onClick={() => {
              setSearchInput("");
              router.push(pathname);
            }}
            className="font-medium text-[var(--color-accent)] hover:underline"
          >
            Clear filters
          </button>
        </div>
      </Card>

      {items.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No members matched the active filters.</p>
        </Card>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                <tr>
                  <th className="px-5 py-3 font-medium">Member</th>
                  <th className="px-4 py-3 font-medium">Code</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {items.map((m) => (
                  <tr key={m.id} className="hover:bg-[var(--color-bg-subtle)]/40">
                    <td className="px-5 py-3.5">
                      <Link href={`/members/${m.id}`} className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline">
                        {m.displayName}
                      </Link>
                      <p className="text-xs text-[var(--color-text-secondary)]">{m.phone ?? "No phone"}</p>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[var(--color-text-secondary)]">{m.memberCode}</td>
                    <td className="px-4 py-3.5">
                      <MemberStatusBadge status={m.accessStatus} />
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => openPreview(m.id)}
                        className="min-h-11 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
                      >
                        Quick view
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-3 md:hidden">
            {items.map((m) => (
              <Card key={m.id} className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <Link href={`/members/${m.id}`} className="font-semibold text-[var(--color-accent)] hover:underline">
                      {m.displayName}
                    </Link>
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      {m.memberCode} · {m.phone ?? "No phone"}
                    </p>
                  </div>
                  <MemberStatusBadge status={m.accessStatus} />
                </div>
                <div className="flex justify-end border-t border-[var(--color-border)] pt-2">
                  <button
                    type="button"
                    onClick={() => openPreview(m.id)}
                    className="min-h-11 px-2 text-xs font-medium text-[var(--color-accent)]"
                  >
                    Quick view
                  </button>
                </div>
              </Card>
            ))}
          </div>

          {nextCursor ? (
            <div className="flex justify-center">
              <Button type="button" variant="secondary" allowOffline onClick={() => void loadMore()}>
                Load more
              </Button>
            </div>
          ) : null}
        </>
      )}

      <Dialog.Root open={Boolean(previewId)} onOpenChange={(open) => !open && closePreview()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-900/40" />
          <Dialog.Content
            aria-label="Member quick view"
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col bg-white p-5 shadow-xl"
          >
            {previewMember ? (
              <>
                <div className="flex items-start justify-between border-b border-[var(--color-border)] pb-3">
                  <div>
                    <Dialog.Title className="text-lg font-bold">
                      {previewMember.firstName} {previewMember.lastName}
                    </Dialog.Title>
                    <p className="text-xs text-[var(--color-text-secondary)]">{previewMember.memberCode}</p>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close drawer"
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-[var(--color-bg-subtle)]"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>

                <div className="mt-4 flex-1 space-y-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--color-text-secondary)]">Access status</span>
                    <MemberStatusBadge status={previewMember.accessStatus} />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--color-text-secondary)]">Phone</span>
                    <span>{previewMember.phone ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--color-text-secondary)]">Email</span>
                    <span>{previewMember.email ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--color-text-secondary)]">Outstanding balance</span>
                    <span className="tabular-nums font-semibold">
                      {formatMoneyMinor(previewMember.outstandingMinor, previewMember.currency)}
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex gap-2 border-t border-[var(--color-border)] pt-4">
                  <Button asChild className="flex-1">
                    <Link href={`/members/${previewMember.id}`}>Open full profile</Link>
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-sm text-[var(--color-text-secondary)]">Loading member preview...</p>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function DemoMembersContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const {
    state,
    getDerivedMemberStatus,
    getMemberActiveMembership,
    getMemberOutstandingMinor,
    getCurrentTrainerForMember,
  } = useDemoStore();

  const urlQuery = searchParams.get("q") ?? "";
  const urlStatus = (searchParams.get("status") ?? "all") as DerivedMemberStatus | "all";
  const urlTrainer = searchParams.get("trainerId") ?? "all";
  const urlRenewalDue = searchParams.get("renewalDue") === "true";
  const previewId = searchParams.get("preview");

  const [searchInput, setSearchInput] = useState(urlQuery);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput === urlQuery) return;
      const next = new URLSearchParams(searchParams.toString());
      if (searchInput.trim()) next.set("q", searchInput.trim());
      else next.delete("q");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, urlQuery, pathname, router, searchParams]);

  const updateFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams.toString());
    if (value && value !== "all" && value !== "false") next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const openPreview = (memberId: string) => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("preview", memberId);
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const closePreview = () => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete("preview");
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const filtered = useMemo(() => {
    const q = urlQuery.trim().toLowerCase();
    return state.members.filter((m) => {
      if (m.status === "anonymized") return false;
      const derived = getDerivedMemberStatus(m.id);
      if (urlStatus !== "all" && derived !== urlStatus) return false;

      const trainer = getCurrentTrainerForMember(m.id);
      if (urlTrainer !== "all" && trainer?.id !== urlTrainer) return false;

      if (urlRenewalDue) {
        const ms = getMemberActiveMembership(m.id);
        if (!ms) return false;
        const delta = diffDaysIso(ms.endDate, state.todayGymDay);
        if (delta < -14 || delta > 14) return false;
      }

      if (!q) return true;
      return (
        `${m.firstName} ${m.lastName}`.toLowerCase().includes(q) ||
        m.memberCode.toLowerCase().includes(q) ||
        (m.phone ?? "").toLowerCase().includes(q) ||
        (m.email ?? "").toLowerCase().includes(q)
      );
    });
  }, [
    state.members,
    state.todayGymDay,
    urlQuery,
    urlStatus,
    urlTrainer,
    urlRenewalDue,
    getDerivedMemberStatus,
    getCurrentTrainerForMember,
    getMemberActiveMembership,
  ]);

  const previewMember = previewId ? state.members.find((m) => m.id === previewId) ?? null : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Members"
        subtitle="Search and manage branch members"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="secondary">
              <Link href="/members/import">Import CSV</Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href="/enroll">Enroll</Link>
            </Button>
            <Button asChild>
              <Link href="/members/new">
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add member</span>
              </Link>
            </Button>
          </div>
        }
      />

      <Card>
        <div className="grid gap-3 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search members"
              placeholder="Search name, phone, email, or code (e.g. M-000001)..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-white py-2 pr-3 pl-9 text-sm"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={urlStatus}
            onChange={(e) => updateFilter("status", e.target.value)}
            className="min-h-11 rounded-md border border-[var(--color-border)] bg-white px-3 text-sm"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="frozen">Frozen</option>
            <option value="scheduled">Scheduled</option>
            <option value="expired">Expired</option>
            <option value="none">No plan</option>
          </select>

          <select
            aria-label="Filter by trainer"
            value={urlTrainer}
            onChange={(e) => updateFilter("trainerId", e.target.value)}
            className="min-h-11 rounded-md border border-[var(--color-border)] bg-white px-3 text-sm"
          >
            <option value="all">All trainers</option>
            {state.trainers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={urlRenewalDue}
              onChange={(e) => updateFilter("renewalDue", e.target.checked ? "true" : null)}
            />
            <span>Renewal due (14-day window)</span>
          </label>

          <button
            type="button"
            onClick={() => {
              setSearchInput("");
              router.push(pathname);
            }}
            className="font-medium text-[var(--color-accent)] hover:underline"
          >
            Clear filters
          </button>
        </div>
      </Card>

      {filtered.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No members matched the active filters.</p>
        </Card>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                <tr>
                  <th className="px-5 py-3 font-medium">Member</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Membership end</th>
                  <th className="px-4 py-3 font-medium">Trainer</th>
                  <th className="px-4 py-3 text-right font-medium">Outstanding</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {filtered.map((m) => {
                  const status = getDerivedMemberStatus(m.id);
                  const ms = getMemberActiveMembership(m.id);
                  const trainer = getCurrentTrainerForMember(m.id);
                  const outstanding = getMemberOutstandingMinor(m.id);
                  return (
                    <tr key={m.id} className="hover:bg-[var(--color-bg-subtle)]/40">
                      <td className="px-5 py-3.5">
                        <Link href={`/members/${m.id}`} className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline">
                          {m.firstName} {m.lastName}
                        </Link>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          {m.memberCode} · {m.phone ?? "No phone"}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <MemberStatusBadge status={status} />
                      </td>
                      <td className="tabular-nums px-4 py-3.5 text-xs">{ms ? `${ms.startDate} -> ${ms.endDate}` : "—"}</td>
                      <td className="px-4 py-3.5 text-xs">{trainer?.name ?? "Unassigned"}</td>
                      <td className="tabular-nums px-4 py-3.5 text-right font-medium">
                        {formatMoneyMinor(outstanding, state.branch.currency)}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => openPreview(m.id)}
                          className="min-h-11 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
                        >
                          Quick view
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="space-y-3 md:hidden">
            {filtered.map((m) => {
              const status = getDerivedMemberStatus(m.id);
              const outstanding = getMemberOutstandingMinor(m.id);
              return (
                <Card key={m.id} className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <Link href={`/members/${m.id}`} className="font-semibold text-[var(--color-accent)] hover:underline">
                        {m.firstName} {m.lastName}
                      </Link>
                      <p className="text-xs text-[var(--color-text-secondary)]">
                        {m.memberCode} · {m.phone ?? "No phone"}
                      </p>
                    </div>
                    <MemberStatusBadge status={status} />
                  </div>
                  <div className="flex items-center justify-between border-t border-[var(--color-border)] pt-2 text-xs">
                    <span className="tabular-nums">
                      Balance: <strong>{formatMoneyMinor(outstanding, state.branch.currency)}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => openPreview(m.id)}
                      className="min-h-11 px-2 font-medium text-[var(--color-accent)]"
                    >
                      Quick view
                    </button>
                  </div>
                </Card>
              );
            })}
          </div>
        </>
      )}

      <Dialog.Root open={Boolean(previewMember)} onOpenChange={(open) => !open && closePreview()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-900/40" />
          <Dialog.Content
            aria-label="Member quick view"
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col bg-white p-5 shadow-xl"
          >
            {previewMember ? (
              <>
                <div className="flex items-start justify-between border-b border-[var(--color-border)] pb-3">
                  <div>
                    <Dialog.Title className="text-lg font-bold">
                      {previewMember.firstName} {previewMember.lastName}
                    </Dialog.Title>
                    <p className="text-xs text-[var(--color-text-secondary)]">{previewMember.memberCode}</p>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close drawer"
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-[var(--color-bg-subtle)]"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>

                <div className="mt-4 flex-1 space-y-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--color-text-secondary)]">Access status</span>
                    <MemberStatusBadge status={getDerivedMemberStatus(previewMember.id)} />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--color-text-secondary)]">Phone</span>
                    <span>{previewMember.phone ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--color-text-secondary)]">Email</span>
                    <span>{previewMember.email ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--color-text-secondary)]">Outstanding balance</span>
                    <span className="tabular-nums font-semibold">
                      {formatMoneyMinor(getMemberOutstandingMinor(previewMember.id), state.branch.currency)}
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex gap-2 border-t border-[var(--color-border)] pt-4">
                  <Button asChild className="flex-1">
                    <Link href={`/members/${previewMember.id}`}>Open full profile</Link>
                  </Button>
                </div>
              </>
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

export default function MembersPage() {
  const demo = isDemoMode();
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading members...</p>}>
      {demo ? <DemoMembersContent /> : <ServerMembersContent />}
    </Suspense>
  );
}
