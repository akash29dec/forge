"use client";

import React, { useCallback, useEffect, useState } from "react";
import { MemberCombobox } from "@/components/members/member-combobox";
import { Field, inputClass, labelClass } from "@/components/student-app/fields";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { CoursesApi, CourseStudent, FullCourse } from "@/lib/courses/admin-api";
import { addressText, planPrice, planValidity, validityText } from "@/lib/courses/terms";
import { formatMoneyMinor } from "@/lib/format";

/** Who has the course, and giving it to someone who pays at the desk or gets it free. */
export function CourseStudents({ api, course, zone, busy, run, onError, onChange }: {
  api: CoursesApi; course: FullCourse; zone: string; busy: boolean; run: (task: () => Promise<string | null>) => Promise<void>; onError: (message: string) => void; onChange: () => Promise<unknown>;
}) {
  const [students, setStudents] = useState<CourseStudent[] | null>(null);
  const [chosen, setChosen] = useState({ id: "", name: "" });
  const [how, setHow] = useState<"free" | "invoice">(course.plans.some((p) => planPrice(p)) ? "invoice" : "free");
  const [coupon, setCoupon] = useState("");
  const [planId, setPlanId] = useState(course.plans[0]?.id ?? "");
  const [removing, setRemoving] = useState<CourseStudent | null>(null);
  const [now] = useState(() => Date.now());
  const load = useCallback(() => api.students(course.id).then(setStudents, (problem: unknown) => onError(problem instanceof Error ? problem.message : "Could not load the students.")), [api, course.id, onError]);
  useEffect(() => { void load(); }, [load]);
  const day = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: zone, day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
  const paid = (s: CourseStudent) => {
    if (!s.amountMinor) return "Free";
    const amount = formatMoneyMinor(s.amountMinor, s.currency ?? course.currency);
    return `${s.source === "desk" ? `Invoice of ${amount}` : `Paid ${amount}`}${s.couponCode ? ` with ${s.couponCode}` : ""}`;
  };
  return (
    <>
      <Card className="space-y-4">
        <CardTitle>Give this course to a student</CardTitle>
        <form className="grid items-end gap-4 sm:grid-cols-2" onSubmit={(e) => {
          e.preventDefault();
          if (!chosen.id) return onError("Choose a student first.");
          void run(async () => {
            const result = await api.give(course.id, { memberId: chosen.id, how, planId: planId || null, couponCode: how === "invoice" ? coupon.trim() || null : null, ...(api.demo ? { name: chosen.name } : {}) });
            const name = chosen.name;
            setChosen({ id: "", name: "" });
            setCoupon("");
            await Promise.all([load(), onChange()]);
            return `${name} can watch it now.${result.invoiceNumber ? ` Invoice ${result.invoiceNumber} for ${formatMoneyMinor(result.amountMinor, course.currency)} is due in 7 days.` : ""}`;
          });
        }}>
          <MemberCombobox id="course-student" label="Student" placeholder="Name, code or phone" value={chosen.id} onChange={(id, option) => setChosen({ id, name: option?.displayName ?? "The student" })} />
          {course.plans.length > 1 ? (
            <Field id="course-plan" label="Plan">
              <select id="course-plan" className={inputClass} value={planId} onChange={(e) => setPlanId(e.target.value)}>
                {course.plans.map((p) => <option key={p.id} value={p.id}>{validityText(planValidity(p, course.expiresOn))} · {formatMoneyMinor(planPrice(p), course.currency)}</option>)}
              </select>
            </Field>
          ) : null}
          {course.priceMinor || course.plans.some((p) => planPrice(p)) ? (
            <fieldset>
              <legend className={labelClass}>Payment</legend>
              <div className="flex flex-wrap gap-x-6 text-sm">
                <label className="flex min-h-11 items-center gap-2"><input type="radio" name="course-how" className="size-5" checked={how === "invoice"} onChange={() => setHow("invoice")} />Make an invoice</label>
                <label className="flex min-h-11 items-center gap-2"><input type="radio" name="course-how" className="size-5" checked={how === "free"} onChange={() => setHow("free")} />Free</label>
              </div>
            </fieldset>
          ) : null}
          {how === "invoice" ? <Field id="course-coupon" label="Coupon (optional)"><input id="course-coupon" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} className={`${inputClass} font-mono`} /></Field> : null}
          <div><Button type="submit" loading={busy} disabled={!chosen.id}>Give course</Button></div>
        </form>
      </Card>
      <Card className="space-y-3">
        <CardTitle>Students with this course</CardTitle>
        {!students ? <p className="text-sm text-[var(--color-text-secondary)]">Loading…</p> : !students.length ? <p className="text-sm text-[var(--color-text-secondary)]">Nobody yet.</p> : (
          <ul className="divide-y divide-[var(--color-border)] text-sm">
            {students.map((s) => (
              <li key={s.memberId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
                <span className="min-w-48 flex-1">
                  <span className="font-semibold">{s.name}</span> <span className="text-xs text-[var(--color-text-secondary)]">{s.memberCode}</span>
                  <span className="block text-xs text-[var(--color-text-secondary)]">
                    {paid(s)} · since {day(s.startsAt)}{s.endsAt ? ` · ${Date.parse(s.endsAt) <= now ? "ended" : "until"} ${day(s.endsAt)}` : ""}
                  </span>
                </span>
                <span className="text-xs">{s.lessonsDone} of {course.lessonCount} lessons finished</span>
                {s.address ? (
                  <span className="flex w-full flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-secondary)]">
                    <span>Send to: {addressText(s.address)}</span>
                    <label className="flex min-h-11 items-center gap-2 font-semibold"><input type="checkbox" className="size-5" checked={Boolean(s.shippedAt)} disabled={busy}
                      onChange={(e) => { const shipped = e.target.checked; void run(async () => { await api.shipped(course.id, s.memberId, shipped); await load(); return shipped ? `Marked as sent to ${s.name}.` : "Marked as not sent."; }); }} />
                      Material sent{s.shippedAt ? ` on ${day(s.shippedAt)}` : ""}</label>
                  </span>
                ) : null}
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(s)}>Take away</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <ConfirmDialog open={Boolean(removing)} onOpenChange={(open) => { if (!open) setRemoving(null); }} title="Take the course away" description={removing?.name ?? ""} confirmLabel="Take away"
        consequence="They can't watch it any more. Lessons saved on their phone are deleted the next time the app is online. Money is not returned: record a refund on the payment if you owe one."
        onConfirm={() => run(async () => {
          const name = removing!.name;
          await api.take(course.id, removing!.memberId);
          setRemoving(null);
          await Promise.all([load(), onChange()]);
          return `${name} no longer has this course.`;
        })} />
    </>
  );
}
