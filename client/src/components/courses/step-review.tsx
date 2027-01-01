"use client";

import React, { useState } from "react";
import { ArrowLeft, Lock, PlayCircle } from "lucide-react";
import { hintClass } from "@/components/student-app/fields";
import { Button } from "@/components/ui/button";
import type { CourseChoices, CoursesApi, FullCourse } from "@/lib/courses/admin-api";
import { lengthText } from "@/lib/courses/shared";
import { categoryText, charges, planPrice, planValidity, validityText, VISIBILITY } from "@/lib/courses/terms";
import { staffPictureUrl } from "@/lib/student-app/config";
import { ITEM_ICONS, LessonPreview } from "./preview";
import { chaptersOf } from "./step-content";
import { money, plural } from "./shared";

/** What a student will see on the course page, drawn from what is saved. */
export function CoursePreview({ api, course, choices, zone }: { api: CoursesApi; course: FullCourse; choices: CourseChoices; zone: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const chapters = chaptersOf(course.lessons);
  const seconds = course.lessons.reduce((sum, l) => sum + (l.seconds ?? 0), 0);
  const teachers = choices.instructors.filter((i) => course.faculty.includes(i.id)).map((i) => i.name);
  const picture = staffPictureUrl(course.imageRef);
  return (
    <div className="mx-auto w-full max-w-md overflow-hidden rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)]">
      <div className="flex min-h-36 items-end bg-[var(--color-accent-soft)] bg-cover bg-center p-4" style={picture ? { backgroundImage: `url("${encodeURI(picture)}")` } : undefined}>
        <div className="space-y-1">
          <p className="flex gap-2 text-xs font-bold">
            {course.isNew ? <span className="rounded bg-[var(--color-accent)] px-2 py-0.5 text-[var(--color-accent-ink)]">NEW</span> : null}
            {course.featured ? <span className="rounded bg-[var(--color-bg-surface)] px-2 py-0.5">Featured</span> : null}
            {course.options.live ? <span className="rounded bg-[var(--color-bg-surface)] px-2 py-0.5">Live classes</span> : null}
          </p>
          <h3 className="inline-block rounded bg-[var(--color-bg-surface)] px-2 py-1 text-lg font-bold">{course.title}</h3>
        </div>
      </div>
      <div className="space-y-4 p-4 text-sm">
        {course.categories.length ? <p className={hintClass}>{course.categories.map(categoryText).join(" · ")}</p> : null}
        <p className={hintClass}>{plural(chapters.length, "chapter")} · {plural(course.lessons.length, "subchapter")}{seconds ? ` · ${lengthText(seconds)}` : ""}{teachers.length ? ` · with ${teachers.join(", ")}` : ""}</p>
        {course.summary ? <p className="whitespace-pre-line">{course.summary}</p> : null}
        <ul className="space-y-1">
          {course.plans.map((plan) => {
            const price = planPrice(plan);
            const total = charges(price, null, course.options).totalMinor;
            return (
              <li key={plan.id} className="flex items-baseline justify-between gap-3 rounded-lg border border-[var(--color-border)] px-3 py-2">
                <span>{validityText(planValidity(plan, course.expiresOn))}</span>
                <span className="text-right"><b>{money(total, course.currency)}</b>{plan.discountMinor ? <s className="ml-2 text-xs text-[var(--color-text-secondary)]">{money(plan.priceMinor, course.currency)}</s> : null}
                  {total !== price ? <span className="block text-xs text-[var(--color-text-secondary)]">{money(price, course.currency)} plus tax and charges</span> : null}</span>
              </li>
            );
          })}
        </ul>
        {course.options.shipping.on ? <p className={hintClass}>Course material is posted to you, usually within {course.options.shipping.days} days.</p> : null}
        {chapters.map((chapter, c) => (
          <div key={chapter.name ?? ""} className="space-y-1">
            <h4 className="font-bold">Chapter {c + 1}{chapter.name ? `: ${chapter.name}` : ""}</h4>
            <ul className="space-y-2">
              {chapter.lessons.map((lesson, i) => (
                <li key={lesson.id} className="rounded-lg border border-[var(--color-border)] px-3 py-2">
                  <p className="flex items-center justify-between gap-2 font-semibold"><span>{c + 1}.{i + 1} {lesson.title}</span>{lesson.preview ? <span className="text-xs text-[var(--color-accent-text)]">Free preview</span> : <Lock className="size-3.5 text-[var(--color-text-secondary)]" aria-label="After buying" />}</p>
                  {lesson.notes ? <p className={hintClass}>{lesson.notes}</p> : null}
                  <ul className="mt-1 space-y-0.5 text-xs text-[var(--color-text-secondary)]">
                    {lesson.videoId ? <li className="flex items-center gap-2"><PlayCircle className="size-3.5" aria-hidden="true" />Video{lesson.seconds ? `, ${lengthText(lesson.seconds)}` : ""}</li> : null}
                    {lesson.items.map((item) => { const Icon = ITEM_ICONS[item.type]; return <li key={item.id} className="flex items-center gap-2"><Icon className="size-3.5" aria-hidden="true" />{item.title}{item.questions ? `, ${plural(item.questions.length, "question")}` : ""}</li>; })}
                    {!lesson.videoId && !lesson.items.length ? <li>Nothing yet, so students do not see it.</li> : null}
                  </ul>
                  {lesson.videoId || lesson.items.length ? (
                    <div className="mt-2 space-y-2">
                      <Button type="button" size="sm" variant="ghost" aria-expanded={open === lesson.id} aria-label={`${open === lesson.id ? "Close" : "Open"} ${lesson.title}`} onClick={() => setOpen(open === lesson.id ? null : lesson.id)}>{open === lesson.id ? "Close" : "Open"}</Button>
                      {open === lesson.id ? <LessonPreview api={api} lesson={lesson} zone={zone} /> : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Step 4: look it over, then publish. */
export function ReviewStep({ api, course, choices, zone, busy, onBack, onPublish, onDone }: {
  api: CoursesApi; course: FullCourse; choices: CourseChoices; zone: string; busy: boolean; onBack: () => void; onPublish: () => void; onDone: () => void;
}) {
  const published = course.status === "published";
  const ready = course.lessons.some((l) => l.videoId || l.items.length);
  const who = VISIBILITY.find((v) => v.key === course.visibility)!;
  return (
    <div className="space-y-4">
      <p className="text-center text-sm"><b>{who.label}.</b> {who.hint}</p>
      <CoursePreview api={api} course={course} choices={choices} zone={zone} />
      {ready ? null : <p role="status" className="text-center text-sm text-[var(--color-warning-text)]">Add a video or other content in step 3 before you publish.</p>}
      <div className="flex flex-wrap justify-center gap-3">
        <Button type="button" variant="ghost" disabled={busy} onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />Back</Button>
        {published ? <Button type="button" onClick={onDone}>Done</Button> : (
          <>
            <Button type="button" loading={busy} disabled={!ready} onClick={onPublish}>Publish course</Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={onDone}>Keep as draft</Button>
          </>
        )}
      </div>
    </div>
  );
}
