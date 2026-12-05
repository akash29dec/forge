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

interface ServerTrainerRow {
  id: string;
  name: string;
  specialty: string;
  email: string | null;
  status: string;
}

function ServerTrainersView() {
  const { user, authenticated, apiFetch } = useSession();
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
      <PageHeader title="Trainers" subtitle="Trainer directory, availability, and assigned members" />

      {feedback ? (
        <p role="status" className="rounded border border-[var(--color-border)] bg-white p-3 text-sm">
          {feedback}
        </p>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        {trainers.map((tr) => (
          <Card key={tr.id} className="space-y-2">
            <div className="flex items-start justify-between">
              <div>
                <Link href={`/trainers/${tr.id}`} className="text-base font-semibold text-[var(--color-accent)] hover:underline">
                  {tr.name}
                </Link>
                <p className="text-xs text-[var(--color-text-secondary)]">{tr.specialty}</p>
              </div>
              <StatusBadge tone={tr.status === "active" ? "active" : "neutral"} label={tr.status} />
            </div>
            <p className="text-xs text-[var(--color-text-secondary)]">{tr.email ?? "No email"}</p>
          </Card>
        ))}
      </div>

      {user?.role === "owner" || user?.role === "manager" ? (
        <Card>
          <CardTitle>Add trainer</CardTitle>
          <form onSubmit={handleCreate} className="mt-3 grid gap-3 sm:grid-cols-5">
            <input
              aria-label="Trainer name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Name"
              className="min-h-11 rounded border border-[var(--color-border)] px-3 text-sm"
            />
            <input
              aria-label="Specialty"
              required
              value={specialty}
              onChange={(e) => setSpecialty(e.target.value)}
              placeholder="Specialty"
              className="min-h-11 rounded border border-[var(--color-border)] px-3 text-sm"
            />
            <input
              aria-label="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Phone"
              className="min-h-11 rounded border border-[var(--color-border)] px-3 text-sm"
            />
            <input
              aria-label="Email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email"
              className="min-h-11 rounded border border-[var(--color-border)] px-3 text-sm"
            />
            <Button type="submit">Add trainer</Button>
          </form>
        </Card>
      ) : null}
    </div>
  );
}

function DemoTrainersView() {
  const { state } = useDemoStore();

  return (
    <div className="space-y-6">
      <PageHeader title="Trainers" subtitle="Trainer directory, availability, and assigned members" />
      <div className="grid gap-4 md:grid-cols-2">
        {state.trainers.map((tr) => {
          const assignedCount = state.trainerAssignments.filter(
            (a) => a.trainerId === tr.id && a.assignedTo === null,
          ).length;
          return (
            <Card key={tr.id} className="space-y-2">
              <div className="flex items-start justify-between">
                <div>
                  <Link href={`/trainers/${tr.id}`} className="text-base font-semibold text-[var(--color-accent)] hover:underline">
                    {tr.name}
                  </Link>
                  <p className="text-xs text-[var(--color-text-secondary)]">{tr.specialty}</p>
                </div>
                <StatusBadge tone={tr.status === "active" ? "active" : "neutral"} label={tr.status} />
              </div>
              <p className="text-xs text-[var(--color-text-secondary)]">
                {tr.email} · {assignedCount} assigned member(s)
              </p>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

export default function TrainersPage() {
  return isDemoMode() ? <DemoTrainersView /> : <ServerTrainersView />;
}
