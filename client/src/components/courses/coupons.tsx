"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Eye, Pencil, Plus, Trash2 } from "lucide-react";
import { Field, hintClass, inputClass, labelClass } from "@/components/student-app/fields";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { StatusBadge, type ForgeStatusTone } from "@/components/ui/status-badge";
import type { AdminCoupon, AdminCourse, CouponDetail, CouponInput, CoursesApi } from "@/lib/courses/admin-api";
import { cleanCode, COUPON_CODE } from "@/lib/courses/shared";
import { formatMoneyMinor } from "@/lib/format";
import { fromField, toField } from "@/lib/student-app/time";
import { CheckList, Choice, dayText, dayTimeText, fromMinor, money, plural, type Run, toMinor, Toggle } from "./shared";

function couponState(c: AdminCoupon, now: number): { tone: ForgeStatusTone; label: string } {
  if (!c.active) return { tone: "neutral", label: "Off" };
  if (c.endsAt && Date.parse(c.endsAt) <= now) return { tone: "neutral", label: "Expired" };
  if (c.maxUses !== null && c.uses >= c.maxUses) return { tone: "neutral", label: "Used up" };
  return Date.parse(c.startsAt) > now ? { tone: "scheduled", label: "Starts later" } : { tone: "active", label: "Working" };
}

interface Names { courses: AdminCourse[]; batches: { id: string; name: string }[]; currency: string; zone: string }
const discountText = (c: AdminCoupon, currency: string) => (c.percentOff ? `${c.percentOff}% off` : `${formatMoneyMinor(c.amountOffMinor ?? 0, currency)} off`);
const forCourses = (c: AdminCoupon, courses: AdminCourse[]) => (c.scope === "all" ? "All courses" : c.courseIds.length === 1 ? courses.find((x) => x.id === c.courseIds[0])?.title ?? "One course" : plural(c.courseIds.length, "course"));
const forStudents = (c: AdminCoupon, batches: Names["batches"]) => (!c.batchIds.length ? "All students" : c.batchIds.map((id) => batches.find((b) => b.id === id)?.name ?? "A batch").join(", "));

export function Coupons({ api, courses, batches, currency, zone, busy, run, onError, courseFilter }: Names & {
  api: CoursesApi; busy: boolean; run: Run; onError: (message: string) => void; /** Set when opened from a course. */ courseFilter: string | null;
}) {
  const [coupons, setCoupons] = useState<AdminCoupon[] | null>(null);
  const [draft, setDraft] = useState<{ existing: AdminCoupon | null } | null>(null);
  const [detail, setDetail] = useState<CouponDetail | null>(null);
  const [filter, setFilter] = useState(courseFilter ? `course:${courseFilter}` : "");
  // Taken again with each load, so a coupon that was just saved to start now counts as working.
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(() => api.coupons().then((list) => { setCoupons(list); setNow(Date.now()); }, (problem: unknown) => onError(problem instanceof Error ? problem.message : "Could not load the coupons.")), [api, onError]);
  useEffect(() => { void load(); }, [load]);

  if (draft) {
    return (
      <CouponForm existing={draft.existing} others={(coupons ?? []).filter((c) => c.id !== draft.existing?.id)} courses={courses} batches={batches} currency={currency} zone={zone} busy={busy} onError={onError} onCancel={() => setDraft(null)}
        course={filter.startsWith("course:") ? filter.slice(7) : null}
        onSave={(input) => void run(async () => {
          await api.saveCoupon(input, draft.existing ?? undefined);
          setDraft(null);
          await load();
          return `Coupon ${input.code} saved.`;
        })} />
    );
  }
  if (detail) return <Detail coupon={detail} courses={courses} batches={batches} currency={currency} zone={zone} now={now} onBack={() => setDetail(null)} />;

  const [kind, value] = filter.split(":");
  const shown = coupons?.filter((c) => (!kind ? true : kind === "global" ? c.scope === "all" && !c.batchIds.length
    : kind === "batch" ? c.batchIds.includes(value!) : c.scope === "all" || c.courseIds.includes(value!)));
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>Coupons</CardTitle>
        <Button type="button" onClick={() => setDraft({ existing: null })}><Plus className="size-4" aria-hidden="true" />Add coupon</Button>
      </div>
      <div className="max-w-xs">
        <label htmlFor="coupon-filter" className={labelClass}>Show</label>
        <select id="coupon-filter" className={inputClass} value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All coupons</option>
          <option value="global">Global (every course, every student)</option>
          {batches.length ? <optgroup label="For a batch">{batches.map((b) => <option key={b.id} value={`batch:${b.id}`}>{b.name}</option>)}</optgroup> : null}
          {courses.length ? <optgroup label="Working on a course">{courses.map((c) => <option key={c.id} value={`course:${c.id}`}>{c.title}</option>)}</optgroup> : null}
        </select>
      </div>
      {!shown ? <p className={hintClass}>Loading…</p> : !shown.length ? <p className={hintClass}>No coupons here yet.</p> : (
        <ul className="divide-y divide-[var(--color-border)]">
          {shown.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
              <div className="min-w-48 flex-1">
                <p className="text-sm font-semibold"><span className="font-mono">{c.code}</span>{c.name ? ` · ${c.name}` : ""}</p>
                <p className={hintClass}>{[discountText(c, currency), forCourses(c, courses), forStudents(c, batches), c.visible ? "Public" : "Private", `used ${c.uses}${c.maxUses !== null ? ` of ${c.maxUses}` : ""}`, c.endsAt ? `until ${dayText(c.endsAt, zone)}` : "no end date"].join(" · ")}</p>
              </div>
              <StatusBadge {...couponState(c, now)} />
              <span className="flex flex-wrap gap-1">
                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void run(async () => { setDetail(await api.coupon(c.id)); return null; })}><Eye className="size-4" aria-hidden="true" />Details</Button>
                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void run(async () => { await api.saveCoupon({ active: !c.active }, c); await load(); return `Coupon ${c.code} is ${c.active ? "off" : "on"}.`; })}>{c.active ? "Turn off" : "Turn on"}</Button>
                <Button type="button" size="sm" variant="ghost" aria-label={`Edit ${c.code}`} disabled={busy} onClick={() => setDraft({ existing: c })}><Pencil className="size-4" aria-hidden="true" /></Button>
                {c.uses ? null : <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${c.code}`} disabled={busy} onClick={() => void run(async () => { await api.removeCoupon(c.id); await load(); return `Coupon ${c.code} deleted.`; })}><Trash2 className="size-4" aria-hidden="true" /></Button>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Detail({ coupon: c, courses, batches, currency, zone, now, onBack }: Names & { coupon: CouponDetail; now: number; onBack: () => void }) {
  const facts: [string, string][] = [
    ["Offer name", c.name ?? "None"], ["Discount", discountText(c, currency)], ["Coupon type", c.visible ? "Public" : "Private"],
    ["Courses", forCourses(c, courses)], ["Total assigned courses", String(c.assigned.length)], ["Students", forStudents(c, batches)],
    ["Created", `${dayTimeText(c.createdAt, zone)}${c.createdBy ? ` by ${c.createdBy}` : ""}`], ["Starts", dayTimeText(c.startsAt, zone)], ["Expiry", c.endsAt ? dayTimeText(c.endsAt, zone) : "Lifetime"],
    ["Times used", `${c.uses}${c.maxUses !== null ? ` of ${c.maxUses}` : " (unlimited)"}`], ["Usage per student", String(c.perStudent)],
    ...(c.scope === "all" && c.minPriceMinor ? [["Minimum order value", money(c.minPriceMinor, currency)] as [string, string]] : []),
  ];
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="ghost" allowOffline onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />All coupons</Button>
        <StatusBadge {...couponState(c, now)} />
      </div>
      <CardTitle><span className="font-mono">{c.code}</span></CardTitle>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">{facts.map(([term, value]) => <div key={term}><dt className={hintClass}>{term}</dt><dd className="font-semibold">{value}</dd></div>)}</dl>
      <div>
        <h4 className="mb-1 text-sm font-semibold">Assigned courses</h4>
        <p className={hintClass}>{c.assigned.map((a) => a.title).join(", ") || "No course has a high enough price yet."}</p>
      </div>
      <div>
        <h4 className="mb-1 text-sm font-semibold">Used by</h4>
        {!c.usage.length ? <p className={hintClass}>Nobody has used it yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-md text-left text-sm">
              <thead className="text-xs text-[var(--color-text-secondary)]"><tr><th className="py-2 pr-3">Student</th><th className="py-2 pr-3">Course</th><th className="py-2 pr-3">When</th><th className="py-2 pr-3">Price</th><th className="py-2">Paid</th></tr></thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {c.usage.map((u) => (
                  <tr key={u.orderId}>
                    <td className="py-2 pr-3 font-semibold">{u.name} <span className={hintClass}>{u.memberCode}</span></td><td className="py-2 pr-3">{u.course}</td><td className="py-2 pr-3">{dayTimeText(u.usedAt, zone)}</td>
                    <td className="py-2 pr-3">{money(u.listMinor, u.currency)}</td><td className="py-2">{money(u.paidMinor, u.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}

/** Two steps: the discount and when it works, then the offer and who may use it. */
function CouponForm({ existing, others, courses, batches, currency, zone, busy, course, onSave, onCancel, onError }: Names & {
  existing: AdminCoupon | null; others: AdminCoupon[]; busy: boolean; course: string | null; onSave: (input: CouponInput) => void; onCancel: () => void; onError: (message: string) => void;
}) {
  const [step, setStep] = useState(1);
  const [type, setType] = useState<"percent" | "amount">(existing?.amountOffMinor ? "amount" : "percent");
  const [off, setOff] = useState(existing ? (existing.percentOff ? String(existing.percentOff) : fromMinor(existing.amountOffMinor ?? 0)) : "");
  const [startsAt, setStartsAt] = useState(() => existing?.startsAt ?? new Date().toISOString());
  const [endsAt, setEndsAt] = useState(existing?.endsAt ?? null);
  const [lifetime, setLifetime] = useState(existing ? !existing.endsAt : false);
  const [scope, setScope] = useState<"all" | "specific">(existing?.scope ?? (course ? "specific" : "all"));
  const [courseIds, setCourseIds] = useState(existing?.courseIds ?? (course ? [course] : []));
  const [minPrice, setMinPrice] = useState(existing?.minPriceMinor ? fromMinor(existing.minPriceMinor) : "");
  const [name, setName] = useState(existing?.name ?? "");
  const [code, setCode] = useState(existing?.code ?? "");
  const [visible, setVisible] = useState(existing?.visible ?? true);
  const [batchIds, setBatchIds] = useState(existing?.batchIds ?? []);
  const [forBatches, setForBatches] = useState(Boolean(existing?.batchIds.length));
  const [maxUses, setMaxUses] = useState(existing?.maxUses ? String(existing.maxUses) : "");
  const [unlimited, setUnlimited] = useState(existing ? existing.maxUses === null : false);
  const [perStudent, setPerStudent] = useState(String(existing?.perStudent ?? 1));

  const first = (): string | null => {
    const amount = type === "percent" ? Number(off) : toMinor(off);
    if (type === "percent" ? !Number.isInteger(amount) || amount! < 1 || amount! > 100 : !amount) return type === "percent" ? "Enter a percentage from 1 to 100." : "Enter the amount to take off.";
    if (!lifetime && !endsAt) return "Choose the end date and time, or tick lifetime.";
    if (!lifetime && Date.parse(endsAt!) <= Date.parse(startsAt)) return "The coupon must end after it starts.";
    if (scope === "specific" && !courseIds.length) return "Choose at least one course.";
    if (scope === "all" && minPrice.trim() && toMinor(minPrice) === null) return "Enter the minimum order value as an amount.";
    return null;
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const problem = first();
    if (problem) return onError(problem);
    if (step === 1) { setStep(2); return; }
    if (!COUPON_CODE.test(cleanCode(code))) return onError("Use 3 to 24 letters, numbers, dashes or underscores for the code.");
    if (others.some((c) => c.name?.trim().toLowerCase() === name.trim().toLowerCase())) return onError("You already have a coupon with this offer name. Give this one a different name.");
    if (others.some((c) => c.code === cleanCode(code))) return onError("You already have a coupon with this code. Choose a different code.");
    if (!unlimited && !(Number(maxUses) >= 1)) return onError("Enter how many times the code can be used, or tick unlimited.");
    if (forBatches && !batchIds.length) return onError("Choose the batches, or give the coupon to all students.");
    onSave({
      code: cleanCode(code), name: name.trim(), visible, scope, courseIds: scope === "specific" ? courseIds : [], batchIds: forBatches ? batchIds : [],
      percentOff: type === "percent" ? Number(off) : null, amountOffMinor: type === "amount" ? toMinor(off) : null, startsAt, endsAt: lifetime ? null : endsAt,
      maxUses: unlimited ? null : Number(maxUses), perStudent: Number(perStudent) || 1, minPriceMinor: scope === "all" ? toMinor(minPrice) ?? 0 : 0, active: existing?.active ?? true,
    });
  };

  return (
    <Card className="space-y-4">
      <CardTitle>{existing ? "Edit coupon" : "Add coupon"}</CardTitle>
      <p className={hintClass}>Step {step} of 2: {step === 1 ? "the discount and when it works" : "the offer and who may use it"}</p>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
        {step === 1 ? (
          <>
            <Field id="coupon-type" label="Discount type">
              <select id="coupon-type" className={inputClass} value={type} onChange={(e) => { setType(e.target.value as "percent" | "amount"); setOff(""); }}>
                <option value="percent">Percentage</option><option value="amount">Flat</option>
              </select>
            </Field>
            <Field id="coupon-off" label={type === "percent" ? "Percent off" : `Amount off (${currency})`}><input id="coupon-off" required inputMode="decimal" value={off} onChange={(e) => setOff(e.target.value)} className={inputClass} /></Field>
            <Field id="coupon-start" label="Start date and time"><input id="coupon-start" type="datetime-local" required value={toField(startsAt, zone)} onChange={(e) => { if (e.target.value) setStartsAt(fromField(e.target.value, zone)); }} className={inputClass} /></Field>
            <Field id="coupon-end" label="End date and time"><input id="coupon-end" type="datetime-local" disabled={lifetime} value={lifetime ? "" : toField(endsAt, zone)} onChange={(e) => setEndsAt(e.target.value ? fromField(e.target.value, zone) : null)} className={inputClass} /></Field>
            <label className="flex min-h-11 items-center gap-3 text-sm sm:col-span-2"><input type="checkbox" className="size-5" checked={lifetime} onChange={(e) => setLifetime(e.target.checked)} />Check, if you want to set coupon validity to lifetime</label>
            <fieldset className="space-y-1 sm:col-span-2">
              <legend className={labelClass}>Course selection type</legend>
              <Choice name="coupon-scope" label="Assign to all courses" hint="Also the courses you add later." checked={scope === "all"} onChange={() => setScope("all")} />
              <Choice name="coupon-scope" label="Assign to specific courses" hint="Only the courses you tick." checked={scope === "specific"} onChange={() => setScope("specific")} />
            </fieldset>
            <div className="sm:col-span-2">
              {scope === "all" ? (
                <Field id="coupon-min" label={`Minimum order value (${currency})`} hint="Courses with selling price below this minimum order value will not be eligible for this coupon to be assigned.">
                  <input id="coupon-min" inputMode="decimal" value={minPrice} placeholder="0" onChange={(e) => setMinPrice(e.target.value)} className={`${inputClass} max-w-52`} />
                </Field>
              ) : <CheckList legend="Courses" options={courses.map((c) => ({ id: c.id, name: c.title }))} chosen={courseIds} onChange={setCourseIds} empty="Create a course first." />}
            </div>
          </>
        ) : (
          <>
            <Field id="coupon-name" label="Offer name *"><input id="coupon-name" required maxLength={80} placeholder="Enter Offer Name" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} /></Field>
            <Field id="coupon-code" label="Coupon code *"><input id="coupon-code" required maxLength={40} autoCapitalize="characters" placeholder="Enter Coupon Code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className={`${inputClass} font-mono`} /></Field>
            <Field id="coupon-visibility" label="Coupon type *">
              <select id="coupon-visibility" className={inputClass} value={visible ? "public" : "private"} onChange={(e) => setVisible(e.target.value === "public")}>
                <option value="public">Public</option><option value="private">Private</option>
              </select>
            </Field>
            <Field id="coupon-per" label="Usage per student *"><input id="coupon-per" type="number" required min={1} max={100} value={perStudent} onChange={(e) => setPerStudent(e.target.value)} className={inputClass} /></Field>
            <div>
              <Field id="coupon-max" label="Number of times code can be used *"><input id="coupon-max" type="number" min={1} disabled={unlimited} value={unlimited ? "" : maxUses} onChange={(e) => setMaxUses(e.target.value)} className={inputClass} /></Field>
              <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5" checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} />Check, if you want to set number of times to unlimited</label>
            </div>
            <div className="sm:col-span-2">
              <Toggle id="coupon-visible" label="Visibility" hint="Toggle OFF, in case you don't want to show this coupon to your students." checked={visible} onChange={setVisible} />
            </div>
            <fieldset className="space-y-1 sm:col-span-2">
              <legend className={labelClass}>Who can use it</legend>
              <Choice name="coupon-for" label="All students" hint="A global coupon." checked={!forBatches} onChange={() => setForBatches(false)} />
              <Choice name="coupon-for" label="Only some batches" hint="Only students of the batches you tick." checked={forBatches} onChange={() => setForBatches(true)} />
              {forBatches ? <CheckList legend="Batches" options={batches} chosen={batchIds} onChange={setBatchIds} empty="No batches yet. Create them on the Batches page." /> : null}
            </fieldset>
            <p className={`${hintClass} sm:col-span-2`}>{scope === "all" ? "Assigned to all courses" : `Assigned to ${plural(courseIds.length, "course")}`} · {lifetime ? "never expires" : endsAt ? `ends ${dayTimeText(endsAt, zone)}` : ""}</p>
          </>
        )}
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" loading={busy}>{step === 1 ? "Next" : "Save coupon"}</Button>
          {step === 2 ? <Button type="button" variant="secondary" disabled={busy} onClick={() => setStep(1)}>Back</Button> : null}
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
