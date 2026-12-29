"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarPlus, MessagesSquare, Plus, UserMinus, Users } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { MemberCombobox } from "@/components/members/member-combobox";
import { useSession } from "@/lib/auth/session-context";
import { useDemoStore } from "@/demo/demo-store";
import {
  formatWeekdays,
  SUGGESTED_LEVELS,
  SUGGESTED_STYLES,
  useDanceApi,
  WEEKDAYS,
  type BatchDetail,
  type BatchInput,
  type BatchSummary,
  type DanceLevel,
  type DanceStyle,
} from "@/lib/dance/dance-api";
import { can } from "@/lib/access/permissions";

interface TrainerOption { id: string; name: string; status?: string }

const inputClass = "min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm";
const labelClass = "mb-1 block text-xs font-semibold";

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function emptyBatch(): BatchInput {
  return {
    name: "", styleId: "", levelId: null, instructorId: null, ageGroup: null, weekdays: [],
    startTime: "17:00", durationMinutes: 60, room: null, capacity: 20,
    startsOn: new Date().toISOString().slice(0, 10), endsOn: null,
  };
}

export default function BatchesPage() {
  const api = useDanceApi();
  const { user, authenticated, apiFetch } = useSession();
  const { state: demoState } = useDemoStore();
  const me = api.demo ? { role: demoState.activeRole } : user;
  const canManage = can(me, "batches.manage");
  const canDesk = can(me, "classes.manage");

  const [styles, setStyles] = useState<DanceStyle[]>([]);
  const [levels, setLevels] = useState<DanceLevel[]>([]);
  const [batches, setBatches] = useState<BatchSummary[]>([]);
  const [serverTrainers, setServerTrainers] = useState<TrainerOption[]>([]);
  const [selected, setSelected] = useState<BatchDetail | null>(null);
  const [form, setForm] = useState<BatchInput | null>(null);
  const [newStyle, setNewStyle] = useState("");
  const [newLevel, setNewLevel] = useState("");
  const [studentId, setStudentId] = useState("");
  const [joinChat, setJoinChat] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const trainers: TrainerOption[] = api.demo ? demoState.trainers : serverTrainers;

  const reload = useCallback(async () => {
    const [s, l, b] = await Promise.all([api.listStyles(), api.listLevels(), api.listBatches()]);
    setStyles(s);
    setLevels(l);
    setBatches(b);
  }, [api]);

  useEffect(() => {
    if (!api.demo && !authenticated) return;
    let active = true;
    Promise.all([api.listStyles(), api.listLevels(), api.listBatches()])
      .then(([s, l, b]) => {
        if (!active) return;
        setStyles(s);
        setLevels(l);
        setBatches(b);
      })
      .catch((e) => active && setError(errorText(e, "Could not load batches.")));
    if (!api.demo && canDesk) {
      apiFetch<{ items: TrainerOption[] }>("/api/v1/trainers")
        .then(({ data }) => active && setServerTrainers(data.items.filter((t) => t.status !== "inactive")))
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [api, apiFetch, authenticated, canDesk]);

  async function run(task: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await task();
      if (message) setNotice(message);
    } catch (e) {
      setError(errorText(e, "Something went wrong."));
    } finally {
      setBusy(false);
    }
  }

  const grouped = useMemo(() => {
    const map = new Map<string, BatchSummary[]>();
    for (const b of batches) map.set(b.styleName, [...(map.get(b.styleName) ?? []), b]);
    return [...map.entries()];
  }, [batches]);

  const openBatch = (id: string) => run(async () => setSelected(await api.getBatch(id)));

  const saveBatch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    void run(async () => {
      const result = await api.createBatch(form);
      setForm(null);
      await reload();
      return `Batch created with its own group chat. ${result.sessionsCreated} class sessions scheduled for the next 4 weeks.`;
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Batches"
        subtitle="Recurring weekly classes by dance style, level and age group"
        actions={canManage && !form ? (
          <Button type="button" onClick={() => setForm({ ...emptyBatch(), styleId: styles.find((s) => s.active)?.id ?? "" })}>
            <Plus className="size-4" aria-hidden="true" /> New batch
          </Button>
        ) : null}
      />

      {error ? <p role="alert" className="rounded-lg bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">{notice}</p> : null}

      {form ? (
        <Card className="space-y-4">
          <CardTitle>New batch</CardTitle>
          {!styles.length ? (
            <p className="text-sm text-[var(--color-text-secondary)]">Add at least one dance style below first.</p>
          ) : (
            <form onSubmit={saveBatch} className="grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="batch-name" className={labelClass}>Batch name</label>
                <input id="batch-name" required maxLength={120} value={form.name} placeholder="e.g. Kathak Juniors (Tue/Thu)"
                  onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label htmlFor="batch-style" className={labelClass}>Dance style</label>
                <select id="batch-style" required value={form.styleId} onChange={(e) => setForm({ ...form, styleId: e.target.value })} className={inputClass}>
                  {styles.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="batch-level" className={labelClass}>Level</label>
                <select id="batch-level" value={form.levelId ?? ""} onChange={(e) => setForm({ ...form, levelId: e.target.value || null })} className={inputClass}>
                  <option value="">Any level</option>
                  {levels.filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="batch-age" className={labelClass}>Age group</label>
                <input id="batch-age" maxLength={40} value={form.ageGroup ?? ""} placeholder="e.g. 8-12 years, Adults"
                  onChange={(e) => setForm({ ...form, ageGroup: e.target.value || null })} className={inputClass} />
              </div>
              <fieldset className="md:col-span-2">
                <legend className={labelClass}>Days</legend>
                <div className="flex flex-wrap gap-2">
                  {WEEKDAYS.map((d) => {
                    const on = form.weekdays.includes(d.value);
                    return (
                      <label key={d.value} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-xs font-medium ${on ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)]" : "border-[var(--color-border)]"}`}>
                        <input type="checkbox" checked={on} aria-label={d.label}
                          onChange={(e) => setForm({ ...form, weekdays: e.target.checked ? [...form.weekdays, d.value].sort() : form.weekdays.filter((x) => x !== d.value) })} />
                        {d.short}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="batch-time" className={labelClass}>Start time</label>
                  <input id="batch-time" type="time" required value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} className={inputClass} />
                </div>
                <div>
                  <label htmlFor="batch-duration" className={labelClass}>Minutes</label>
                  <input id="batch-duration" type="number" min={15} max={480} required value={form.durationMinutes}
                    onChange={(e) => setForm({ ...form, durationMinutes: e.currentTarget.valueAsNumber || 60 })} className={inputClass} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="batch-room" className={labelClass}>Room</label>
                  <input id="batch-room" maxLength={120} value={form.room ?? ""} placeholder="Studio A"
                    onChange={(e) => setForm({ ...form, room: e.target.value || null })} className={inputClass} />
                </div>
                <div>
                  <label htmlFor="batch-capacity" className={labelClass}>Capacity</label>
                  <input id="batch-capacity" type="number" min={1} max={500} required value={form.capacity}
                    onChange={(e) => setForm({ ...form, capacity: e.currentTarget.valueAsNumber || 1 })} className={inputClass} />
                </div>
              </div>
              <div>
                <label htmlFor="batch-instructor" className={labelClass}>Instructor</label>
                <select id="batch-instructor" value={form.instructorId ?? ""} onChange={(e) => setForm({ ...form, instructorId: e.target.value || null })} className={inputClass}>
                  <option value="">Not assigned yet</option>
                  {trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="batch-start" className={labelClass}>Starts on</label>
                <input id="batch-start" type="date" required value={form.startsOn} onChange={(e) => setForm({ ...form, startsOn: e.target.value })} className={inputClass} />
              </div>
              <div className="flex gap-2 md:col-span-2">
                <Button type="submit" loading={busy} disabled={!form.weekdays.length}>Create batch and schedule classes</Button>
                <Button type="button" variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
              </div>
            </form>
          )}
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        <div className="space-y-4">
          {!batches.length ? (
            <Card><p className="text-sm text-[var(--color-text-secondary)]">No batches yet. {canManage ? "Create your first batch above." : "Ask a branch admin to create batches."}</p></Card>
          ) : grouped.map(([styleName, items]) => (
            <Card key={styleName} className="space-y-2">
              <CardTitle className="flex items-center gap-2">
                <span aria-hidden="true" className="size-3 rounded-full" style={{ backgroundColor: items[0]?.styleColor ?? "var(--color-accent)" }} />
                {styleName}
              </CardTitle>
              <ul className="divide-y divide-[var(--color-border)]">
                {items.map((b) => (
                  <li key={b.id}>
                    <button type="button" onClick={() => void openBatch(b.id)}
                      className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-3 text-left hover:bg-[var(--color-bg-hover)]">
                      <span>
                        <span className="block text-sm font-semibold">{b.name}</span>
                        <span className="block text-xs text-[var(--color-text-secondary)]">
                          {formatWeekdays(b.weekdays)} · {b.startTime} · {b.durationMinutes} min
                          {b.levelName ? ` · ${b.levelName}` : ""}{b.ageGroup ? ` · ${b.ageGroup}` : ""}{b.room ? ` · ${b.room}` : ""}
                        </span>
                        <span className="block text-xs text-[var(--color-text-secondary)]">{b.instructorName ?? "No instructor yet"}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-xs tabular-nums"><Users className="size-3.5" aria-hidden="true" />{b.activeStudents}/{b.capacity}</span>
                        <StatusBadge tone={b.status === "active" ? "active" : "neutral"} label={b.status} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>

        <div className="space-y-4">
          {selected ? (
            <Card className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle>{selected.name}</CardTitle>
                  <p className="text-xs text-[var(--color-text-secondary)]">{selected.styleName} · {formatWeekdays(selected.weekdays)} at {selected.startTime}</p>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(null)}>Close</Button>
              </div>
              {can(me, "chat.view") && selected.status !== "archived" ? (
                <Link href={`/chat?group=${encodeURIComponent(selected.id)}`} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold underline">
                  <MessagesSquare className="size-4" aria-hidden="true" /> Open group chat
                </Link>
              ) : null}
              {canDesk ? (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="secondary" loading={busy} disabled={selected.status !== "active"}
                    onClick={() => void run(async () => `${(await api.scheduleBatch(selected.id, 4)).sessionsCreated} new sessions added for the next 4 weeks.`)}>
                    <CalendarPlus className="size-3.5" aria-hidden="true" /> Schedule next 4 weeks
                  </Button>
                  {canManage ? (
                    <Button type="button" size="sm" variant="ghost" loading={busy}
                      onClick={() => void run(async () => {
                        const status = selected.status === "active" ? "paused" : "active";
                        await api.updateBatch(selected.id, selected.version, { status });
                        setSelected(await api.getBatch(selected.id));
                        await reload();
                        return status === "paused" ? "Batch paused. No new sessions will be scheduled." : "Batch resumed.";
                      })}>
                      {selected.status === "active" ? "Pause batch" : "Resume batch"}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {canDesk ? (
                <form onSubmit={(e) => {
                  e.preventDefault();
                  if (!studentId) return;
                  void run(async () => {
                    await api.addStudent(selected.id, studentId, joinChat);
                    setStudentId("");
                    setSelected(await api.getBatch(selected.id));
                    await reload();
                    return joinChat ? "Student added to the batch and its group chat." : "Student added to the batch.";
                  });
                }}>
                  <div className="flex items-end gap-2">
                    <MemberCombobox label="Add student" value={studentId} onChange={(id) => setStudentId(id)} className="flex-1" />
                    <Button type="submit" size="sm" disabled={!studentId} loading={busy}>Add</Button>
                  </div>
                  <label className="flex min-h-11 items-center gap-2 text-xs font-medium">
                    <input type="checkbox" checked={joinChat} onChange={(e) => setJoinChat(e.target.checked)} />
                    Also add to this batch&apos;s group chat
                  </label>
                </form>
              ) : null}
              <div>
                <p className="mb-1 text-xs font-semibold">Students ({selected.students.filter((s) => !s.leftOn).length}/{selected.capacity})</p>
                {selected.students.length ? (
                  <ul className="divide-y divide-[var(--color-border)] text-sm">
                    {selected.students.map((s) => (
                      <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                        <span className={s.leftOn ? "text-[var(--color-text-secondary)] line-through" : ""}>
                          {s.firstName} {s.lastName} <span className="text-xs text-[var(--color-text-secondary)]">{s.memberCode}</span>
                        </span>
                        {!s.leftOn && canDesk ? (
                          <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${s.firstName} from batch`}
                            onClick={() => void run(async () => {
                              await api.removeStudent(selected.id, s.id);
                              setSelected(await api.getBatch(selected.id));
                              await reload();
                            })}>
                            <UserMinus className="size-3.5" aria-hidden="true" />
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-xs text-[var(--color-text-secondary)]">No students yet.</p>}
              </div>
            </Card>
          ) : null}

          <Card className="space-y-3">
            <CardTitle>Dance styles</CardTitle>
            <div className="flex flex-wrap gap-2">
              {styles.map((s) => (
                <span key={s.id} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border)] px-2.5 py-1 text-xs">
                  <span aria-hidden="true" className="size-2.5 rounded-full" style={{ backgroundColor: s.color ?? "var(--color-accent)" }} />{s.name}
                </span>
              ))}
            </div>
            {canManage ? (
              <form className="flex gap-2" onSubmit={(e) => {
                e.preventDefault();
                const name = newStyle.trim();
                if (!name) return;
                void run(async () => {
                  await api.createStyle({ name });
                  setNewStyle("");
                  await reload();
                });
              }}>
                <input aria-label="New dance style" list="style-suggestions" value={newStyle} maxLength={80} placeholder="Add a style, e.g. Kathak"
                  onChange={(e) => setNewStyle(e.target.value)} className={inputClass} />
                <datalist id="style-suggestions">{SUGGESTED_STYLES.map((s) => <option key={s} value={s} />)}</datalist>
                <Button type="submit" size="sm" variant="secondary" disabled={!newStyle.trim()}>Add</Button>
              </form>
            ) : null}
          </Card>

          <Card className="space-y-3">
            <CardTitle>Levels</CardTitle>
            <div className="flex flex-wrap gap-2">
              {levels.map((l) => <span key={l.id} className="rounded-full border border-[var(--color-border)] px-2.5 py-1 text-xs">{l.name}</span>)}
            </div>
            {canManage ? (
              <form className="flex gap-2" onSubmit={(e) => {
                e.preventDefault();
                const name = newLevel.trim();
                if (!name) return;
                void run(async () => {
                  await api.createLevel({ name, sortOrder: levels.length });
                  setNewLevel("");
                  await reload();
                });
              }}>
                <input aria-label="New level" list="level-suggestions" value={newLevel} maxLength={80} placeholder="Add a level, e.g. Beginner"
                  onChange={(e) => setNewLevel(e.target.value)} className={inputClass} />
                <datalist id="level-suggestions">{SUGGESTED_LEVELS.map((s) => <option key={s} value={s} />)}</datalist>
                <Button type="submit" size="sm" variant="secondary" disabled={!newLevel.trim()}>Add</Button>
              </form>
            ) : null}
          </Card>
        </div>
      </div>
    </div>
  );
}
