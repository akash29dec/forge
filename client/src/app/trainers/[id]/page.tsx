"use client";

import React, { use, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/lib/data/mode";
import { useSession } from "@/lib/auth/session-context";

interface ServerTrainerDetail {
  id: string;
  name: string;
  specialty: string;
  email: string | null;
  phone: string | null;
  status: string;
}

interface ServerAvailability {
  id: string;
  startsAt: string;
  endsAt: string;
}

interface ServerMemberOpt {
  id: string;
  memberCode: string;
  displayName: string;
}

interface ServerClassOpt {
  id: string;
  name: string;
  startsAt: string;
}

function ServerTrainerDetailView({ id }: { id: string }) {
  const { authenticated, apiFetch } = useSession();
  const [trainer, setTrainer] = useState<ServerTrainerDetail | null>(null);
  const [availability, setAvailability] = useState<ServerAvailability[]>([]);
  const [assignedMembers, setAssignedMembers] = useState<ServerMemberOpt[]>([]);
  const [classes, setClasses] = useState<ServerClassOpt[]>([]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    Promise.all([
      apiFetch<ServerTrainerDetail>(`/api/v1/trainers/${id}`),
      apiFetch<{ items: ServerAvailability[] }>(`/api/v1/trainers/${id}/availability`),
      apiFetch<{ items: ServerMemberOpt[] }>(`/api/v1/members?trainerId=${id}&limit=50`).catch(() => ({
        data: { items: [] as ServerMemberOpt[] },
      })),
      apiFetch<{ items: ServerClassOpt[] }>(`/api/v1/classes?trainerId=${id}`),
    ])
      .then(([tr, av, mem, cls]) => {
        if (!active) return;
        setTrainer(tr.data);
        setAvailability(av.data.items);
        setAssignedMembers(mem.data.items);
        setClasses(cls.data.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  if (!trainer) {
    return <PageHeader title="Trainer" backHref="/trainers" backLabel="Trainers" />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={trainer.name}
        subtitle={`${trainer.specialty} · ${trainer.email ?? "No email"} · ${trainer.phone ?? "No phone"}`}
        backHref="/trainers"
        backLabel="Trainers"
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle>Availability windows</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {availability.map((av) => (
              <li key={av.id} className="tabular-nums rounded bg-[var(--color-bg-subtle)] p-2">
                {av.startsAt} → {av.endsAt}
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardTitle>Assigned members ({assignedMembers.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {assignedMembers.map((m) => (
              <li key={m.id}>
                <Link href={`/members/${m.id}`} className="text-[var(--color-accent)] hover:underline">
                  {m.displayName} ({m.memberCode})
                </Link>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardTitle>Scheduled classes ({classes.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {classes.map((c) => (
              <li key={c.id}>
                <Link href={`/classes/${c.id}`} className="text-[var(--color-accent)] hover:underline">
                  {c.name}
                </Link>
                <p className="tabular-nums text-xs text-[var(--color-text-secondary)]">{c.startsAt}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function DemoTrainerDetailView({ id }: { id: string }) {
  const { state } = useDemoStore();
  const trainer = state.trainers.find((t) => t.id === id);

  if (!trainer) {
    return <PageHeader title="Trainer not found" backHref="/trainers" backLabel="Trainers" />;
  }

  const assigned = state.trainerAssignments
    .filter((a) => a.trainerId === trainer.id && a.assignedTo === null)
    .map((a) => state.members.find((m) => m.id === a.memberId))
    .filter(Boolean);

  const classes = state.classes.filter((c) => c.trainerId === trainer.id);

  return (
    <div className="space-y-6">
      <PageHeader
        title={trainer.name}
        subtitle={`${trainer.specialty} · ${trainer.email} · ${trainer.phone}`}
        backHref="/trainers"
        backLabel="Trainers"
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle>Availability windows</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {trainer.availability.map((av) => (
              <li key={av.id} className="tabular-nums rounded bg-[var(--color-bg-subtle)] p-2">
                {av.startsAt} → {av.endsAt}
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardTitle>Assigned members ({assigned.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {assigned.map((m) =>
              m ? (
                <li key={m.id}>
                  <Link href={`/members/${m.id}`} className="text-[var(--color-accent)] hover:underline">
                    {m.firstName} {m.lastName} ({m.memberCode})
                  </Link>
                </li>
              ) : null,
            )}
          </ul>
        </Card>

        <Card>
          <CardTitle>Scheduled classes ({classes.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {classes.map((c) => (
              <li key={c.id}>
                <Link href={`/classes/${c.id}`} className="text-[var(--color-accent)] hover:underline">
                  {c.name}
                </Link>
                <p className="tabular-nums text-xs text-[var(--color-text-secondary)]">{c.startsAt}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

export default function TrainerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return isDemoMode() ? <DemoTrainerDetailView id={id} /> : <ServerTrainerDetailView id={id} />;
}
