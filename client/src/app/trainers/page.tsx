"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { ViewCustomizer } from "@/components/ui/section-customizer";
import { useCustomization } from "@/lib/customization/preferences";
import { cn } from "@/lib/utils";

interface ServerTrainerRow {
  id: string;
  name: string;
  specialty: string;
  email: string | null;
  status: string;
}

function ServerTrainersView() {
  const { user, authenticated, apiFetch } = useSession();
  const { getSectionView } = useCustomization();
  const trView = getSectionView("trainers");
  const [trainers, setTrainers] = useState<ServerTrainerRow[]>([]);
  const [name, setName] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await apiFetch<{ items: ServerTrainerRow[] }>("/api/v1/trainers");
      setTrainers(data.items);
    } catch {
      // ignore
    }
  }, [apiFetch]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void apiFetch<{ items: ServerTrainerRow[] }>("/api/v1/trainers")
      .then(({ data }) => {
        if (active) setTrainers(data.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch("/api/v1/trainers", {
        method: "POST",
        body: { name: name.trim(), specialty: specialty.trim(), phone: phone.trim() || null, email: email.trim() || null },
      });
      setName("");
      setSpecialty("");
      setEmail("");
      setPhone("");
      setFeedback("Trainer created.");
      await load();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Failed to create trainer.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Trainers"
        subtitle="Trainer directory, availability, and assigned members"
        actions={
          <ViewCustomizer
            sectionKey="trainers"
            title="Trainers"
            columns={[
              { id: "specialty", label: "Specialty" },
              { id: "status", label: "Status badge" },
              { id: "email", label: "Email" },
            ]}
          />
        }
      />

      {feedback ? (
        <p role="status" className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-sm text-[var(--color-text-primary)]">
          {feedback}
        </p>
      ) : null}

      {trainers.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No trainers registered yet.</p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {trainers.slice(0, trView.pageSize).map((tr) => (
            <Card key={tr.id} className={cn(trView.density === "compact" ? "space-y-1 p-3.5" : "space-y-2")}>
              <div className="flex items-start justify-between">
                <div>
                  <Link href={`/trainers/${tr.id}`} className="text-base font-semibold text-[var(--color-accent-text)] hover:underline">
                    {tr.name}
                  </Link>
                  {!trView.hiddenColumns.includes("specialty") ? (
                    <p className="text-xs text-[var(--color-text-secondary)]">{tr.specialty}</p>
                  ) : null}
                </div>
                {!trView.hiddenColumns.includes("status") ? (
                  <StatusBadge tone={tr.status === "active" ? "active" : "neutral"} label={tr.status} />
                ) : null}
              </div>
              {!trView.hiddenColumns.includes("email") ? (
                <p className="text-xs text-[var(--color-text-secondary)]">{tr.email ?? "No email"}</p>
              ) : null}
            </Card>
          ))}
        </div>
      )}

      {user?.role === "owner" || user?.role === "manager" ? (
        <Card>
          <CardTitle>Add trainer</CardTitle>
          <form onSubmit={handleCreate} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label htmlFor="tr-name" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                Name (required)
              </label>
              <input
                id="tr-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Arjun Rao"
                className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="tr-spec" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                Specialty (required)
              </label>
              <input
                id="tr-spec"
                required
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                placeholder="Strength & conditioning"
                className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="tr-phone" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                Phone
              </label>
              <input
                id="tr-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+919000000011"
                className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="tr-email" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                Email
              </label>
              <input
                id="tr-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="trainer@example.com"
                className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full">Add trainer</Button>
            </div>
          </form>
        </Card>
      ) : null}
    </div>
  );
}

function DemoTrainersView() {
  const { state } = useDemoStore();
  const { getSectionView } = useCustomization();
  const trView = getSectionView("trainers");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Trainers"
        subtitle="Trainer directory, availability, and assigned members"
        actions={
          <ViewCustomizer
            sectionKey="trainers"
            title="Trainers"
            columns={[
              { id: "specialty", label: "Specialty" },
              { id: "status", label: "Status badge" },
              { id: "email", label: "Email & member count" },
            ]}
          />
        }
      />
      {state.trainers.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No trainers registered yet.</p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {state.trainers.slice(0, trView.pageSize).map((tr) => {
            const assignedCount = state.trainerAssignments.filter(
              (a) => a.trainerId === tr.id && a.assignedTo === null,
            ).length;
            return (
              <Card key={tr.id} className={cn(trView.density === "compact" ? "space-y-1 p-3.5" : "space-y-2")}>
                <div className="flex items-start justify-between">
                  <div>
                    <Link href={`/trainers/${tr.id}`} className="text-base font-semibold text-[var(--color-accent-text)] hover:underline">
                      {tr.name}
                    </Link>
                    {!trView.hiddenColumns.includes("specialty") ? (
                      <p className="text-xs text-[var(--color-text-secondary)]">{tr.specialty}</p>
                    ) : null}
                  </div>
                  {!trView.hiddenColumns.includes("status") ? (
                    <StatusBadge tone={tr.status === "active" ? "active" : "neutral"} label={tr.status} />
                  ) : null}
                </div>
                {!trView.hiddenColumns.includes("email") ? (
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    {tr.email} · {assignedCount} assigned member(s)
                  </p>
                ) : null}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function TrainersPage() {
  return isDemoMode() ? <DemoTrainersView /> : <ServerTrainersView />;
}
