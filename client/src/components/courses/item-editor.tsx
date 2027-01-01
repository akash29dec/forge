"use client";

import React, { useEffect, useRef, useState } from "react";
import { Plus, Trash2, Upload } from "lucide-react";
import { Field, hintClass, inputClass, labelClass } from "@/components/student-app/fields";
import { Button } from "@/components/ui/button";
import type { CourseChoices, CoursesApi } from "@/lib/courses/admin-api";
import { FILE_LIMITS, MAX_QUESTIONS, type LessonItem, type Question } from "@/lib/courses/terms";
import { fileSize, savedText } from "@/lib/media/plan";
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
export function ItemFields({ item, api, ready, liveClasses, zone, onBusy, onChange }: {
  item: LessonItem; api: CoursesApi; ready: boolean; liveClasses: CourseChoices["liveClasses"]; zone: string; onBusy: (busy: boolean) => void; onChange: (patch: Partial<LessonItem>) => void;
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
      {item.type === "live" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`${item.id}-meeting`} className={labelClass}>Live class in this academy</label>
            <select id={`${item.id}-meeting`} className={inputClass} value={item.meetingId ?? ""} onChange={(e) => {
              const meeting = liveClasses.find((m) => m.id === e.target.value);
              onChange({ meetingId: meeting?.id ?? null, startsAt: meeting?.startsAt ?? null, ...(meeting ? { url: undefined, title: item.title || meeting.title } : {}) });
            }}>
              <option value="">Use a link instead</option>
              {liveClasses.map((m) => <option key={m.id} value={m.id}>{m.title} · {dayTimeText(m.startsAt, zone)}</option>)}
              {item.meetingId && !liveClasses.some((m) => m.id === item.meetingId) ? <option value={item.meetingId}>The class chosen before</option> : null}
            </select>
            <p className={hintClass}>Create the class on the Live Classes page first. Students with this course can join it.</p>
          </div>
          {item.meetingId ? null : (
            <Field id={`${item.id}-live-url`} label="Link to the live class"><input id={`${item.id}-live-url`} type="url" pattern="https://.*" placeholder="https://" value={item.url ?? ""} onChange={(e) => onChange({ url: e.target.value.trim() })} className={inputClass} /></Field>
          )}
        </div>
      ) : null}
    </div>
  );
}
