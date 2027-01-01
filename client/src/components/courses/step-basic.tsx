"use client";

import React, { useState } from "react";
import { ArrowLeft, Plus, Trash2, X } from "lucide-react";
import { MemberCombobox } from "@/components/members/member-combobox";
import { BackgroundField, Field, type FieldContext, hintClass, inputClass, labelClass, PictureField } from "@/components/student-app/fields";
import { Button } from "@/components/ui/button";
import { PickOrType } from "@/components/ui/pick-or-type";
import type { CourseChoices, CourseInput, CourseList, FullCourse } from "@/lib/courses/admin-api";
import { MAX_CATEGORIES, VISIBILITY, type Visibility } from "@/lib/courses/terms";
import { CheckList, Choice } from "./shared";

/** Step 1: what the course is and who can see it. */
export function BasicStep({ course, categories, choices, context, busy, onBack, onSave }: {
  course: FullCourse | null; categories: CourseList["categories"]; choices: CourseChoices; context: FieldContext; busy: boolean; onBack: () => void; onSave: (input: Partial<CourseInput>) => void;
}) {
  const [title, setTitle] = useState(course?.title ?? "");
  const [summary, setSummary] = useState(course?.summary ?? "");
  const [imageRef, setImageRef] = useState(course?.imageRef ?? null);
  const [background, setBackground] = useState(course?.background ?? "brand");
  const [pairs, setPairs] = useState(() => {
    const saved = course?.categories?.map((p) => ({ category: p.category, subcategory: p.subcategory ?? "" })) ?? [];
    return saved.length ? saved : [{ category: "", subcategory: "" }];
  });
  const [visibility, setVisibility] = useState<Visibility>(course?.visibility ?? "public");
  const [batches, setBatches] = useState(course?.audience.batches ?? []);
  const [members, setMembers] = useState(course?.audienceNames ?? []);
  const names = [...new Set(categories.map((c) => c.category))];
  const under = (category: string) => categories.filter((c) => c.category === category && c.subcategory).map((c) => c.subcategory);
  const set = (index: number, patch: Partial<(typeof pairs)[number]>) => setPairs(pairs.map((p, i) => (i === index ? { ...p, ...patch } : p)));

  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      if (visibility === "selected" && !batches.length && !members.length) return context.onError("Choose the students or batches who can see this course.");
      onSave({
        title: title.trim(), summary: summary.trim() || null, imageRef, background,
        categories: pairs.filter((p) => p.category.trim()).map((p) => ({ category: p.category.trim(), subcategory: p.subcategory.trim() || null })),
        visibility, audience: { batches: visibility === "selected" ? batches : [], members: visibility === "selected" ? members.map((m) => m.id) : [] },
      });
    }}>
      <Field id="course-title" label="Name" wide><input id="course-title" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Bharatanatyam basics" className={inputClass} /></Field>
      <Field id="course-summary" label="Description" wide>
        <textarea id="course-summary" rows={4} maxLength={4000} value={summary} onChange={(e) => setSummary(e.target.value)} className={`${inputClass} py-2`} />
      </Field>
      <PictureField id="course-picture" value={imageRef} onChange={setImageRef} context={context} />
      <BackgroundField id="course-background" value={background} onChange={setBackground} />

      <fieldset className="space-y-2 sm:col-span-2">
        <legend className={labelClass}>Category and subcategory</legend>
        {pairs.map((pair, index) => (
          <div key={index} className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <label htmlFor={`category-${index}`} className="sr-only">Category {index + 1}</label>
              <PickOrType id={`category-${index}`} value={pair.category} onChange={(category) => set(index, { category, subcategory: category === pair.category ? pair.subcategory : "" })}
                options={names} emptyLabel="Category" newLabel="+ Add category" newFieldLabel="New category" maxLength={60} placeholder="Classical" className={inputClass} />
            </div>
            <div className="min-w-0 flex-1">
              <label htmlFor={`subcategory-${index}`} className="sr-only">Subcategory {index + 1}</label>
              <PickOrType key={pair.category} id={`subcategory-${index}`} value={pair.subcategory} onChange={(subcategory) => set(index, { subcategory })}
                options={under(pair.category)} emptyLabel="Subcategory" newLabel="+ Add subcategory" newFieldLabel="New subcategory" maxLength={60} placeholder="Kathak" className={inputClass} />
            </div>
            <Button type="button" variant="ghost" aria-label={`Remove category ${index + 1}`} onClick={() => setPairs(pairs.length > 1 ? pairs.filter((_, i) => i !== index) : [{ category: "", subcategory: "" }])}><Trash2 className="size-4" aria-hidden="true" /></Button>
          </div>
        ))}
        {pairs.length < MAX_CATEGORIES ? <Button type="button" size="sm" variant="secondary" onClick={() => setPairs([...pairs, { category: "", subcategory: "" }])}><Plus className="size-4" aria-hidden="true" />Add another</Button> : null}
      </fieldset>

      <fieldset className="space-y-2 sm:col-span-2">
        <legend className={labelClass}>Who can see this course</legend>
        {VISIBILITY.map((v) => <Choice key={v.key} name="visibility" label={v.label} hint={v.hint} checked={visibility === v.key} onChange={() => setVisibility(v.key)} />)}
        {visibility === "selected" ? (
          <div className="space-y-3 rounded-lg border border-[var(--color-border)] p-3">
            <CheckList legend="Batches" options={choices.batches} chosen={batches} onChange={setBatches} empty="No batches yet. Create them on the Batches page." />
            <MemberCombobox id="course-audience" label="Add a student" placeholder="Name, code or phone" value=""
              onChange={(id, option) => { if (id && !members.some((m) => m.id === id)) setMembers([...members, { id, name: option?.displayName ?? "Student" }]); }} />
            {members.length ? (
              <ul className="flex flex-wrap gap-2">
                {members.map((m) => (
                  <li key={m.id} className="inline-flex items-center gap-1 rounded-full border border-[var(--color-border)] py-1 pl-3 text-sm">
                    {m.name}
                    <button type="button" className="inline-flex size-8 items-center justify-center" aria-label={`Remove ${m.name}`} onClick={() => setMembers(members.filter((x) => x.id !== m.id))}><X className="size-4" aria-hidden="true" /></button>
                  </li>
                ))}
              </ul>
            ) : <p className={hintClass}>No single students chosen.</p>}
          </div>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <Button type="button" variant="ghost" disabled={busy} onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />Back</Button>
        <Button type="submit" loading={busy}>Save and continue</Button>
      </div>
    </form>
  );
}
