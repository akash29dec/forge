"use client";

import React, { useState } from "react";
import type { FieldContext } from "@/components/student-app/fields";
import { Card, CardTitle } from "@/components/ui/card";
import type { CourseChoices, CourseInput, CourseList, CoursesApi, FullCourse } from "@/lib/courses/admin-api";
import { BasicStep } from "./step-basic";
import { ContentStep } from "./step-content";
import { PriceStep } from "./step-price";
import { ReviewStep } from "./step-review";
import type { Run } from "./shared";

const STEPS = ["Basic information", "Edit price", "Add content", "Review"];

/** The four steps of making or changing a course. Each step saves before the next, so nothing is lost. */
export function CourseBuilder({ api, course, categories, choices, context, zone, busy, run, reload, onCreated, onDone }: {
  api: CoursesApi; course: FullCourse | null; categories: CourseList["categories"]; choices: CourseChoices; context: FieldContext; zone: string; busy: boolean; run: Run;
  reload: (id: string) => Promise<unknown>; onCreated: (id: string) => Promise<unknown>; onDone: () => void;
}) {
  const [step, setStep] = useState(0);
  const [editing, setEditing] = useState(false);
  const save = (input: Partial<CourseInput>, next: number) => void run(async () => {
    const { id } = await api.save(input, course ?? undefined);
    if (course) await reload(course.id); else await onCreated(id);
    setStep(next);
    return "Saved.";
  });
  return (
    <Card className="space-y-5">
      <nav aria-label="Steps">
        <ol className="grid grid-cols-4 gap-2">
          {STEPS.map((label, index) => (
            <li key={label}>
              <button type="button" disabled={(!course && index > 0) || editing || busy} aria-current={step === index ? "step" : undefined} onClick={() => setStep(index)}
                className={`w-full border-t-4 pt-2 text-left disabled:opacity-60 ${index <= step ? "border-[var(--color-accent)]" : "border-[var(--color-border)]"}`}>
                <span className="block text-xs text-[var(--color-text-secondary)]">Step {index + 1}</span>
                <span className={`block text-xs sm:text-sm ${step === index ? "font-bold" : "font-medium"}`}>{label}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <CardTitle>{STEPS[step]}</CardTitle>
      {step === 0 || !course ? <BasicStep course={course} categories={categories} choices={choices} context={context} busy={busy} onSave={(input) => save(input, 1)} />
        : step === 1 ? <PriceStep course={course} busy={busy} onError={context.onError} onSave={(input) => save(input, 2)} />
          : step === 2 ? <ContentStep api={api} course={course} choices={choices} uploadsReady={context.uploadsReady} zone={zone} busy={busy} run={run} onError={context.onError} reload={() => reload(course.id)} onNext={() => setStep(3)} onEditing={setEditing} />
            : <ReviewStep course={course} choices={choices} busy={busy} onDone={onDone} onPublish={() => void run(async () => {
              await api.save({ status: "published" }, course);
              await reload(course.id);
              onDone();
              return "Published. Students see it the next time their app updates, and on the website.";
            })} />}
    </Card>
  );
}
