"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { GraduationCap, Plus } from "lucide-react";
import { CourseBuilder } from "@/components/courses/builder";
import { Coupons } from "@/components/courses/coupons";
import { CourseHub } from "@/components/courses/course-hub";
import { money, plural } from "@/components/courses/shared";
import { PageHeader } from "@/components/layout/page-header";
import type { FieldContext } from "@/components/student-app/fields";
import { moved, MoveButtons } from "@/components/student-app/home-designer";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { StatusBadge } from "@/components/ui/status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { can } from "@/lib/access/permissions";
import { useSession } from "@/lib/auth/session-context";
import { useCoursesApi, type AdminCourse, type CourseChoices, type CourseList, type FullCourse } from "@/lib/courses/admin-api";
import { categoryText, VISIBILITY } from "@/lib/courses/terms";
import { staffPictureUrl } from "@/lib/student-app/config";

const NO_CHOICES: CourseChoices = { batches: [], instructors: [], liveClasses: [] };

function Badges({ course }: { course: AdminCourse }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      {course.featured ? <StatusBadge tone="scheduled" label="Featured" /> : null}
      {course.visibility !== "public" ? <StatusBadge tone="neutral" label={course.visibility === "private" ? "Private" : "Exclusive"} /> : null}
      {course.status === "published" ? <StatusBadge tone="active" label="Published" /> : <StatusBadge tone="neutral" label="Draft" />}
    </span>
  );
}

export default function CoursesPage() {
  const api = useCoursesApi();
  const { user, authenticated, branchTimeZone, branchCurrency } = useSession();
  const { state: demoState } = useDemoStore();
  const allowed = can(api.demo ? { role: demoState.activeRole } : user, "courses.manage");
  const zone = (api.demo ? demoState.branch.timeZone : branchTimeZone) || "Asia/Kolkata";
  const currency = (api.demo ? demoState.branch.currency : branchCurrency) || "INR";

  const [part, setPart] = useState<"courses" | "coupons">("courses");
  const [list, setList] = useState<CourseList | null>(null);
  const [choices, setChoices] = useState<CourseChoices>(NO_CHOICES);
  const [open, setOpen] = useState<FullCourse | null>(null);
  // One builder per visit, so a new course keeps its place when it is first saved.
  const [building, setBuilding] = useState<number | null>(null);
  const [couponCourse, setCouponCourse] = useState<string | null>(null);
  const [removal, setRemoval] = useState<AdminCourse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => setList(await api.list()), [api]);
  const show = useCallback(async (id: string) => setOpen(await api.get(id)), [api]);
  const refresh = useCallback(async (id: string) => { await Promise.all([reload(), show(id)]); }, [reload, show]);
  const onError = useCallback((message: string | null) => setError(message), []);
  // A long form's problem is said at the top of the page, so bring it into view.
  const problemLine = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) problemLine.current?.scrollIntoView({ block: "nearest" }); }, [error]);

  useEffect(() => {
    if (!allowed || (!api.demo && !authenticated)) return;
    let active = true;
    void Promise.all([api.list(), api.choices()]).then(
      ([courses, options]) => { if (active) { setList(courses); setChoices(options); } },
      (problem: unknown) => { if (active) setError(problem instanceof Error ? problem.message : "Could not load the courses."); },
    );
    return () => { active = false; };
  }, [allowed, api, authenticated]);

  const run = useCallback(async (task: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await task());
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }, []);
  const context: FieldContext = { zone, uploadsReady: list?.uploadsReady ?? false, upload: api.upload, onError, batches: [], styles: [] };

  if (!allowed) {
    return (
      <div className="space-y-6">
        <PageHeader title="Courses" />
        <Card><p className="text-sm text-[var(--color-text-secondary)]">Ask a Super admin for access to manage courses.</p></Card>
      </div>
    );
  }

  const messages = (
    <>
      {error ? <p ref={problemLine} role="alert" className="rounded-lg bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">{notice}</p> : null}
    </>
  );
  const confirm = (
    <ConfirmDialog open={Boolean(removal)} onOpenChange={(next) => { if (!next) setRemoval(null); }} title="Delete course" description={removal?.title ?? ""} confirmLabel="Delete"
      consequence="The course, its chapters, videos and files are deleted for good."
      onConfirm={() => run(async () => {
        const item = removal!;
        setRemoval(null);
        await api.remove(item.id);
        setOpen(null);
        await reload();
        return `“${item.title}” deleted.`;
      })} />
  );
  const leave = () => { setError(null); setNotice(null); };

  if (building !== null) {
    const back = () => { setBuilding(null); leave(); void reload(); };
    return (
      <div className="space-y-6">
        <PageHeader title={open?.title ?? "New course"} onBack={back} backHref="/courses" backLabel={open ? "Course" : "My Courses"} />
        {messages}
        <CourseBuilder key={building} api={api} course={open} categories={list?.categories ?? []} choices={choices} context={context} zone={zone} busy={busy} run={run}
          canSchedule={api.demo ? can({ role: demoState.activeRole }, "live.manage") : can(user, "live.manage")} reload={refresh} onCreated={refresh} onDone={() => setBuilding(null)} />
      </div>
    );
  }

  if (open && part === "courses") {
    return (
      <div className="space-y-6">
        <PageHeader title={open.title} subtitle={`${money(open.priceMinor, open.currency)}${open.plans.length > 1 ? " onwards" : ""} · ${plural(open.lessonCount, "lesson")} · ${plural(open.studentCount, "student")} · ${VISIBILITY.find((v) => v.key === open.visibility)!.label}`}
          onBack={() => { setOpen(null); leave(); }} backHref="/courses" backLabel="My Courses" actions={<Badges course={open} />} />
        {messages}
        <CourseHub api={api} course={open} choices={choices} zone={zone} busy={busy} run={run} onError={onError} reload={() => refresh(open.id)}
          onEdit={() => { leave(); setBuilding(Date.now()); void api.choices().then(setChoices).catch(() => undefined); }}
          onCoupons={() => { leave(); setCouponCourse(open.id); setPart("coupons"); setOpen(null); }} onDelete={() => setRemoval(open)} />
        {confirm}
      </div>
    );
  }

  const courses = list?.items ?? null;
  return (
    <div className="space-y-6">
      <PageHeader title="Courses" subtitle="Dance courses students buy and learn in the student app"
        actions={part === "courses" ? <Button type="button" onClick={() => { leave(); setOpen(null); setBuilding(Date.now()); }}><Plus className="size-4" aria-hidden="true" />New course</Button> : undefined} />
      {messages}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Part of the page">
        {(["courses", "coupons"] as const).map((key) => <Button key={key} type="button" size="sm" allowOffline variant={part === key ? "primary" : "secondary"} aria-pressed={part === key}
          onClick={() => { setPart(key); setCouponCourse(null); leave(); }}>{key === "courses" ? "My Courses" : "Manage Coupons"}</Button>)}
      </div>
      {part === "coupons" ? <Coupons key={couponCourse ?? "all"} api={api} courses={courses ?? []} batches={choices.batches} currency={currency} zone={zone} busy={busy} run={run} onError={onError} courseFilter={couponCourse} />
        : !courses ? (error ? null : <Card><p className="text-sm text-[var(--color-text-secondary)]">Loading the courses…</p></Card>) : !courses.length ? (
          <Card className="space-y-2">
            <CardTitle>No courses yet</CardTitle>
            <p className="text-sm text-[var(--color-text-secondary)]">Press New course. Four steps take you from the name to a published course.</p>
          </Card>
        ) : (
          <Card>
            <ul className="divide-y divide-[var(--color-border)]">
              {courses.map((course, index) => (
                <li key={course.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                  <span className="inline-flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
                    {staffPictureUrl(course.imageRef)
                      // eslint-disable-next-line @next/next/no-img-element -- a link pasted by staff, from any site
                      ? <img src={staffPictureUrl(course.imageRef)!} alt="" className="size-full object-cover" /> : <GraduationCap className="size-5" aria-hidden="true" />}
                  </span>
                  <button type="button" className="min-h-11 min-w-48 flex-1 text-left" onClick={() => void run(async () => { await show(course.id); return null; })}>
                    <span className="block text-sm font-semibold hover:underline">{course.title}</span>
                    <span className="block text-xs text-[var(--color-text-secondary)]">
                      {[course.categories.map(categoryText).join(", "), `${money(course.priceMinor, course.currency)}${course.plans.length > 1 ? " onwards" : ""}`, plural(course.lessonCount, "lesson"), plural(course.studentCount, "student"), course.soldMinor ? `${money(course.soldMinor, course.currency)} sold` : ""].filter(Boolean).join(" · ")}
                    </span>
                  </button>
                  <Badges course={course} />
                  <MoveButtons name={course.title} index={index} count={courses.length} onMove={(to) => {
                    if (busy) return;
                    const next = moved(courses, index, to);
                    setList({ ...list!, items: next });
                    void run(async () => { await api.order(next.map((c) => c.id)).catch(async (problem) => { await reload(); throw problem; }); return "Order saved."; });
                  }} />
                </li>
              ))}
            </ul>
          </Card>
        )}
      {confirm}
    </div>
  );
}
