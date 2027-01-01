import type {
  AdminCoupon, AdminCourse, AdminLesson, Certificate, CouponDetail, CouponInput, CourseChoices, CourseInput, CourseList, CourseStudent, FullCourse, GiveInput, LessonInput,
} from "@/lib/courses/admin-api";
import { cleanCode, type PieceLinks, type VideoTicket } from "@/lib/courses/shared";
import { charges, DEFAULT_OPTIONS, planPrice, type LessonItem, type Plan } from "@/lib/courses/terms";
import type { UploadApi } from "@/lib/courses/upload";
import type { Uploaded } from "@/lib/student-app/admin-api";

/** Browser-only courses for demo mode. */
const KEY = "forge.demo.courses.v2";
type DemoCourse = Omit<AdminCourse, "lessonCount" | "seconds" | "studentCount" | "soldMinor">;
interface DemoState {
  courses: DemoCourse[]; lessons: AdminLesson[]; coupons: AdminCoupon[]; students: (CourseStudent & { courseId: string })[];
  categories: CourseList["categories"];
}

const DEMO_BATCHES = [{ id: "bat_demo1", name: "Kathak juniors" }, { id: "bat_demo2", name: "Hip-hop evening" }];
const DEMO_INSTRUCTORS = [{ id: "trn_demo1", name: "Nandini Rao" }, { id: "trn_demo2", name: "Vikram Sen" }];

function seed(): DemoState {
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();
  const course = (id: string, title: string, summary: string | null, background: string, plans: Plan[], patch: Partial<DemoCourse> = {}): DemoCourse => ({
    id, title, summary, imageRef: null, background, currency: "INR", status: "published", version: 1, categories: [], priceMode: plans[0]!.count ? "single" : "lifetime", plans,
    priceMinor: Math.min(...plans.map(planPrice)), accessDays: null, expiresOn: null, options: DEFAULT_OPTIONS, featured: false, isNew: false, visibility: "public",
    audience: { batches: [], members: [] }, faculty: [], ...patch,
  });
  const plan = (id: string, priceMinor: number, count: number | null = null, unit: Plan["unit"] = null, discountMinor = 0): Plan => ({ id, priceMinor, count, unit, discountMinor });
  const lesson = (id: string, courseId: string, section: string, title: string, minutes: number, preview = false, items: LessonItem[] = []): AdminLesson =>
    ({ id, courseId, section, title, notes: null, preview, videoId: `cv_${id}`, version: 1, seconds: minutes * 60, bytes: minutes * 38_000_000, hd: true, items });
  const student = (courseId: string, memberId: string, name: string, memberCode: string, patch: Partial<CourseStudent>) => ({
    courseId, memberId, name, memberCode, startsAt: day(-6), endsAt: null, source: "online" as const, amountMinor: 149900, currency: "INR", invoiceId: "demo", couponCode: null,
    lessonsDone: 0, address: null, shippedAt: null, lastDoneAt: null, attempts: 0, passed: 0, liveAttended: 0, ...patch,
  });
  return {
    categories: [{ category: "Classical", subcategory: "" }, { category: "Classical", subcategory: "Kathak" }, { category: "Western", subcategory: "" }, { category: "Western", subcategory: "Hip-hop" }],
    courses: [
      course("crs_demo1", "Kathak foundations", "Footwork, hand gestures and your first tukda, taught slowly from the very first step.", "night", [plan("pln_demo1", 179900, null, null, 30000)],
        { categories: [{ category: "Classical", subcategory: "Kathak" }], featured: true, faculty: ["trn_demo1"], options: { ...DEFAULT_OPTIONS, certificate: { ...DEFAULT_OPTIONS.certificate, on: true } } }),
      course("crs_demo2", "Hip-hop grooves at home", "Ten-minute grooves you can practise in a small room.", "ocean", [plan("pln_demo2", 79900, 3, "month"), plan("pln_demo3", 139900, 6, "month")],
        { categories: [{ category: "Western", subcategory: "Hip-hop" }], priceMode: "multiple", isNew: true, faculty: ["trn_demo2"] }),
      course("crs_demo3", "Recital choreography", null, "sunset", [plan("pln_demo4", 0)], { status: "draft", visibility: "selected", audience: { batches: ["bat_demo1"], members: [] } }),
    ],
    lessons: [
      lesson("les_d1", "crs_demo1", "Footwork", "Standing and counting", 9, true),
      lesson("les_d2", "crs_demo1", "Footwork", "Tatkar in four speeds", 14, false, [
        { id: "itm_demo1", type: "pdf", title: "Tatkar chart", fileId: "cv_demo_pdf", bytes: 240_000, mime: "application/pdf" },
        { id: "itm_demo2", type: "quiz", title: "Count the beats", passPercent: 60, questions: [{ q: "How many beats has Teentaal?", options: ["16", "12", "10"], answer: 0 }] },
      ]),
      lesson("les_d3", "crs_demo1", "Hands and eyes", "Hastaks you will use every day", 12),
      lesson("les_d4", "crs_demo1", "Hands and eyes", "Your first tukda", 18, false, [{ id: "itm_demo3", type: "link", title: "Music to practise with", url: "https://example.com/practice-track" }]),
      lesson("les_d5", "crs_demo2", "Grooves", "Bounce and rock", 10, true), lesson("les_d6", "crs_demo2", "Grooves", "Two-step variations", 11),
    ],
    coupons: [
      { id: "cpn_demo1", code: "WELCOME20", name: "Welcome offer", visible: true, scope: "all", courseIds: [], batchIds: [], percentOff: 20, amountOffMinor: null, startsAt: day(-20), endsAt: day(20),
        maxUses: 50, perStudent: 1, minPriceMinor: 50000, active: true, version: 1, uses: 1, createdAt: day(-20), createdBy: "Demo admin" },
      { id: "cpn_demo2", code: "KATHAK500", name: "Kathak batch offer", visible: false, scope: "specific", courseIds: ["crs_demo1"], batchIds: ["bat_demo1"], percentOff: null, amountOffMinor: 50000, startsAt: day(-40),
        endsAt: null, maxUses: null, perStudent: 1, minPriceMinor: 0, active: false, version: 1, uses: 0, createdAt: day(-40), createdBy: "Demo admin" },
    ],
    students: [
      student("crs_demo1", "m_02", "Ananya Kulkarni", "M-000002", { lessonsDone: 3, lastDoneAt: day(-1), attempts: 2, passed: 1 }),
      student("crs_demo1", "m_12", "Tanvi Rao", "M-000012", { amountMinor: 119920, couponCode: "WELCOME20", lessonsDone: 1, lastDoneAt: day(-3) }),
      student("crs_demo1", "m_09", "Arjun Bhat", "M-000009", { source: "free", amountMinor: 0, invoiceId: null }),
      student("crs_demo2", "m_10", "Sneha Patel", "M-000010", { source: "desk", amountMinor: 79900, endsAt: day(84), lessonsDone: 2, lastDoneAt: day(-2) }),
    ],
  };
}

function read(): DemoState {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as DemoState;
  } catch {
    // fall through to fresh sample data
  }
  return seed();
}
function change<T>(edit: (state: DemoState) => T): T {
  const state = read();
  const result = edit(state);
  try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore quota errors in demo mode */ }
  return result;
}
type Row = { id: string; version: number };
const newId = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
function upsert<T extends Row>(list: T[], input: object, prefix: string, extra: object, existing?: { id: string }): Row {
  const index = list.findIndex((item) => item.id === existing?.id);
  const current = list[index];
  if (current) return (list[index] = { ...current, ...input, version: current.version + 1 });
  const added = { ...extra, ...input, id: newId(prefix), version: 1 } as unknown as T;
  list.push(added);
  return added;
}
const withCounts = (state: DemoState, course: DemoCourse): AdminCourse => {
  const lessons = state.lessons.filter((l) => l.courseId === course.id);
  const students = state.students.filter((s) => s.courseId === course.id);
  return {
    ...course, lessonCount: lessons.length, seconds: lessons.reduce((sum, l) => sum + (l.seconds ?? 0), 0),
    studentCount: students.length, soldMinor: students.reduce((sum, s) => sum + (s.amountMinor ?? 0), 0),
  };
};
const sorted = <T extends { id: string }>(list: T[], ids: string[]) => list.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
const noVideo = async (): Promise<never> => { throw new Error("Demo mode has no file storage. Use the live app to upload and watch."); };
const demoVideo: UploadApi = { start: noVideo, links: noVideo, finish: noVideo, drop: async () => undefined };
const publishable = (state: DemoState, id?: string) => state.lessons.some((l) => l.courseId === id && (l.videoId || l.items.length));

export const demoCourses = {
  demo: true,
  async list(): Promise<CourseList> {
    const state = read();
    return { items: state.courses.map((course) => withCounts(state, course)), categories: state.categories, uploadsReady: false };
  },
  async choices(): Promise<CourseChoices> {
    return { batches: DEMO_BATCHES, instructors: DEMO_INSTRUCTORS, liveClasses: [{ id: "mtg_demo1", title: "Saturday practice", startsAt: new Date(Date.now() + 2 * 86_400_000).toISOString() }] };
  },
  async get(id: string): Promise<FullCourse> {
    const state = read();
    const course = state.courses.find((c) => c.id === id);
    if (!course) throw new Error("Course not found.");
    return { ...withCounts(state, course), lessons: state.lessons.filter((l) => l.courseId === id), audienceNames: course.audience.members.map((m) => ({ id: m, name: state.students.find((s) => s.memberId === m)?.name ?? "Student" })) };
  },
  async save(input: Partial<CourseInput>, existing?: Row): Promise<Row> {
    return change((state) => {
      if (input.status === "published" && !publishable(state, existing?.id)) throw new Error("Add a video or other content to at least one subchapter before you publish.");
      const now = state.courses.find((c) => c.id === existing?.id);
      const plans = input.plans?.map((p) => ({ ...p, id: "id" in p && p.id ? p.id : newId("pln") })) ?? now?.plans ?? [{ id: newId("pln"), count: null, unit: null, priceMinor: 0, discountMinor: 0 }];
      for (const pair of input.categories ?? []) {
        for (const row of [{ category: pair.category, subcategory: "" }, { category: pair.category, subcategory: pair.subcategory ?? "" }]) {
          if (!state.categories.some((c) => c.category === row.category && c.subcategory === row.subcategory)) state.categories.push(row);
        }
      }
      const blank = {
        summary: null, imageRef: null, background: "brand", currency: "INR", status: "draft", categories: [], priceMode: "lifetime", expiresOn: null, options: DEFAULT_OPTIONS,
        featured: false, isNew: false, visibility: "public", audience: { batches: [], members: [] }, faculty: [], accessDays: null,
      };
      return upsert(state.courses, { ...input, plans, priceMinor: Math.min(...plans.map(planPrice)) }, "crs", blank, existing);
    });
  },
  async remove(id: string): Promise<unknown> {
    return change((state) => {
      if (state.students.some((s) => s.courseId === id)) throw new Error("Students have bought or been given this course. Unpublish it instead: nobody new sees it, and they keep it.");
      state.courses = state.courses.filter((c) => c.id !== id);
      state.lessons = state.lessons.filter((l) => l.courseId !== id);
    });
  },
  async order(ids: string[]): Promise<unknown> { return change((state) => { sorted(state.courses, ids); }); },
  async saveLesson(courseId: string, input: Partial<LessonInput>, existing?: Row): Promise<Row> {
    return change((state) => upsert(state.lessons, input, "les", { courseId, videoId: null, seconds: null, bytes: null, hd: null, items: [] }, existing));
  },
  async removeLesson(id: string): Promise<unknown> { return change((state) => { state.lessons = state.lessons.filter((l) => l.id !== id); }); },
  async orderLessons(_courseId: string, ids: string[]): Promise<unknown> { return change((state) => { sorted(state.lessons, ids); }); },
  async renameChapter(courseId: string, from: string | null, to: string): Promise<unknown> {
    return change((state) => { for (const lesson of state.lessons) if (lesson.courseId === courseId && lesson.section === from) lesson.section = to; });
  },
  async coupons(): Promise<AdminCoupon[]> { return read().coupons; },
  async coupon(id: string): Promise<CouponDetail> {
    const state = read();
    const coupon = state.coupons.find((c) => c.id === id);
    if (!coupon) throw new Error("Coupon not found.");
    const usage = state.students.filter((s) => s.couponCode === coupon.code).map((s) => {
      const course = state.courses.find((c) => c.id === s.courseId)!;
      return { orderId: `${s.courseId}-${s.memberId}`, memberId: s.memberId, name: s.name, memberCode: s.memberCode, course: course.title, listMinor: course.priceMinor, baseMinor: s.amountMinor ?? 0, paidMinor: s.amountMinor ?? 0, currency: "INR", source: s.source ?? "online" as const, usedAt: s.startsAt };
    });
    const assigned = state.courses.filter((c) => (coupon.scope === "all" || coupon.courseIds.includes(c.id)) && c.priceMinor >= coupon.minPriceMinor).map((c) => ({ id: c.id, title: c.title }));
    return { ...coupon, usage, assigned };
  },
  async saveCoupon(input: Partial<CouponInput>, existing?: Row): Promise<Row> {
    return change((state) => {
      const code = input.code ? cleanCode(input.code) : undefined;
      if (code && state.coupons.some((c) => c.code === code && c.id !== existing?.id)) throw new Error("You already have a coupon with this code.");
      const name = input.name?.trim().toLowerCase();
      if (name && state.coupons.some((c) => c.name?.trim().toLowerCase() === name && c.id !== existing?.id)) throw new Error("You already have a coupon with this name.");
      return upsert(state.coupons, { ...input, ...(code ? { code } : {}) }, "cpn", { uses: 0, createdAt: new Date().toISOString(), createdBy: "Demo admin" }, existing);
    });
  },
  async removeCoupon(id: string): Promise<unknown> { return change((state) => { state.coupons = state.coupons.filter((c) => c.id !== id); }); },
  async students(courseId: string): Promise<CourseStudent[]> { return read().students.filter((s) => s.courseId === courseId); },
  async give(courseId: string, input: GiveInput & { name?: string }): Promise<{ amountMinor: number; invoiceNumber: string | null }> {
    return change((state) => {
      const course = state.courses.find((c) => c.id === courseId)!;
      if (state.students.some((s) => s.courseId === courseId && s.memberId === input.memberId)) throw new Error("This student already has the course.");
      const coupon = input.couponCode ? state.coupons.find((c) => c.code === cleanCode(input.couponCode!) && c.active) : null;
      if (coupon === undefined) throw new Error("This coupon code is not valid.");
      const plan = course.plans.find((p) => p.id === input.planId) ?? course.plans[0]!;
      const amountMinor = input.how === "free" ? 0 : charges(planPrice(plan), coupon, { ...course.options, handling: { academyPays: true, percent: 0 } }).totalMinor;
      state.students.unshift({
        courseId, memberId: input.memberId, name: input.name ?? "Student", memberCode: "", startsAt: new Date().toISOString(), endsAt: null, source: amountMinor ? "desk" : "free", amountMinor,
        currency: "INR", invoiceId: null, couponCode: coupon?.code ?? null, lessonsDone: 0, address: null, shippedAt: null, lastDoneAt: null, attempts: 0, passed: 0, liveAttended: 0,
      });
      if (coupon) coupon.uses += 1;
      return { amountMinor, invoiceNumber: amountMinor ? "INV-DEMO" : null };
    });
  },
  async take(courseId: string, memberId: string): Promise<unknown> {
    return change((state) => { state.students = state.students.filter((s) => !(s.courseId === courseId && s.memberId === memberId)); });
  },
  async shipped(courseId: string, memberId: string, shipped: boolean): Promise<unknown> {
    return change((state) => { for (const s of state.students) if (s.courseId === courseId && s.memberId === memberId) s.shippedAt = shipped ? new Date().toISOString() : null; });
  },
  async certificates(courseId: string): Promise<Certificate[]> {
    return courseId === "crs_demo1" ? [{ number: "crt_demo1", issuedAt: new Date(Date.now() - 86_400_000).toISOString(), memberId: "m_02", name: "Ananya Kulkarni", memberCode: "M-000002" }] : [];
  },
  watch: (): Promise<VideoTicket> => noVideo(),
  watchMore: (): Promise<PieceLinks> => noVideo(),
  video: demoVideo,
  async upload(): Promise<Uploaded> { throw new Error("Uploads need the live app. Paste a link in demo mode."); },
};
