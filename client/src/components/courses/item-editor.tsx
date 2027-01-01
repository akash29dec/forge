"use client";

import React, { useEffect, useRef, useState } from "react";
import { Plus, Trash2, Upload, X } from "lucide-react";
import { MemberCombobox } from "@/components/members/member-combobox";
import { Field, hintClass, inputClass, labelClass } from "@/components/student-app/fields";
import { Button } from "@/components/ui/button";
import type { CourseChoices, CoursesApi } from "@/lib/courses/admin-api";
import { FILE_LIMITS, MAX_QUESTIONS, type LessonItem, type Question } from "@/lib/courses/terms";
import { fileSize, savedText } from "@/lib/media/plan";
import { toField, fromField } from "@/lib/student-app/time";
import { FilePreview } from "./preview";
import { dayTimeText } from "./shared";

/** Picks a PDF, picture or zip file, makes it smaller where that is possible, then encrypts and uploads it. */
function FileField({ item, api, ready, onBusy, onChange }: { item: LessonItem; api: CoursesApi; ready: boolean; onBusy: (busy: boolean) => void; onChange: (patch: Partial<LessonItem>) => void }) {
  const kind = item.type as "pdf" | "zip" | "image";
  const [shrink, setShrink] = useState(kind !== "zip");
  const [state, setState] = useState<{ step: string; done: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const control = new AbortController();
    stop.current = control;
    const { signal } = control;
    const show = (step: string) => (done: number) => { if (!signal.aborted) setState({ step, done }); };
    setError(null);
    setNote(null);
    onBusy(true);
    try {
      let blob: Blob = file;
      let mime = kind === "zip" ? "application/zip" : kind === "pdf" ? "application/pdf" : file.type;
      if (kind === "pdf" && shrink) {
        show("Making the PDF smaller")(0);
        // A PDF that cannot be redrawn here (locked or unusual) is sent as it is.
        const { compressPdf } = await import("@/lib/courses/pdf-compress");
        blob = await compressPdf(file, { signal, onProgress: show("Making the PDF smaller") }).catch((problem: unknown) => { signal.throwIfAborted(); console.warn(problem); return file; });
      }
      if (kind === "image") {
        show("Shrinking the picture")(0);
        const { prepareMedia } = await import("@/lib/media/compress");
        const media = await prepareMedia(file, { hd: !shrink, signal, onProgress: show("Shrinking the picture") });
        if (media.kind !== "picture") throw new Error("Choose a picture.");
        blob = media.blob;
        mime = blob.type;
      }
      if (blob.size > FILE_LIMITS[kind].bytes) throw new Error(`Keep this file under ${fileSize(FILE_LIMITS[kind].bytes)}. It is ${fileSize(blob.size)}.`);
      show("Uploading")(0);
      const { uploadFile } = await import("@/lib/courses/upload");
      const { fileId, bytes } = await uploadFile(blob, { mime, signal, onProgress: show("Uploading"), api: api.video });
      if (signal.aborted) return;
      onChange({ fileId, bytes, mime, title: item.title || file.name.replace(/\.[^.]+$/, "").slice(0, 120) });
      setNote(blob.size < file.size ? `Uploaded: ${savedText(file.size, blob.size)}.` : `Uploaded: ${fileSize(blob.size)}.`);
    } catch (problem) {
      if (!signal.aborted) setError(problem instanceof Error ? problem.message : "The file could not be uploaded.");
    } finally {
      if (stop.current === control) { setState(null); onBusy(false); }
    }
  };

  if (!ready) return <p className={hintClass}>{api.demo ? "Demo mode has no file storage. Use the live app to upload files." : "Uploads need file storage. Follow docs/STUDENT_APP.md to turn it on."}</p>;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="secondary" loading={Boolean(state)}>
          <label className="cursor-pointer">
            <Upload className="size-4" aria-hidden="true" />{item.fileId ? "Replace file" : "Choose file"}
            <input type="file" accept={FILE_LIMITS[kind].accept} disabled={Boolean(state)} className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
        </Button>
        {kind === "zip" ? <span className={hintClass}>A zip file is already compressed.</span> : (
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold"><input type="checkbox" className="size-5" checked={shrink} disabled={Boolean(state)} onChange={(e) => setShrink(e.target.checked)} />Compress</label>
        )}
        {item.fileId && item.bytes ? <span className="text-sm">Uploaded: {fileSize(item.bytes)}</span> : null}
      </div>
      {kind === "pdf" && shrink ? <p className={hintClass}>Compressing redraws each page as a picture, so text in the PDF can no longer be selected. It is used only when the file gets smaller.</p> : null}
      {state ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <progress aria-label={state.step} max={1} value={state.done || undefined} className="h-2 min-w-40 flex-1" />
          <span role="status">{state.step}{state.done ? ` ${Math.round(state.done * 100)}%` : "…"}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => { stop.current?.abort(); stop.current = null; setState(null); onBusy(false); }}>Stop</Button>
        </div>
      ) : null}
      {note ? <p role="status" className={hintClass}>{note}</p> : null}
      {error ? <p role="alert" className="text-sm text-[var(--color-danger-text)]">{error}</p> : null}
      {item.fileId && !state ? <FilePreview key={item.fileId} api={api} item={item} /> : null}
    </div>
  );
}

/** A live class to be scheduled when the subchapter is saved. */
export interface ClassPlan { startsAt: string; minutes: number; invite: { id: string; name: string }[] }
export const newClassPlan = (): ClassPlan => ({ startsAt: "", minutes: 60, invite: [] });
const LENGTHS = [30, 45, 60, 75, 90, 120, 180];

function LiveFields({ item, plan, liveClasses, zone, canSchedule, onPlan, onChange }: {
  item: LessonItem; plan: ClassPlan | undefined; liveClasses: CourseChoices["liveClasses"]; zone: string; canSchedule: boolean;
  onPlan: (plan: ClassPlan | undefined) => void; onChange: (patch: Partial<LessonItem>) => void;
}) {
  const scheduled = Boolean(plan || item.meetingId);
  const chosen = item.meetingId ? liveClasses.find((m) => m.id === item.meetingId) : undefined;
  const planned = chosen?.startsAt ?? item.startsAt;
  const length = (minutes: number) => (minutes < 60 ? `${minutes} minutes` : minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} hour${minutes === 60 ? "" : "s"}`);
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${item.id}-how`} className={labelClass}>Type of live class</label>
        <select id={`${item.id}-how`} className={`${inputClass} max-w-md`} value={scheduled ? "class" : "link"} onChange={(e) => {
          if (e.target.value === "class") { onChange({ url: undefined }); onPlan(newClassPlan()); }
          else { onChange({ meetingId: null, startsAt: null }); onPlan(undefined); }
        }}>
          <option value="link">Paste a link (Zoom, Google Meet, YouTube)</option>
          <option value="class">Schedule a live class in this app</option>
        </select>
      </div>

      {!scheduled ? (
        <Field id={`${item.id}-live-url`} label="Link to the live class" wide hint="Forge can't record a class held on another service.">
          <input id={`${item.id}-live-url`} type="url" pattern="https://.*" required placeholder="https://" value={item.url ?? ""} onChange={(e) => onChange({ url: e.target.value.trim() })} className={inputClass} />
        </Field>
      ) : (
        <>
          {item.meetingId ? (
            <div className="space-y-1">
              <p className="text-sm"><b>{chosen?.title ?? item.title}</b>{planned ? ` · ${dayTimeText(planned, zone)}` : ""}</p>
              <p className={hintClass}>Change the time or invite more students on the Live Classes page.</p>
              <Button type="button" size="sm" variant="secondary" onClick={() => { onChange({ meetingId: null, startsAt: null }); onPlan(newClassPlan()); }}>Use another class</Button>
            </div>
          ) : plan ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {liveClasses.length ? (
                <div className="sm:col-span-2">
                  <label htmlFor={`${item.id}-meeting`} className={labelClass}>Class</label>
                  <select id={`${item.id}-meeting`} className={`${inputClass} max-w-md`} value="" onChange={(e) => {
                    const meeting = liveClasses.find((m) => m.id === e.target.value);
                    if (!meeting) return;
                    onPlan(undefined);
                    onChange({ meetingId: meeting.id, startsAt: meeting.startsAt, title: item.title || meeting.title });
                  }}>
                    <option value="">Schedule a new class</option>
                    {liveClasses.map((m) => <option key={m.id} value={m.id}>{m.title} · {dayTimeText(m.startsAt, zone)}</option>)}
                  </select>
                </div>
              ) : null}
              {canSchedule ? (
                <>
                  <Field id={`${item.id}-starts`} label="Starts">
                    <input id={`${item.id}-starts`} type="datetime-local" required value={toField(plan.startsAt || null, zone)}
                      onChange={(e) => onPlan({ ...plan, startsAt: e.target.value ? fromField(e.target.value, zone) : "" })} className={inputClass} />
                  </Field>
                  <Field id={`${item.id}-minutes`} label="Length">
                    <select id={`${item.id}-minutes`} value={plan.minutes} onChange={(e) => onPlan({ ...plan, minutes: Number(e.target.value) })} className={inputClass}>
                      {LENGTHS.map((m) => <option key={m} value={m}>{length(m)}</option>)}
                    </select>
                  </Field>
                  <div className="space-y-2 sm:col-span-2">
                    <MemberCombobox id={`${item.id}-invite`} label="Also invite students (optional)" placeholder="Name, code or phone" value=""
                      onChange={(id, option) => { if (id && !plan.invite.some((s) => s.id === id)) onPlan({ ...plan, invite: [...plan.invite, { id, name: option?.displayName ?? "Student" }] }); }} />
                    {plan.invite.length ? (
                      <ul className="flex flex-wrap gap-2">
                        {plan.invite.map((s) => (
                          <li key={s.id} className="inline-flex items-center gap-1 rounded-full border border-[var(--color-border)] py-1 pl-3 text-sm">
                            {s.name}
                            <button type="button" className="inline-flex size-8 items-center justify-center" aria-label={`Do not invite ${s.name}`} onClick={() => onPlan({ ...plan, invite: plan.invite.filter((x) => x.id !== s.id) })}><X className="size-4" aria-hidden="true" /></button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <p className={hintClass}>Students who have this course can join, also those who buy it later. You host it; change the host on the Live Classes page.</p>
                  </div>
                </>
              ) : <p className={`${hintClass} sm:col-span-2`}>Your role can&apos;t schedule live classes. Choose a planned one, or ask an admin.</p>}
            </div>
          ) : null}
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" className="size-5 shrink-0" checked={item.saveRecording !== false} onChange={(e) => onChange({ saveRecording: e.target.checked })} />
            <span><span className="block font-semibold">Save the recording for students</span><span className={hintClass}>Recorded on the host&apos;s computer, then uploaded to this course for students who have it. Uses about 650 MB of file storage an hour.</span></span>
          </label>
        </>
      )}
    </div>
  );
}

const emptyQuestion = (): Question => ({ q: "", options: ["", ""], answer: 0 });

function QuizFields({ item, onChange }: { item: LessonItem; onChange: (patch: Partial<LessonItem>) => void }) {
  const questions = item.questions?.length ? item.questions : [emptyQuestion()];
  const set = (index: number, patch: Partial<Question>) => onChange({ questions: questions.map((q, i) => (i === index ? { ...q, ...patch } : q)) });
  const number = (id: string, label: string, value: number | null | undefined, max: number, placeholder: string, key: "passPercent" | "minutes" | "attempts") => (
    <Field id={id} label={label}><input id={id} type="number" min={key === "passPercent" ? 0 : 1} max={max} placeholder={placeholder} value={value ?? ""}
      onChange={(e) => onChange({ [key]: e.target.value === "" ? (key === "passPercent" ? 60 : null) : Number(e.target.value) })} className={inputClass} /></Field>
  );
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {number(`${item.id}-pass`, "Pass mark (%)", item.passPercent ?? 60, 100, "60", "passPercent")}
        {item.type === "test" ? number(`${item.id}-minutes`, "Time limit (minutes)", item.minutes, 240, "No limit", "minutes") : null}
        {item.type === "test" ? number(`${item.id}-attempts`, "Attempts allowed", item.attempts, 20, "No limit", "attempts") : null}
      </div>
      <p className={hintClass}>{item.type === "quiz" ? "A quiz is for practice: students see the right answers afterwards and can try again." : "A test shows the score but not the right answers."}</p>
      {questions.map((question, index) => (
        <fieldset key={index} className="space-y-2 rounded-lg border border-[var(--color-border)] p-3">
          <legend className="px-1 text-xs font-semibold">Question {index + 1}</legend>
          <input aria-label={`Question ${index + 1}`} maxLength={400} value={question.q} onChange={(e) => set(index, { q: e.target.value })} placeholder="Type the question" className={inputClass} />
          {question.options.map((option, o) => (
            <div key={o} className="flex items-center gap-2">
              <input type="radio" aria-label={`Answer ${o + 1} is right`} name={`${item.id}-${index}`} className="size-5 shrink-0" checked={question.answer === o} onChange={() => set(index, { answer: o })} />
              <input aria-label={`Answer ${o + 1} of question ${index + 1}`} maxLength={200} value={option} onChange={(e) => set(index, { options: question.options.map((x, i) => (i === o ? e.target.value : x)) })} placeholder={`Answer ${o + 1}`} className={inputClass} />
              {question.options.length > 2 ? <Button type="button" size="sm" variant="ghost" aria-label={`Remove answer ${o + 1}`}
                onClick={() => set(index, { options: question.options.filter((_, i) => i !== o), answer: question.answer >= o && question.answer > 0 ? question.answer - 1 : question.answer })}><Trash2 className="size-4" aria-hidden="true" /></Button> : null}
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {question.options.length < 6 ? <Button type="button" size="sm" variant="ghost" onClick={() => set(index, { options: [...question.options, ""] })}><Plus className="size-4" aria-hidden="true" />Add answer</Button> : null}
            {questions.length > 1 ? <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ questions: questions.filter((_, i) => i !== index) })}>Remove question</Button> : null}
          </div>
          <p className={hintClass}>Tick the circle next to the right answer.</p>
        </fieldset>
      ))}
      {questions.length < MAX_QUESTIONS ? <Button type="button" size="sm" variant="secondary" onClick={() => onChange({ questions: [...questions, emptyQuestion()] })}><Plus className="size-4" aria-hidden="true" />Add question</Button> : null}
    </div>
  );
}

/** One thing in a subchapter besides its video. */
export function ItemFields({ item, api, ready, plan, liveClasses, zone, canSchedule, onBusy, onChange, onPlan }: {
  item: LessonItem; api: CoursesApi; ready: boolean; plan: ClassPlan | undefined; liveClasses: CourseChoices["liveClasses"]; zone: string; canSchedule: boolean;
  onBusy: (busy: boolean) => void; onChange: (patch: Partial<LessonItem>) => void; onPlan: (plan: ClassPlan | undefined) => void;
}) {
  return (
    <div className="space-y-3">
      <Field id={`${item.id}-title`} label="Name"><input id={`${item.id}-title`} required maxLength={120} value={item.title} onChange={(e) => onChange({ title: e.target.value })} className={inputClass} /></Field>
      {item.type === "text" ? (
        <Field id={`${item.id}-body`} label="Notes"><textarea id={`${item.id}-body`} required rows={5} maxLength={4000} value={item.body ?? ""} onChange={(e) => onChange({ body: e.target.value })} className={`${inputClass} py-2`} /></Field>
      ) : null}
      {item.type === "link" ? (
        <Field id={`${item.id}-url`} label="Link"><input id={`${item.id}-url`} type="url" pattern="https://.*" required placeholder="https://" value={item.url ?? ""} onChange={(e) => onChange({ url: e.target.value.trim() })} className={inputClass} /></Field>
      ) : null}
      {item.type === "pdf" || item.type === "zip" || item.type === "image" ? <FileField item={item} api={api} ready={ready} onBusy={onBusy} onChange={onChange} /> : null}
      {item.type === "quiz" || item.type === "test" ? <QuizFields item={item} onChange={onChange} /> : null}
      {item.type === "live" ? <LiveFields item={item} plan={plan} liveClasses={liveClasses} zone={zone} canSchedule={canSchedule} onPlan={onPlan} onChange={onChange} /> : null}
    </div>
  );
}
