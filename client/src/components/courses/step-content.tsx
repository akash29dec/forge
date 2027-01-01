"use client";

import React, { useState } from "react";
import { ArrowLeft, Eye, Pencil, Plus, Trash2, Video } from "lucide-react";
import { Field, hintClass, inputClass, labelClass } from "@/components/student-app/fields";
import { moved, MoveButtons } from "@/components/student-app/home-designer";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PickOrType } from "@/components/ui/pick-or-type";
import { StatusBadge } from "@/components/ui/status-badge";
import type { AdminLesson, CourseChoices, CoursesApi, FullCourse, LessonInput } from "@/lib/courses/admin-api";
import { lengthText } from "@/lib/courses/shared";
import { ITEM_TYPES, MAX_ITEMS, type LessonItem } from "@/lib/courses/terms";
import type { UploadedVideo } from "@/lib/courses/upload";
import { fileSize } from "@/lib/media/plan";
import { useMeetingsApi } from "@/lib/meetings/admin-api";
import { ItemFields, type ClassPlan } from "./item-editor";
import { LessonPlayer, LessonVideoField } from "./lesson-video";
import { ITEM_ICONS, LessonPreview } from "./preview";
import { plural, type Run } from "./shared";

export interface Chapter { name: string | null; lessons: AdminLesson[] }
export function chaptersOf(lessons: AdminLesson[]): Chapter[] {
  const chapters: Chapter[] = [];
  for (const lesson of lessons) {
    const chapter = chapters.find((c) => c.name === lesson.section);
    if (chapter) chapter.lessons.push(lesson); else chapters.push({ name: lesson.section, lessons: [lesson] });
  }
  return chapters;
}

const newId = () => `itm_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;

function SubchapterForm({ api, lesson, chapter, chapters, course, choices, uploadsReady, zone, busy, canSchedule, onSave, onCancel, onError }: {
  api: CoursesApi; lesson: AdminLesson | null; chapter: string; chapters: string[]; course: FullCourse; choices: CourseChoices; uploadsReady: boolean; zone: string; busy: boolean;
  canSchedule: boolean; onSave: (build: () => Promise<LessonInput>) => void; onCancel: () => void; onError: (message: string) => void;
}) {
  const meetings = useMeetingsApi();
  const [plans, setPlans] = useState<Record<string, ClassPlan | undefined>>({});
  const [title, setTitle] = useState(lesson?.title ?? "");
  const [section, setSection] = useState(lesson ? lesson.section ?? "" : chapter);
  const [notes, setNotes] = useState(lesson?.notes ?? "");
  const [preview, setPreview] = useState(lesson?.preview ?? false);
  const [video, setVideo] = useState<(UploadedVideo & { hd: boolean }) | null>(null);
  const [items, setItems] = useState<LessonItem[]>(lesson?.items ?? []);
  const [videoBusy, setVideoBusy] = useState(false);
  const [busyItems, setBusyItems] = useState<string[]>([]);
  const uploading = videoBusy || busyItems.length > 0;
  const videoId = video?.videoId ?? lesson?.videoId ?? null;
  const change = (id: string, patch: Partial<LessonItem>) => setItems((all) => all.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  const busyFor = (id: string) => (on: boolean) => setBusyItems((all) => (on ? [...new Set([...all, id])] : all.filter((x) => x !== id)));

  return (
    <form className="grid gap-4 rounded-xl border border-[var(--color-accent-text)]/40 p-4 sm:grid-cols-2" aria-label={lesson ? "Edit subchapter" : "New subchapter"} onSubmit={(e) => {
      e.preventDefault();
      const unfinished = items.find((item) => (item.type === "pdf" || item.type === "zip" || item.type === "image") && !item.fileId);
      if (unfinished) return onError(`Choose the file for “${unfinished.title || "the attachment"}”, or remove it.`);
      const questions = items.flatMap((item) => (item.type === "quiz" || item.type === "test" ? item.questions ?? [] : []));
      if (items.some((item) => (item.type === "quiz" || item.type === "test") && !item.questions?.length) || questions.some((q) => !q.q.trim() || q.options.some((o) => !o.trim()))) {
        return onError("Fill in every question and answer.");
      }
      const toSchedule = items.filter((item) => item.type === "live" && plans[item.id] && !item.meetingId);
      if (toSchedule.some((item) => !plans[item.id]!.startsAt)) return onError(canSchedule ? "Choose when the live class starts." : "Choose a planned live class, or paste a link.");
      if (toSchedule.some((item) => Date.parse(plans[item.id]!.startsAt) < Date.now() - 5 * 60_000)) return onError("Choose a start time that has not passed.");
      onSave(async () => {
        let done = items;
        for (const item of toSchedule) {
          const plan = plans[item.id]!;
          const { id: meetingId } = await meetings.create({
            title: item.title.trim(), details: null, format: "class", access: "invited", targets: plan.invite.map((s) => `student:${s.id}`), hostId: null, staffIds: [],
            quality: "standard", startsAt: plan.startsAt, endsAt: new Date(Date.parse(plan.startsAt) + plan.minutes * 60_000).toISOString(), remindMinutes: 15, repeatWeeks: 1, notify: true,
          });
          done = done.map((x) => (x.id === item.id ? { ...x, meetingId, startsAt: plan.startsAt } : x));
          // Kept straight away: if saving the subchapter fails, trying again must not plan the class twice.
          setItems(done);
          setPlans((all) => ({ ...all, [item.id]: undefined }));
        }
        return { title: title.trim(), section: section.trim() || null, notes: notes.trim() || null, preview, videoId, items: done };
      });
    }}>
      <Field id="lesson-title" label="Subchapter name"><input id="lesson-title" required autoFocus maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} /></Field>
      <Field id="lesson-section" label="Chapter">
        <PickOrType id="lesson-section" value={section} onChange={setSection} options={chapters} emptyLabel="No chapter" newLabel="+ New chapter"
          newFieldLabel="New chapter name" maxLength={80} placeholder="Week 1: Footwork" className={inputClass} />
      </Field>
      <LessonVideoField api={api} ready={uploadsReady} current={video ?? lesson} onBusy={setVideoBusy} onDone={setVideo} onName={(name) => setTitle((now) => now || name.slice(0, 120))} />
      {videoId && !videoBusy ? <div className="sm:col-span-2"><LessonPlayer key={videoId} api={api} videoId={videoId} title={title || "Video"} /></div> : null}
      <Field id="lesson-notes" label="Description (optional)" wide>
        <textarea id="lesson-notes" rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${inputClass} py-2`} />
      </Field>

      <div className="space-y-3 sm:col-span-2">
        <p className={labelClass}>Resources, quizzes and live classes</p>
        {items.map((item, index) => {
          const Icon = ITEM_ICONS[item.type];
          const type = ITEM_TYPES.find((t) => t.key === item.type)!;
          return (
            <fieldset key={item.id} className="space-y-3 rounded-lg border border-[var(--color-border)] p-3">
              <legend className="flex items-center gap-2 px-1 text-sm font-semibold"><Icon className="size-4" aria-hidden="true" />{type.label}</legend>
              <ItemFields item={item} api={api} ready={uploadsReady} plan={plans[item.id]} liveClasses={choices.liveClasses} zone={zone} canSchedule={canSchedule}
                onBusy={busyFor(item.id)} onChange={(patch) => change(item.id, patch)} onPlan={(plan) => setPlans((all) => ({ ...all, [item.id]: plan }))} />
              <div className="flex items-center gap-1">
                <Button type="button" size="sm" variant="ghost" disabled={busyItems.includes(item.id)} onClick={() => setItems(items.filter((x) => x.id !== item.id))}><Trash2 className="size-4" aria-hidden="true" />Remove</Button>
                <MoveButtons name={item.title || type.label} index={index} count={items.length} onMove={(to) => setItems(moved(items, index, to))} />
              </div>
            </fieldset>
          );
        })}
        {items.length < MAX_ITEMS ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Add to this subchapter">
            {ITEM_TYPES.filter((t) => t.key !== "live" || course.options.live || items.some((i) => i.type === "live")).map((t) => (
              <Button key={t.key} type="button" size="sm" variant="secondary" onClick={() => setItems([...items, { id: newId(), type: t.key, title: t.key === "quiz" ? "Quiz" : t.key === "test" ? "Test" : "", ...(t.key === "test" ? { passPercent: 60, attempts: 1 } : {}) }])}>
                <Plus className="size-4" aria-hidden="true" />{t.add}
              </Button>
            ))}
          </div>
        ) : null}
        {course.options.live ? null : <p className={hintClass}>To add a live class, switch on Live classes under Edit price, Show advanced settings.</p>}
      </div>

      <label className="flex min-h-11 items-center gap-3 text-sm sm:col-span-2">
        <input type="checkbox" className="size-5" checked={preview} onChange={(e) => setPreview(e.target.checked)} />
        <span><span className="block font-semibold">Free preview</span><span className={hintClass}>Every student who can see the course can open this before buying.</span></span>
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" loading={busy} disabled={uploading}>Save subchapter</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
        <span className={hintClass}>{uploading ? "You can save once the upload has finished." : ""}</span>
      </div>
    </form>
  );
}

/** Step 3: chapters, their subchapters and what each holds. */
export function ContentStep({ api, course, choices, uploadsReady, zone, busy, canSchedule, run, onError, reload, onBack, onNext, onEditing }: {
  api: CoursesApi; course: FullCourse; choices: CourseChoices; uploadsReady: boolean; zone: string; busy: boolean; canSchedule: boolean; run: Run; onError: (message: string) => void;
  reload: () => Promise<unknown>; onBack: () => void; onNext: () => void; onEditing: (editing: boolean) => void;
}) {
  const [draft, setDraftState] = useState<{ existing: AdminLesson | null; chapter: string } | null>(null);
  const [naming, setNaming] = useState<{ from: string | null | undefined; name: string } | null>(null);
  const [watching, setWatching] = useState<string | null>(null);
  const [removal, setRemoval] = useState<AdminLesson | null>(null);
  const chapters = chaptersOf(course.lessons);
  const names = chapters.map((c) => c.name).filter((n): n is string => Boolean(n));
  const setDraft = (next: typeof draft) => { setDraftState(next); setWatching(null); onEditing(Boolean(next)); };
  const order = (lessons: AdminLesson[]) => void run(async () => { await api.orderLessons(course.id, lessons.map((l) => l.id)); await reload(); return "Order saved."; });
  const form = draft ? (
    <SubchapterForm key={draft.existing?.id ?? `new-${draft.chapter}`} api={api} lesson={draft.existing} chapter={draft.chapter} chapters={[...new Set([...names, ...(draft.chapter ? [draft.chapter] : [])])]}
      course={course} choices={choices} uploadsReady={uploadsReady} zone={zone} busy={busy} canSchedule={canSchedule} onError={onError} onCancel={() => setDraft(null)}
      onSave={(build) => void run(async () => {
        await api.saveLesson(course.id, await build(), draft.existing ?? undefined);
        setDraft(null);
        await reload();
        return "Subchapter saved.";
      })} />
  ) : null;

  return (
    <div className="space-y-4">
      {!chapters.length && !draft ? <p className="text-sm text-[var(--color-text-secondary)]">Start with a chapter, then add its subchapters. Each one can hold a video, PDFs, links, a quiz, a test or a live class.</p> : null}
      {chapters.map((chapter, c) => (
        <section key={chapter.name ?? ""} className="rounded-xl border border-[var(--color-border)]" aria-label={chapter.name ?? "Lessons without a chapter"}>
          <header className="flex flex-wrap items-center gap-2 border-b border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2">
            <h3 className="min-w-40 flex-1 text-sm font-bold">{c + 1}. {chapter.name ?? "No chapter"}</h3>
            {chapter.name ? <Button type="button" size="sm" variant="ghost" aria-label={`Rename chapter ${chapter.name}`} disabled={busy || Boolean(draft)} onClick={() => setNaming({ from: chapter.name, name: chapter.name! })}><Pencil className="size-4" aria-hidden="true" /></Button> : null}
            <MoveButtons name={chapter.name ?? "chapter"} index={c} count={chapters.length} onMove={(to) => { if (!busy && !draft) order(moved(chapters, c, to).flatMap((x) => x.lessons)); }} />
          </header>
          {naming && naming.from === chapter.name ? (
            <form className="flex flex-wrap items-center gap-2 px-3 pt-3" onSubmit={(e) => { e.preventDefault(); const to = naming.name.trim(); if (!to) return; void run(async () => { await api.renameChapter(course.id, chapter.name, to); setNaming(null); await reload(); return "Chapter renamed."; }); }}>
              <input aria-label="Chapter name" autoFocus maxLength={80} value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.target.value })} className={`${inputClass} flex-1`} />
              <Button type="submit" size="sm" loading={busy}>Rename</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setNaming(null)}>Cancel</Button>
            </form>
          ) : null}
          <ol className="divide-y divide-[var(--color-border)] px-3">
            {chapter.lessons.map((lesson, index) => (
              <li key={lesson.id} className="space-y-3 py-3">
                {draft?.existing?.id === lesson.id ? form : (
                  <>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <span className="w-8 text-sm tabular-nums text-[var(--color-text-secondary)]">{c + 1}.{index + 1}</span>
                      <div className="min-w-44 flex-1">
                        <p className="text-sm font-semibold">{lesson.title}</p>
                        <p className="flex flex-wrap items-center gap-x-3 text-xs text-[var(--color-text-secondary)]">
                          {lesson.videoId ? <span className="inline-flex items-center gap-1"><Video className="size-3.5" aria-hidden="true" />{[lesson.seconds ? lengthText(lesson.seconds) : "Video", lesson.bytes ? fileSize(lesson.bytes) : null, lesson.hd ? "HD" : null].filter(Boolean).join(" · ")}</span> : null}
                          {lesson.items.map((item) => { const Icon = ITEM_ICONS[item.type]; return <span key={item.id} className="inline-flex items-center gap-1"><Icon className="size-3.5" aria-hidden="true" />{item.title}</span>; })}
                        </p>
                      </div>
                      {lesson.videoId || lesson.items.length ? null : <StatusBadge tone="warning" label="Empty" />}
                      {lesson.preview ? <StatusBadge tone="scheduled" label="Free preview" /> : null}
                      <span className="flex items-center">
                        {lesson.videoId || lesson.items.length ? <Button type="button" size="sm" variant="ghost" aria-expanded={watching === lesson.id} aria-label={`Preview ${lesson.title}`} title="Preview" onClick={() => setWatching(watching === lesson.id ? null : lesson.id)}><Eye className="size-4" aria-hidden="true" /></Button> : null}
                        <Button type="button" size="sm" variant="ghost" aria-label={`Edit ${lesson.title}`} disabled={busy || Boolean(draft)} onClick={() => setDraft({ existing: lesson, chapter: lesson.section ?? "" })}><Pencil className="size-4" aria-hidden="true" /></Button>
                        <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${lesson.title}`} disabled={busy || Boolean(draft)} onClick={() => setRemoval(lesson)}><Trash2 className="size-4" aria-hidden="true" /></Button>
                        <MoveButtons name={lesson.title} index={index} count={chapter.lessons.length} onMove={(to) => {
                          if (!busy && !draft) order(chapters.flatMap((x, i) => (i === c ? moved(x.lessons, index, to) : x.lessons)));
                        }} />
                      </span>
                    </div>
                    {watching === lesson.id ? <LessonPreview api={api} lesson={lesson} zone={zone} /> : null}
                  </>
                )}
              </li>
            ))}
          </ol>
          <div className="px-3 pb-3">
            {draft && !draft.existing && draft.chapter === (chapter.name ?? "") ? form : (
              <Button type="button" size="sm" variant="secondary" disabled={busy || Boolean(draft)} onClick={() => setDraft({ existing: null, chapter: chapter.name ?? "" })}><Plus className="size-4" aria-hidden="true" />Add subchapter {c + 1}.{chapter.lessons.length + 1}</Button>
            )}
          </div>
        </section>
      ))}

      {/* A new chapter exists once its first subchapter is saved. */}
      {draft && !draft.existing && !chapters.some((c) => (c.name ?? "") === draft.chapter) ? form : null}
      {naming && naming.from === undefined ? (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); const name = naming.name.trim(); if (!name) return; setNaming(null); setDraft({ existing: null, chapter: name }); }}>
          <div className="min-w-56 flex-1"><label htmlFor="chapter-name" className={labelClass}>Chapter name</label><input id="chapter-name" autoFocus required maxLength={80} value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.target.value })} placeholder="Week 1: Footwork" className={inputClass} /></div>
          <Button type="submit">Add its first subchapter</Button>
          <Button type="button" variant="ghost" onClick={() => setNaming(null)}>Cancel</Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="ghost" disabled={busy || Boolean(draft)} onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />Back</Button>
          <Button type="button" variant="secondary" disabled={busy || Boolean(draft)} onClick={() => setNaming({ from: undefined, name: "" })}><Plus className="size-4" aria-hidden="true" />Add chapter</Button>
          <Button type="button" disabled={busy || Boolean(draft)} onClick={onNext}>Continue to review</Button>
          <span className={hintClass}>{plural(course.lessons.length, "subchapter")}</span>
        </div>
      )}
      <ConfirmDialog open={Boolean(removal)} onOpenChange={(open) => { if (!open) setRemoval(null); }} title="Delete subchapter" description={removal?.title ?? ""} confirmLabel="Delete"
        consequence="Its video and files are deleted for good, also for students who have the course."
        onConfirm={() => run(async () => { const lesson = removal!; await api.removeLesson(lesson.id); setRemoval(null); await reload(); return `“${lesson.title}” deleted.`; })} />
    </div>
  );
}
