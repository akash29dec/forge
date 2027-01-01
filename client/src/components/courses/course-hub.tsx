"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Award, BarChart3, Eye, EyeOff, GraduationCap, Pencil, Share2, Star, Tag, Trash2, Users, UserRound } from "lucide-react";
import { Field, hintClass, inputClass } from "@/components/student-app/fields";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import type { Certificate, CourseChoices, CourseInput, CoursesApi, CourseStudent, FullCourse } from "@/lib/courses/admin-api";
import { readOptions } from "@/lib/courses/terms";
import { staffPictureUrl } from "@/lib/student-app/config";
import { CourseStudents } from "./course-students";
import { dayText, plural, type Run, Toggle, CheckList } from "./shared";

type Panel = "students" | "attendance" | "certificate" | "faculty";

function Attendance({ api, course, zone, onError }: { api: CoursesApi; course: FullCourse; zone: string; onError: (message: string) => void }) {
  const [students, setStudents] = useState<CourseStudent[] | null>(null);
  useEffect(() => { void api.students(course.id).then(setStudents, (problem: unknown) => onError(problem instanceof Error ? problem.message : "Could not load the students.")); }, [api, course.id, onError]);
  const lessons = course.lessons.filter((l) => l.videoId || l.items.length).length;
  const tests = course.lessons.reduce((sum, l) => sum + l.items.filter((i) => i.type === "quiz" || i.type === "test").length, 0);
  const live = course.lessons.reduce((sum, l) => sum + l.items.filter((i) => i.type === "live" && i.meetingId).length, 0);
  return (
    <Card className="space-y-3">
      <CardTitle>Attendance and progress</CardTitle>
      {!students ? <p className={hintClass}>Loading…</p> : !students.length ? <p className={hintClass}>No student has this course yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-md text-left text-sm">
            <thead className="text-xs text-[var(--color-text-secondary)]">
              <tr><th className="py-2 pr-3">Student</th><th className="py-2 pr-3">Finished</th><th className="py-2 pr-3">Last finished</th>{tests ? <th className="py-2 pr-3">Quizzes and tests passed</th> : null}{live ? <th className="py-2">Live classes attended</th> : null}</tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
              {students.map((s) => (
                <tr key={s.memberId}>
                  <td className="py-2 pr-3 font-semibold">{s.name}</td>
                  <td className="py-2 pr-3 tabular-nums">{s.lessonsDone} of {lessons}</td>
                  <td className="py-2 pr-3">{s.lastDoneAt ? dayText(s.lastDoneAt, zone) : "Not yet"}</td>
                  {tests ? <td className="py-2 pr-3 tabular-nums">{s.passed} of {tests}</td> : null}
                  {live ? <td className="py-2 tabular-nums">{s.liveAttended} of {live}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function CertificatePanel({ api, course, zone, busy, onSave, onError }: { api: CoursesApi; course: FullCourse; zone: string; busy: boolean; onSave: (input: Partial<CourseInput>) => void; onError: (message: string) => void }) {
  const [settings, setSettings] = useState(() => readOptions(course.options).certificate);
  const [issued, setIssued] = useState<Certificate[] | null>(null);
  useEffect(() => { void api.certificates(course.id).then(setIssued, (problem: unknown) => onError(problem instanceof Error ? problem.message : "Could not load the certificates.")); }, [api, course.id, onError]);
  return (
    <Card className="space-y-4">
      <CardTitle>Certificate</CardTitle>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSave({ options: { ...readOptions(course.options), certificate: settings } }); }}>
        <Toggle id="certificate-on" label="Give a certificate" hint="Students who finish enough of the course can get it from the course page in their app." checked={settings.on} onChange={(on) => setSettings({ ...settings, on })}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field id="certificate-title" label="Heading"><input id="certificate-title" maxLength={80} value={settings.title} onChange={(e) => setSettings({ ...settings, title: e.target.value })} className={inputClass} /></Field>
            <Field id="certificate-percent" label="Finish at least (%)"><input id="certificate-percent" type="number" min={1} max={100} value={settings.percent} onChange={(e) => setSettings({ ...settings, percent: Number(e.target.value) || 100 })} className={inputClass} /></Field>
            <Field id="certificate-signer" label="Signed by (optional)"><input id="certificate-signer" maxLength={80} value={settings.signer} onChange={(e) => setSettings({ ...settings, signer: e.target.value })} className={inputClass} /></Field>
          </div>
        </Toggle>
        <Button type="submit" loading={busy}>Save certificate</Button>
      </form>
      <div>
        <h4 className="mb-1 text-sm font-semibold">Given so far</h4>
        {!issued ? <p className={hintClass}>Loading…</p> : !issued.length ? <p className={hintClass}>None yet.</p> : (
          <ul className="divide-y divide-[var(--color-border)] text-sm">
            {issued.map((c) => <li key={c.number} className="flex flex-wrap justify-between gap-2 py-2"><span><b>{c.name}</b> <span className={hintClass}>{c.memberCode}</span></span><span className={hintClass}>{dayText(c.issuedAt, zone)} · {c.number}</span></li>)}
          </ul>
        )}
      </div>
    </Card>
  );
}

function FacultyPanel({ course, choices, busy, onSave }: { course: FullCourse; choices: CourseChoices; busy: boolean; onSave: (input: Partial<CourseInput>) => void }) {
  const [faculty, setFaculty] = useState(course.faculty);
  return (
    <Card className="space-y-3">
      <CardTitle>Faculty</CardTitle>
      <p className={hintClass}>The instructors shown to students on this course.</p>
      <CheckList legend="Instructors" options={choices.instructors} chosen={faculty} onChange={setFaculty} empty="No instructors yet. Add them on the Instructors page." />
      <Button type="button" loading={busy} onClick={() => onSave({ faculty: faculty.filter((id) => choices.instructors.some((i) => i.id === id)) })}>Save faculty</Button>
    </Card>
  );
}

/** A published or draft course and everything that can be done with it. */
export function CourseHub({ api, course, choices, zone, busy, run, onError, reload, onEdit, onCoupons, onDelete }: {
  api: CoursesApi; course: FullCourse; choices: CourseChoices; zone: string; busy: boolean; run: Run; onError: (message: string) => void;
  reload: () => Promise<unknown>; onEdit: () => void; onCoupons: () => void; onDelete: () => void;
}) {
  const [panel, setPanel] = useState<Panel>("students");
  const published = course.status === "published";
  const save = useCallback((input: Partial<CourseInput>, done: string) => void run(async () => { await api.save(input, course); await reload(); return done; }), [api, course, reload, run]);
  const share = () => void run(async () => {
    const link = `${window.location.origin}/app/#/courses/${course.id}`;
    if (navigator.share) {
      // Closing the share sheet is not a failure.
      await navigator.share({ title: course.title, url: link }).catch(() => undefined);
      return null;
    }
    await navigator.clipboard.writeText(link);
    return `Link copied: ${link}`;
  });
  const panels: { key: Panel; label: string; icon: typeof Users }[] = [
    { key: "students", label: "Students", icon: Users }, { key: "attendance", label: "View attendance", icon: BarChart3 },
    { key: "certificate", label: "Manage certificate", icon: Award }, { key: "faculty", label: "Manage faculty", icon: UserRound },
  ];
  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        {staffPictureUrl(course.imageRef) ? (
          // eslint-disable-next-line @next/next/no-img-element -- a link pasted by staff, or an uploaded picture
          <img src={staffPictureUrl(course.imageRef)!} alt="" className="max-h-44 max-w-full rounded-lg object-contain" />
        ) : null}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Course actions">
          <Button type="button" onClick={onEdit}><Pencil className="size-4" aria-hidden="true" />Edit</Button>
          <Button type="button" variant="secondary" loading={busy} onClick={() => save({ status: published ? "draft" : "published" }, published ? "Unpublished. Nobody new can buy it. Students who have it can still watch." : "Published. Students see it the next time their app updates.")}>
            {published ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}{published ? "Unpublish" : "Publish"}
          </Button>
          <Button type="button" variant="secondary" disabled={!published} title={published ? undefined : "Publish the course to share it"} onClick={share}><Share2 className="size-4" aria-hidden="true" />Share</Button>
          <Button type="button" variant="secondary" aria-pressed={course.featured} disabled={busy} onClick={() => save({ featured: !course.featured }, course.featured ? "No longer featured." : "Featured on the student home screen.")}>
            <Star className={`size-4${course.featured ? " fill-current" : ""}`} aria-hidden="true" />{course.featured ? "Featured" : "Mark as featured"}
          </Button>
          <Button type="button" variant="secondary" onClick={onCoupons}><Tag className="size-4" aria-hidden="true" />Manage coupons</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={onDelete}><Trash2 className="size-4" aria-hidden="true" />Delete</Button>
        </div>
      </Card>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Part of the course">
        {panels.map((p) => <Button key={p.key} type="button" size="sm" allowOffline variant={panel === p.key ? "primary" : "secondary"} aria-pressed={panel === p.key} onClick={() => setPanel(p.key)}><p.icon className="size-4" aria-hidden="true" />{p.label}</Button>)}
      </div>
      {panel === "students" ? <CourseStudents api={api} course={course} zone={zone} busy={busy} run={run} onError={onError} onChange={reload} />
        : panel === "attendance" ? <Attendance api={api} course={course} zone={zone} onError={onError} />
          : panel === "certificate" ? <CertificatePanel key={course.version} api={api} course={course} zone={zone} busy={busy} onError={onError} onSave={(input) => save(input, "Certificate saved.")} />
            : <FacultyPanel key={course.version} course={course} choices={choices} busy={busy} onSave={(input) => save(input, "Faculty saved.")} />}
      {!course.lessons.length ? <p className={hintClass}><GraduationCap className="mr-1 inline size-4" aria-hidden="true" />This course has no content yet. Use Edit to add {plural(1, "chapter")}.</p> : null}
    </div>
  );
}
