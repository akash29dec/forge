"use client";

import React, { useState } from "react";
import type { FieldContext } from "@/components/student-app/fields";
import { Card, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { CourseChoices, CourseInput, CourseList, CoursesApi, FullCourse } from "@/lib/courses/admin-api";
import { BasicStep } from "./step-basic";
import { ContentStep } from "./step-content";
import { PriceStep } from "./step-price";
import { ReviewStep } from "./step-review";
import type { Run } from "./shared";

const STEPS = ["Basic information", "Edit price", "Add content", "Review"];

/** The four steps of making or changing a course. Each step saves before the next, so nothing is lost. */
export function CourseBuilder({ api, course, categories, choices, context, zone, busy, canSchedule, run, reload, onCreated, onDone }: {
  api: CoursesApi; course: FullCourse | null; categories: CourseList["categories"]; choices: CourseChoices; context: FieldContext; zone: string; busy: boolean; canSchedule: boolean; run: Run;
  reload: (id: string) => Promise<unknown>; onCreated: (id: string) => Promise<unknown>; onDone: () => void;
}) {
  const [step, setStep] = useState(0);
  const [editing, setEditing] = useState(false);
  // Something typed on step 1 or 2 is lost on leaving it, so ask first. -1 leaves the builder.
  const [changed, setChanged] = useState(false);
  const [leaving, setLeaving] = useState<number | null>(null);
  const move = (next: number) => {
    setChanged(false);
    setLeaving(null);
    if (next < 0) onDone(); else setStep(next);
  };
  const go = (next: number) => { if (next === step) return; if (changed && step < 2) setLeaving(next); else move(next); };
  const save = (input: Partial<CourseInput>, next: number) => void run(async () => {
    const { id } = await api.save(input, course ?? undefined);
    if (course) await reload(course.id); else await onCreated(id);
    move(next);
    return "Saved.";
  });
  return (
    <Card className="space-y-5">
      <nav aria-label="Steps">
        <ol className="grid grid-cols-4 gap-2">
          {STEPS.map((label, index) => (
            <li key={label}>
              <button type="button" disabled={(!course && index > 0) || editing || busy} aria-current={step === index ? "step" : undefined} onClick={() => go(index)}
                className={`w-full border-t-4 pt-2 text-left disabled:opacity-60 ${index <= step ? "border-[var(--color-accent)]" : "border-[var(--color-border)]"}`}>
                <span className="block text-xs text-[var(--color-text-secondary)]">Step {index + 1}</span>
                <span className={`block text-xs sm:text-sm ${step === index ? "font-bold" : "font-medium"}`}>{label}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <CardTitle>{STEPS[step]}</CardTitle>
      <div onChange={() => setChanged(true)}>
        {step === 0 || !course ? <BasicStep course={course} categories={categories} choices={choices} context={context} busy={busy} onBack={() => go(-1)} onSave={(input) => save(input, 1)} />
          : step === 1 ? <PriceStep course={course} busy={busy} onBack={() => go(0)} onError={context.onError} onSave={(input) => save(input, 2)} />
            : step === 2 ? <ContentStep api={api} course={course} choices={choices} uploadsReady={context.uploadsReady} zone={zone} busy={busy} canSchedule={canSchedule} run={run} onError={context.onError} reload={() => reload(course.id)} onBack={() => go(1)} onNext={() => go(3)} onEditing={setEditing} />
              : <ReviewStep api={api} course={course} choices={choices} zone={zone} busy={busy} onBack={() => go(2)} onDone={onDone} onPublish={() => void run(async () => {
                await api.save({ status: "published" }, course);
                await reload(course.id);
                onDone();
                return "Published. Students see it the next time their app updates, and on the website.";
              })} />}
      </div>
      <ConfirmDialog open={leaving !== null} onOpenChange={(open) => { if (!open) setLeaving(null); }} title="Leave without saving?" description="What you changed on this step is not saved yet."
        confirmLabel="Leave" consequence="Press Keep unchanged, then Save and continue, to keep it." onConfirm={() => { move(leaving!); }} />
    </Card>
  );
}
