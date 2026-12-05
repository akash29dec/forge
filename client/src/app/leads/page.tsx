"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { ViewCustomizer } from "@/components/ui/section-customizer";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";
import { cn } from "@/lib/utils";

interface LeadRow {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  source: string;
  stage: string;
  followUpOn: string | null;
  convertedMemberId: string | null;
}

const STAGE_TONE: Record<string, "active" | "warning" | "danger" | "neutral" | "scheduled"> = {
  new: "scheduled",
  contacted: "warning",
  trial_booked: "scheduled",
  won: "active",
  lost: "danger",
};

function LeadsPageContent() {
  const demo = isDemoMode();
  const searchParams = useSearchParams();
  const initialFollowUpDue = searchParams.get("followUpDue") === "true";
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const leadView = prefs.views.leads;
  const defaultStageFilter = leadView.defaultFilter;
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [funnel, setFunnel] = useState<Record<string, number>>({});
  const [manualStageFilter, setManualStageFilter] = useState<string | null>(null);
  const stageFilter = useMemo(
    () => manualStageFilter ?? (defaultStageFilter === "all" ? "" : defaultStageFilter),
    [manualStageFilter, defaultStageFilter],
  );
  const [followUpDue, setFollowUpDue] = useState(initialFollowUpDue);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [source, setSource] = useState("walk_in");
  const [followUpOn, setFollowUpOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    const qs = new URLSearchParams({ limit: String(leadView.pageSize) });
    if (stageFilter) qs.set("stage", stageFilter);
    if (followUpDue) qs.set("followUpDue", "true");
    try {
      const { data } = await apiFetch<{ items: LeadRow[]; funnel: Record<string, number> }>(`/api/v1/leads?${qs.toString()}`);
      setLeads(data.items);
      setFunnel(data.funnel);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load leads.");
    }
  }, [apiFetch, authenticated, demo, followUpDue, leadView.pageSize, stageFilter]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    const qs = new URLSearchParams({ limit: String(leadView.pageSize) });
    if (stageFilter) qs.set("stage", stageFilter);
    if (followUpDue) qs.set("followUpDue", "true");
    void apiFetch<{ items: LeadRow[]; funnel: Record<string, number> }>(`/api/v1/leads?${qs.toString()}`)
      .then(({ data }) => {
        if (!active) return;
        setLeads(data.items);
        setFunnel(data.funnel);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load leads.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, followUpDue, leadView.pageSize, stageFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch("/api/v1/leads", {
        method: "POST",
        body: {
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          phone: phone.trim(),
          email: email.trim() || null,
          source,
          followUpOn: followUpOn.trim() || null,
        },
      });
      setFirstName("");
      setLastName("");
      setPhone("");
      setEmail("");
      setFollowUpOn("");
      setFeedback("Lead created.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create lead.");
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Leads & Funnel" subtitle="Track prospective members from inquiry to atomic conversion" />
        <Card>
          <CardTitle>Leads CRM (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            Lead CRM, stage transitions, and atomic conversion are available in server mode.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leads & Funnel"
        subtitle="Track prospective members from inquiry to atomic conversion"
        actions={
          <ViewCustomizer
            sectionKey="leads"
            title="Leads"
            columns={[
              { id: "phone", label: "Phone" },
              { id: "source", label: "Source" },
              { id: "followUpOn", label: "Follow-up date" },
            ]}
            filterOptions={[
              { value: "all", label: "All stages" },
              { value: "new", label: "New leads" },
              { value: "contacted", label: "Contacted" },
              { value: "trial_booked", label: "Trial booked" },
              { value: "won", label: "Won" },
              { value: "lost", label: "Lost" },
            ]}
            onApplyFilter={(f) => setManualStageFilter(f === "all" ? "" : f)}
          />
        }
      />

      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">
          {feedback}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {["new", "contacted", "trial_booked", "won", "lost"].map((st) => (
          <Card key={st} className="p-3">
            <p className="text-xs font-medium text-[var(--color-text-secondary)] capitalize">{st.replaceAll("_", " ")}</p>
            <p className="tabular-nums mt-1 text-xl font-bold">{funnel[st] ?? 0}</p>
          </Card>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle className="mb-3">Add lead</CardTitle>
          <form onSubmit={handleCreate} className="space-y-3">
            <div>
              <label htmlFor="ld-first" className="mb-1 block text-xs font-medium">
                First name (required)
              </label>
              <input
                id="ld-first"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ld-last" className="mb-1 block text-xs font-medium">
                Last name (required)
              </label>
              <input
                id="ld-last"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ld-phone" className="mb-1 block text-xs font-medium">
                Phone (required, normalized to E.164)
              </label>
              <input
                id="ld-phone"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ld-email" className="mb-1 block text-xs font-medium">
                Email
              </label>
              <input
                id="ld-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ld-source" className="mb-1 block text-xs font-medium">
                Source
              </label>
              <select
                id="ld-source"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              >
                <option value="walk_in">Walk-in</option>
                <option value="web">Web</option>
                <option value="referral">Referral</option>
                <option value="instagram">Instagram</option>
              </select>
            </div>
            <div>
              <label htmlFor="ld-fu" className="mb-1 block text-xs font-medium">
                Follow-up date
              </label>
              <input
                id="ld-fu"
                type="date"
                value={followUpOn}
                onChange={(e) => setFollowUpOn(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <Button type="submit" className="w-full">
              Create lead
            </Button>
          </form>
        </Card>

        <Card className="space-y-4 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>Pipeline</CardTitle>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium">
                <span>Stage</span>
                <select
                  value={stageFilter}
                  onChange={(e) => setManualStageFilter(e.target.value)}
                  className="min-h-11 rounded-md border border-[var(--color-border)] px-2.5 py-1.5 text-sm"
                >
                  <option value="">All stages</option>
                  <option value="new">New</option>
                  <option value="contacted">Contacted</option>
                  <option value="trial_booked">Trial booked</option>
                  <option value="won">Won</option>
                  <option value="lost">Lost</option>
                </select>
              </label>
              <label className="inline-flex min-h-11 items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={followUpDue}
                  onChange={(e) => setFollowUpDue(e.target.checked)}
                  className="h-4 w-4"
                />
                <span>Follow-up due</span>
              </label>
            </div>
          </div>

          {leads.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">No leads match the selected filters.</p>
          ) : (
            <div tabIndex={0} role="region" aria-label="Leads pipeline table" className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                    <th className="py-2 pr-3">Name</th>
                    {!leadView.hiddenColumns.includes("phone") ? <th className="py-2 pr-3">Phone</th> : null}
                    {!leadView.hiddenColumns.includes("source") ? <th className="py-2 pr-3">Source</th> : null}
                    <th className="py-2 pr-3">Stage</th>
                    {!leadView.hiddenColumns.includes("followUpOn") ? <th className="py-2">Follow-up</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {leads.slice(0, leadView.pageSize).map((l) => {
                    const pad = leadView.density === "compact" ? "py-1.5" : "py-2.5";
                    return (
                      <tr key={l.id} className="border-b border-[var(--color-border)]">
                        <td className={cn("pr-3", pad)}>
                          <Link href={`/leads/${l.id}`} className="font-semibold text-[var(--color-accent-text)] hover:underline">
                            {l.firstName} {l.lastName}
                          </Link>
                        </td>
                        {!leadView.hiddenColumns.includes("phone") ? (
                          <td className={cn("pr-3 font-mono text-xs", pad)}>{l.phone}</td>
                        ) : null}
                        {!leadView.hiddenColumns.includes("source") ? (
                          <td className={cn("pr-3 capitalize", pad)}>{l.source.replaceAll("_", " ")}</td>
                        ) : null}
                        <td className={cn("pr-3", pad)}>
                          <StatusBadge tone={STAGE_TONE[l.stage] ?? "neutral"} label={l.stage.replaceAll("_", " ")} />
                        </td>
                        {!leadView.hiddenColumns.includes("followUpOn") ? (
                          <td className={cn("text-xs", pad)}>{l.followUpOn ?? "—"}</td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

export default function LeadsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading leads...</p>}>
      <LeadsPageContent />
    </Suspense>
  );
}
