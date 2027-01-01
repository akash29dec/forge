import "server-only";
import { management } from "../domain/access";
import { gymDay } from "../domain/dates";
import { boolean as bool, choice, day, integer, json, object, optional, queryKeys, string, type Data } from "../api/input";
import { conflict, invalid, missing } from "../api/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { id } from "../platform/crypto";
import { mediaStore } from "../platform/r2";
import { audit } from "../services/audit";
import { branch } from "./branches";
import { deleteCoupon, listCoupons, readCoupon, writeCoupon } from "./course-coupons";
import { courseCertificates, issueCertificate, openFile, openQuiz, submitQuiz, watchedTime } from "./course-content";
import { parseItems } from "./course-items";
import { linkCourseClasses } from "./meetings";
import { refreshRooms } from "../platform/chat-rooms";
import { courseVideoHandlers, purgeVideos } from "./course-videos";
import { buyCourse, checkCourse, courseStudents, giveCourse, markShipped, quoteCourse, saveProgress, takeCourse, watchLesson } from "./course-sales";
import { createUpload } from "./student-app-media";
import { ownMedia, ref } from "./student-app-shared";
import { BACKGROUND_KEYS, isImageRef } from "../../lib/student-app/config";
import { MAX_COURSES, MAX_LESSONS, MIN_ONLINE_MINOR } from "../../lib/courses/shared";
import { MAX_CATEGORIES, MAX_PLANS, planPrice, plansOf, readOptions, VALIDITY_UNITS, VISIBILITY, type Audience, type CategoryPair, type LessonItem, type Plan, type PriceMode, type Visibility, type CourseOptions } from "../../lib/courses/terms";

/*
 * Courses. This file holds what staff write: courses and their chapters.
 * Videos and files are in course-videos.ts, coupons in course-coupons.ts, selling
 * and watching in course-sales.ts, and quizzes, files and certificates in course-content.ts.
 */

// ---------- Courses ----------

interface Course {
  id: string; title: string; summary: string | null; imageRef: string | null; background: string; priceMinor: number; currency: string;
  accessDays: number | null; status: "draft" | "published"; version: number;
  categories: CategoryPair[]; priceMode: PriceMode | null; plans: Plan[]; expiresOn: string | null; options: CourseOptions;
  featured: boolean; isNew: boolean; visibility: Visibility; audience: Audience; faculty: string[];
}
const courseFields = `c.id,c.title,c.summary,c.image_ref AS "imageRef",c.background,c.price_minor::float8 AS "priceMinor",c.currency,
  c.access_days AS "accessDays",c.status,c.version,c.categories,c.price_mode AS "priceMode",c.plans,to_char(c.expires_on,'YYYY-MM-DD') AS "expiresOn",c.options,
  c.featured,c.is_new AS "isNew",c.visibility,c.audience,c.faculty`;
const counts = `(SELECT count(*)::int FROM forge.course_lessons WHERE course_id=c.id) AS "lessonCount",
  (SELECT coalesce(sum(v.seconds),0)::int FROM forge.course_lessons l JOIN forge.course_videos v ON v.id=l.video_id WHERE l.course_id=c.id) AS seconds,
  (SELECT count(*)::int FROM forge.course_access WHERE course_id=c.id AND (ends_at IS NULL OR ends_at>now())) AS "studentCount",
  (SELECT coalesce(sum(amount_minor),0)::float8 FROM forge.course_orders WHERE course_id=c.id AND status='completed') AS "soldMinor"`;

const normalize = <T extends Course>(course: T): T => ({
  ...course, ...plansOf(course), options: readOptions(course.options), audience: { batches: course.audience?.batches ?? [], members: course.audience?.members ?? [] },
});

const categoryRows = (context: Context) => context.db.rows<{ category: string; subcategory: string }>(
  "SELECT category,subcategory FROM forge.course_categories WHERE branch_id=$1 ORDER BY category,subcategory LIMIT 500", [identify(context).branchId]);

async function listCourses(context: Context) {
  queryKeys(context, []);
  const items = await context.db.rows<Course>(`SELECT ${courseFields},${counts} FROM forge.courses c WHERE c.branch_id=$1 ORDER BY c.sort_order,c.created_at DESC LIMIT ${MAX_COURSES}`, [identify(context).branchId]);
  return { items: items.map(normalize), categories: await categoryRows(context), uploadsReady: mediaStore() !== null };
}

/** The choices the course screens offer: batches, instructors and live classes. */
async function courseChoices(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const batches = await context.db.rows("SELECT id,name FROM forge.batches WHERE branch_id=$1 AND status<>'archived' ORDER BY name LIMIT 200", [a.branchId]);
  const instructors = await context.db.rows("SELECT id,name FROM forge.trainers WHERE branch_id=$1 AND status='active' ORDER BY name LIMIT 200", [a.branchId]);
  const liveClasses = await context.db.rows(`SELECT id,title,starts_at AS "startsAt" FROM forge.meetings WHERE branch_id=$1 AND status IN ('scheduled','live') AND ends_at>now() ORDER BY starts_at,id LIMIT 60`, [a.branchId]);
  return { batches, instructors, liveClasses };
}

async function readCourse(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const course = await context.db.one<Course>(`SELECT ${courseFields},${counts} FROM forge.courses c WHERE c.id=$1 AND c.branch_id=$2`, [context.params.id, a.branchId]);
  if (!course) missing("Course not found.");
  const lessons = await context.db.rows(`SELECT ${lessonFields} FROM forge.course_lessons l LEFT JOIN forge.course_videos v ON v.id=l.video_id WHERE l.course_id=$1 ORDER BY l.sort_order,l.created_at`, [course.id]);
  // The people a course is only for, by name, so the screen can show them.
  const members = course.audience?.members?.length ? await context.db.rows(
    "SELECT id,trim(first_name||' '||last_name) AS name FROM forge.members WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY 2", [a.branchId, course.audience.members]) : [];
  etag(context, course.version);
  return { ...normalize(course), lessons, audienceNames: members };
}

async function ownCourse(context: Context, courseId: string | undefined) {
  const course = await context.db.one<Course>(`SELECT ${courseFields} FROM forge.courses c WHERE c.id=$1 AND c.branch_id=$2 FOR UPDATE`, [courseId, identify(context).branchId]);
  if (!course) missing("Course not found.");
  return normalize(course);
}

function categoriesInput(value: unknown): CategoryPair[] {
  if (!Array.isArray(value) || value.length > MAX_CATEGORIES) invalid(`A course has at most ${MAX_CATEGORIES} categories.`);
  const pairs = new Map<string, CategoryPair>();
  for (const raw of value) {
    const row = object(raw);
    const pair = { category: string(row.category, "Category", 60), subcategory: optional(row.subcategory, "Subcategory", 60) };
    pairs.set(JSON.stringify([pair.category, pair.subcategory]), pair);
  }
  return [...pairs.values()];
}

function plansInput(mode: PriceMode, value: unknown): Plan[] {
  if (!Array.isArray(value) || !value.length || value.length > (mode === "multiple" ? MAX_PLANS : 1)) {
    invalid(mode === "multiple" ? `Add 1 to ${MAX_PLANS} pricing plans.` : "Set one price.");
  }
  const timed = mode === "single" || mode === "multiple";
  const seen = new Set<string>();
  return value.map((raw) => {
    const row = object(raw);
    const unit = timed ? choice(row.unit, "validity unit", VALIDITY_UNITS.map((u) => u.key)) : null;
    const max = VALIDITY_UNITS.find((u) => u.key === unit)?.max ?? 1;
    const count = timed ? integer(row.count, "Validity", 1, max) : null;
    const priceMinor = integer(row.priceMinor, "Price", 0, 100_000_000);
    const discountMinor = integer(row.discountMinor ?? 0, "Discount", 0, priceMinor);
    const left = priceMinor - discountMinor;
    if (left > 0 && left < MIN_ONLINE_MINOR) invalid("The price after the discount must be at least 1, or 0 for a free course.");
    if (timed && seen.has(`${count} ${unit}`)) invalid("Two plans have the same validity.");
    seen.add(`${count} ${unit}`);
    const planId = typeof row.id === "string" && /^pln_[A-Za-z0-9]{1,36}$/.test(row.id) ? row.id : id("pln");
    return { id: planId, count, unit, priceMinor, discountMinor };
  });
}

/** Older screens send one price and a number of days instead of a list of plans. */
function pricing(body: Data, existing: Course | undefined): { priceMode: PriceMode; plans: Plan[] } {
  if (body.plans !== undefined || body.priceMode !== undefined) {
    const mode = choice(body.priceMode ?? existing?.priceMode, "course duration type", ["single", "multiple", "lifetime", "expiry"]);
    return { priceMode: mode, plans: plansInput(mode, body.plans ?? existing?.plans) };
  }
  if (existing && body.priceMinor === undefined && body.accessDays === undefined) return { priceMode: existing.priceMode!, plans: existing.plans };
  const days = body.accessDays === undefined ? existing?.accessDays ?? null : body.accessDays === null ? null : integer(body.accessDays, "Days", 1, 3650);
  const priceMinor = body.priceMinor === undefined ? existing?.priceMinor ?? 0 : integer(body.priceMinor, "Price", 0, 100_000_000);
  const mode = days ? "single" : "lifetime";
  return { priceMode: mode, plans: plansInput(mode, [{ count: days, unit: days ? "day" : null, priceMinor }]) };
}

async function listOf(context: Context, value: unknown, table: "batches" | "members" | "trainers", max: number, what: string): Promise<string[]> {
  if (!Array.isArray(value) || value.length > max) invalid(`Choose at most ${max} ${what}.`);
  const ids = [...new Set(value.map((item) => string(item, what, 64)))];
  if (!ids.length) return ids;
  const found = await context.db.rows(`SELECT id FROM forge.${table} WHERE branch_id=$1 AND id=ANY($2::text[])`, [identify(context).branchId, ids]);
  if (found.length !== ids.length) invalid(`One of the chosen ${what} is not in this branch.`);
  return ids;
}

async function writeCourse(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body = await json(context, 65_536);
  const b = await branch(context);
  let chatClosed: string | null = null;
  const saved = await context.db.transaction(async () => {
    const existing = isUpdate ? await ownCourse(context, context.params.id) : undefined;
    if (existing) matchVersion(context, existing.version);
    else {
      const count = await context.db.one<{ n: number }>("SELECT count(*)::int AS n FROM forge.courses WHERE branch_id=$1", [a.branchId]);
      if ((count?.n ?? 0) >= MAX_COURSES) conflict(`Keep at most ${MAX_COURSES} courses. Delete old ones first.`);
    }
    const pick = <K extends keyof Course>(key: K, parse: (value: unknown) => Course[K], fallback: Course[K]): Course[K] =>
      body[key] === undefined ? existing?.[key] ?? fallback : parse(body[key]);
    const { priceMode, plans } = pricing(body, existing);
    const audience = body.audience === undefined ? existing?.audience ?? { batches: [], members: [] } : {
      batches: await listOf(context, object(body.audience).batches ?? [], "batches", 60, "batches"),
      members: await listOf(context, object(body.audience).members ?? [], "members", 500, "students"),
    };
    const next = {
      title: pick("title", (v) => string(v, "Title", 120), ""),
      summary: pick("summary", (v) => optional(v, "Description", 4000), null),
      imageRef: body.imageRef === undefined ? existing?.imageRef ?? null : ownMedia(context, ref(body.imageRef, "Picture", isImageRef, "Picture must be an https link or an uploaded picture.")),
      background: pick("background", (v) => choice(v, "background", BACKGROUND_KEYS), "brand"),
      status: pick("status", (v) => choice(v, "status", ["draft", "published"]), "draft"),
      categories: pick("categories", categoriesInput, []),
      priceMode, plans,
      expiresOn: priceMode !== "expiry" ? null : body.expiresOn === undefined ? existing?.expiresOn ?? null : day(body.expiresOn, "Expiry date"),
      options: body.options === undefined ? existing?.options ?? readOptions({}) : readOptions(object(body.options)),
      featured: pick("featured", (v) => bool(v, "featured"), false),
      isNew: pick("isNew", (v) => bool(v, "New tag"), false),
      visibility: pick("visibility", (v) => choice(v, "visibility", VISIBILITY.map((x) => x.key)), "public"),
      audience,
      faculty: body.faculty === undefined ? existing?.faculty ?? [] : await listOf(context, body.faculty, "trainers", 20, "instructors"),
    };
    if (!next.title) invalid("Title is required.");
    if (next.visibility === "selected" && !next.audience.batches.length && !next.audience.members.length) invalid("Choose the students or batches who can see this course.");
    const today = gymDay(b.timeZone);
    if (priceMode === "expiry") {
      if (!next.expiresOn) invalid("Choose the date the course expires.");
      const publishing = next.status === "published" && existing?.status !== "published";
      if ((publishing || next.expiresOn !== existing?.expiresOn) && next.expiresOn < today) invalid("Choose an expiry date that has not passed.");
      if (next.expiresOn > `${Number(today.slice(0, 4)) + 10}${today.slice(4)}`) invalid("Choose an expiry date within ten years.");
    }
    if (next.status === "published" && existing?.status !== "published") {
      const ready = existing && await context.db.one("SELECT 1 FROM forge.course_lessons WHERE course_id=$1 AND (video_id IS NOT NULL OR items<>'[]'::jsonb) LIMIT 1", [existing.id]);
      if (!ready) conflict("Add a video or other content to at least one subchapter before you publish.", "course-empty");
    }
    // The smallest price, and the days of a plan counted in days: older copies of the app show these.
    const priceMinor = Math.min(...plans.map(planPrice));
    const first = plans[0]!;
    const accessDays = priceMode === "single" ? Math.min(3650, first.count! * ({ day: 1, month: 30, year: 365 } as const)[first.unit!]) : null;

    const courseId = existing?.id ?? id("crs");
    const values = [next.title, next.summary, next.imageRef, next.background, priceMinor, accessDays, next.status, JSON.stringify(next.categories), priceMode,
      JSON.stringify(plans), next.expiresOn, JSON.stringify(next.options), next.featured, next.isNew, next.visibility, JSON.stringify(next.audience), JSON.stringify(next.faculty)];
    if (existing) {
      await context.db.rows(`UPDATE forge.courses SET title=$3,summary=$4,image_ref=$5,background=$6,price_minor=$7,access_days=$8,status=$9,categories=$10::jsonb,price_mode=$11,
        plans=$12::jsonb,expires_on=$13::date,options=$14::jsonb,featured=$15,is_new=$16,visibility=$17,audience=$18::jsonb,faculty=$19::jsonb,version=version+1 WHERE id=$1 AND branch_id=$2`,
        [courseId, a.branchId, ...values]);
    } else {
      await context.db.rows(`INSERT INTO forge.courses (id,branch_id,title,summary,image_ref,background,price_minor,access_days,status,categories,price_mode,plans,expires_on,options,
        featured,is_new,visibility,audience,faculty,currency,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12::jsonb,$13::date,$14::jsonb,$15,$16,$17,$18::jsonb,$19::jsonb,$20,$21)`,
        [courseId, a.branchId, ...values, b.currency, a.userId]);
    }
    // Offered in the dropdowns from now on.
    for (const pair of next.categories) {
      await context.db.rows(`INSERT INTO forge.course_categories (branch_id,category,subcategory) VALUES ($1,$2,''),($1,$2,$3) ON CONFLICT DO NOTHING`, [a.branchId, pair.category, pair.subcategory ?? ""]);
    }
    await audit(context, `course.${existing ? "updated" : "created"}`, "course", courseId, { title: next.title, status: next.status, priceMinor, visibility: next.visibility });
    const version = (existing?.version ?? 0) + 1;
    etag(context, version);
    if (existing && existing.options?.chat !== false && !next.options.chat) chatClosed = courseId;
    const result = { id: courseId, ...next, priceMinor, accessDays, currency: existing?.currency ?? b.currency, version };
    return existing ? result : created(context, `/courses/${courseId}`, result);
  });
  // Whoever has the group open is put out of it at once.
  if (chatClosed) await refreshRooms(a.branchId, [chatClosed]);
  return saved;
}

const fileIds = (items: LessonItem[]) => items.map((item) => item.fileId).filter((value): value is string => Boolean(value));

async function deleteCourse(context: Context) {
  const a = identify(context);
  const videos = await context.db.transaction(async () => {
    const course = await ownCourse(context, context.params.id);
    const used = await context.db.one(`SELECT 1 FROM forge.course_access WHERE course_id=$1
      UNION ALL SELECT 1 FROM forge.course_orders WHERE course_id=$1 AND (status IN ('creating','created') OR (status='completed' AND amount_minor>0)) LIMIT 1`, [course.id]);
    if (used) conflict("Students have bought or been given this course. Unpublish it instead: nobody new sees it, and they keep it.", "course-in-use");
    const lessons = await context.db.rows<{ videoId: string | null; items: LessonItem[] }>('SELECT video_id AS "videoId",items FROM forge.course_lessons WHERE course_id=$1', [course.id]);
    await context.db.rows("DELETE FROM forge.courses WHERE id=$1", [course.id]);
    const removed = await release(context, lessons.flatMap((l) => [l.videoId, ...fileIds(l.items)]));
    await audit(context, "course.deleted", "course", course.id, { title: course.title });
    return removed;
  });
  await purgeVideos(context, videos.map((video) => ({ id: video, branchId: a.branchId })));
  return { deleted: true };
}

/** Marks videos and files no subchapter holds any more. They leave storage once the change is saved. */
async function release(context: Context, videoIds: (string | null)[]): Promise<string[]> {
  const ids = videoIds.filter((v): v is string => v !== null);
  if (ids.length) await context.db.rows("UPDATE forge.course_videos SET status='removed' WHERE id=ANY($1::text[]) AND branch_id=$2", [ids, identify(context).branchId]);
  return ids;
}

// ---------- Subchapters ----------

interface Lesson { id: string; courseId: string; section: string | null; title: string; notes: string | null; preview: boolean; videoId: string | null; items: LessonItem[]; version: number }
const lessonFields = `l.id,l.course_id AS "courseId",l.section,l.title,l.notes,l.preview,l.video_id AS "videoId",l.items,l.version,v.seconds,v.bytes::float8 AS bytes,v.hd`;

async function writeLesson(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body = await json(context, 131_072);
  const { lesson, replaced } = await context.db.transaction(async () => {
    const existing = isUpdate ? await context.db.one<Lesson>(`
      SELECT id,course_id AS "courseId",section,title,notes,preview,video_id AS "videoId",items,version FROM forge.course_lessons WHERE id=$1 AND branch_id=$2 FOR UPDATE
    `, [context.params.id, a.branchId]) : undefined;
    if (isUpdate && !existing) missing("Lesson not found.");
    if (existing) matchVersion(context, existing.version);
    const courseId = existing?.courseId ?? (await ownCourse(context, context.params.id)).id;
    const pick = <K extends keyof Lesson>(key: K, parse: (value: unknown) => Lesson[K], fallback: Lesson[K]): Lesson[K] =>
      body[key] === undefined ? existing?.[key] ?? fallback : parse(body[key]);
    const next = {
      title: pick("title", (v) => string(v, "Lesson name", 120), ""),
      section: body.section === undefined ? existing?.section ?? null : optional(body.section, "Chapter", 80),
      notes: body.notes === undefined ? existing?.notes ?? null : optional(body.notes, "Notes", 2000),
      preview: pick("preview", (v) => bool(v, "preview"), false),
      videoId: body.videoId === undefined ? existing?.videoId ?? null : optional(body.videoId, "Video", 64),
      items: body.items === undefined ? existing?.items ?? [] : await parseItems(context, body.items, existing?.items ?? []),
    };
    if (!next.title) invalid("Give the lesson a name.");
    if (next.videoId && next.videoId !== existing?.videoId) {
      const video = await context.db.one("SELECT 1 FROM forge.course_videos v WHERE id=$1 AND branch_id=$2 AND status='ready' AND kind='video' AND NOT EXISTS (SELECT 1 FROM forge.course_lessons l WHERE l.video_id=v.id) FOR UPDATE", [next.videoId, a.branchId]);
      if (!video) conflict("The video is not ready. Upload it again.", "video-not-ready");
    }
    const lessonId = existing?.id ?? id("les");
    const items = JSON.stringify(next.items);
    if (existing) {
      await context.db.rows("UPDATE forge.course_lessons SET title=$2,section=$3,notes=$4,preview=$5,video_id=$6,items=$7::jsonb,version=version+1 WHERE id=$1",
        [lessonId, next.title, next.section, next.notes, next.preview, next.videoId, items]);
    } else {
      const count = await context.db.one<{ n: number }>("SELECT count(*)::int AS n FROM forge.course_lessons WHERE course_id=$1", [courseId]);
      if ((count?.n ?? 0) >= MAX_LESSONS) conflict(`A course holds at most ${MAX_LESSONS} lessons.`);
      // A new subchapter goes at the end of its chapter, not at the end of the course.
      const after = await context.db.one<{ at: number | null }>("SELECT max(sort_order) AS at FROM forge.course_lessons WHERE course_id=$1 AND section IS NOT DISTINCT FROM $2", [courseId, next.section]);
      const at = after?.at ?? (await context.db.one<{ at: number }>("SELECT coalesce(max(sort_order),-1)::int AS at FROM forge.course_lessons WHERE course_id=$1", [courseId]))!.at;
      await context.db.rows("UPDATE forge.course_lessons SET sort_order=sort_order+1 WHERE course_id=$1 AND sort_order>$2", [courseId, at]);
      await context.db.rows(`INSERT INTO forge.course_lessons (id,course_id,branch_id,title,section,notes,preview,video_id,items,sort_order)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`, [lessonId, courseId, a.branchId, next.title, next.section, next.notes, next.preview, next.videoId, items, at + 1]);
    }
    const kept = new Set(fileIds(next.items));
    const gone = fileIds(existing?.items ?? []).filter((fileId) => !kept.has(fileId));
    if (existing?.videoId && existing.videoId !== next.videoId) gone.push(existing.videoId);
    const removed = gone.length ? await release(context, gone) : [];
    if (body.items !== undefined) await linkCourseClasses(context, courseId);
    await audit(context, `course_lesson.${existing ? "updated" : "created"}`, "course_lesson", lessonId, { courseId, title: next.title });
    const version = (existing?.version ?? 0) + 1;
    etag(context, version);
    return { lesson: { id: lessonId, courseId, ...next, version }, replaced: removed };
  });
  await purgeVideos(context, replaced.map((video) => ({ id: video, branchId: a.branchId })));
  return isUpdate ? lesson : created(context, `/courses/${lesson.courseId}`, lesson);
}

async function deleteLesson(context: Context) {
  const a = identify(context);
  const videos = await context.db.transaction(async () => {
    const row = await context.db.one<{ title: string; videoId: string | null; courseId: string; items: LessonItem[] }>(
      'DELETE FROM forge.course_lessons WHERE id=$1 AND branch_id=$2 RETURNING title,video_id AS "videoId",course_id AS "courseId",items', [context.params.id, a.branchId]);
    if (!row) missing("Lesson not found.");
    await audit(context, "course_lesson.deleted", "course_lesson", context.params.id!, { title: row.title, courseId: row.courseId });
    if (row.items.some((item) => item.meetingId)) await linkCourseClasses(context, row.courseId);
    return release(context, [row.videoId, ...fileIds(row.items)]);
  });
  await purgeVideos(context, videos.map((video) => ({ id: video, branchId: a.branchId })));
  return { deleted: true };
}

async function renameChapter(context: Context) {
  const a = identify(context);
  const body = await json(context, 2_048);
  const from = optional(body.from, "Chapter", 80);
  const to = string(body.to, "Chapter name", 80);
  return context.db.transaction(async () => {
    const course = await ownCourse(context, context.params.id);
    const moved = await context.db.rows("UPDATE forge.course_lessons SET section=$3,version=version+1 WHERE course_id=$1 AND section IS NOT DISTINCT FROM $2 RETURNING id", [course.id, from, to]);
    if (!moved.length) missing("Chapter not found.");
    await audit(context, "course_chapter.renamed", "course", course.id, { from, to, branchId: a.branchId });
    return { name: to };
  });
}

/** Saves the order of a course's lessons, or of the courses themselves. */
const saveOrder = (of: "lessons" | "courses") => async (context: Context) => {
  const a = identify(context);
  const { ids } = await json(context, 16_384);
  const max = of === "lessons" ? MAX_LESSONS : MAX_COURSES;
  if (!Array.isArray(ids) || !ids.length || ids.length > max) invalid("Send the whole list in its new order.");
  const order = ids.map((value) => string(value, "id", 64));
  await context.db.transaction(async () => {
    const [table, scope, value] = of === "lessons" ? ["course_lessons", "course_id", (await ownCourse(context, context.params.id)).id] : ["courses", "branch_id", a.branchId];
    const moved = await context.db.rows(`UPDATE forge.${table} t SET sort_order=o.nr FROM unnest($2::text[]) WITH ORDINALITY o(id,nr) WHERE t.id=o.id AND t.${scope}=$1 RETURNING t.id`, [value, order]);
    if (moved.length !== new Set(order).size || moved.length !== order.length) conflict("The list changed meanwhile. Reload and try again.");
  });
  return { ids: order };
};

const students = ["member"] as const;
const { startVideo, uploadLinks, finishVideo, dropVideo, watchAsStaff } = courseVideoHandlers;
export const courseRoutes: Route[] = [
  { method: "GET", path: "/courses", access: management, handler: listCourses },
  { method: "POST", path: "/courses", access: management, handler: (context) => writeCourse(context, false) },
  { method: "GET", path: "/courses/options", access: management, handler: courseChoices },
  { method: "PUT", path: "/courses/order", access: management, handler: saveOrder("courses") },
  { method: "GET", path: "/courses/{id}", access: management, handler: readCourse },
  { method: "PATCH", path: "/courses/{id}", access: management, handler: (context) => writeCourse(context, true) },
  { method: "DELETE", path: "/courses/{id}", access: management, handler: deleteCourse },
  { method: "POST", path: "/courses/{id}/lessons", access: management, handler: (context) => writeLesson(context, false) },
  { method: "PUT", path: "/courses/{id}/order", access: management, handler: saveOrder("lessons") },
  { method: "PUT", path: "/courses/{id}/chapters", access: management, handler: renameChapter },
  { method: "PATCH", path: "/courses/lessons/{id}", access: management, handler: (context) => writeLesson(context, true) },
  { method: "DELETE", path: "/courses/lessons/{id}", access: management, handler: deleteLesson },
  // The same as /app/media, for staff who manage courses but not the rest of the app.
  { method: "POST", path: "/courses/media", access: management, handler: createUpload },
  { method: "POST", path: "/courses/videos", access: management, handler: startVideo },
  { method: "GET", path: "/courses/videos/{id}", access: management, handler: watchAsStaff },
  { method: "DELETE", path: "/courses/videos/{id}", access: management, handler: dropVideo },
  { method: "POST", path: "/courses/videos/{id}/links", access: management, handler: uploadLinks },
  { method: "POST", path: "/courses/videos/{id}/finish", access: management, handler: finishVideo },
  { method: "GET", path: "/courses/coupons", access: management, handler: listCoupons },
  { method: "POST", path: "/courses/coupons", access: management, handler: (context) => writeCoupon(context, false) },
  { method: "GET", path: "/courses/coupons/{id}", access: management, handler: readCoupon },
  { method: "PATCH", path: "/courses/coupons/{id}", access: management, handler: (context) => writeCoupon(context, true) },
  { method: "DELETE", path: "/courses/coupons/{id}", access: management, handler: deleteCoupon },
  { method: "GET", path: "/courses/{id}/students", access: management, handler: courseStudents },
  { method: "POST", path: "/courses/{id}/students", access: management, handler: giveCourse },
  { method: "POST", path: "/courses/{id}/students/{memberId}/remove", access: management, handler: takeCourse },
  { method: "POST", path: "/courses/{id}/students/{memberId}/shipped", access: management, handler: markShipped },
  { method: "GET", path: "/courses/{id}/certificates", access: management, handler: courseCertificates },
  { method: "GET", path: "/app/lessons/{id}/files/{itemId}", access: students, handler: openFile },
  { method: "GET", path: "/app/lessons/{id}/quiz/{itemId}", access: students, handler: openQuiz },
  { method: "POST", path: "/app/lessons/{id}/quiz/{itemId}", access: students, handler: submitQuiz },
  { method: "POST", path: "/app/lessons/{id}/watched", access: students, handler: watchedTime },
  { method: "POST", path: "/app/courses/{id}/certificate", access: students, handler: issueCertificate },
  { method: "GET", path: "/app/lessons/{id}/video", access: students, handler: watchLesson },
  { method: "PUT", path: "/app/lessons/done", access: students, handler: saveProgress },
  { method: "POST", path: "/app/courses/{id}/price", access: students, handler: quoteCourse },
  { method: "POST", path: "/app/courses/{id}/buy", access: students, handler: buyCourse },
  { method: "POST", path: "/app/courses/{id}/check", access: students, handler: checkCourse },
];
