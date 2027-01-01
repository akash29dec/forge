import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, ChevronDown, CircleCheck, Download, GraduationCap, LoaderCircle, Lock, Maximize2, MessagesSquare, Minimize2, Play, Trash2, X } from "lucide-react";
import { play } from "@/lib/courses/player";
import { lengthText, MAX_LESSONS } from "@/lib/courses/shared";
import { canSaveVideos, charges, DEFAULT_OPTIONS, planPrice, plansOf, planValidity, validityText, categoryText, type Address } from "@/lib/courses/terms";
import { fileSize } from "@/lib/media/plan";
import type { AppContent, AppCourse, AppLesson, AppPersonal } from "@/lib/student-app/config";
import { CertificatePanel } from "./certificate";
import { Beats, Empty, EmptyScreen, Picture } from "./components";
import { ITEM_NAMES, LessonItems } from "./lesson-items";
import { api } from "./lib/api";
import { dayKey, money, plainDate } from "./lib/dates";
import { canSave, keepPosition, offlineProblem, onlineVideo, positionOf, removeLesson, savedFilm, saveLesson, useDownloads, type DownloadState } from "./lib/downloads";
import { isPreview } from "./lib/mode";
import { onResume, sellsCourses } from "./lib/native";
import { buyCourse, checkCourse, coursePrice, problemText, type CoursePrice } from "./lib/requests";
import { hrefFor } from "./lib/route";
import { finishLesson, lessonDone, type AppData } from "./lib/store";
import { guardScreen } from "./lib/vault";
import type { ScreenProps } from "./screens";

/** Featured courses first, then the student's own. A course with nothing in it is not worth showing. */
export function homeCourses(content: AppContent, me: AppPersonal): AppCourse[] {
  const owned = new Set(me.courses.owned.map((c) => c.courseId));
  const rank = (c: AppCourse) => (c.featured ? 2 : 0) + (owned.has(c.id) ? 1 : 0);
  return content.courses.filter((c) => c.lessons.length).sort((a, b) => rank(b) - rank(a));
}
const ownership = (me: AppPersonal, courseId: string, now = Date.now()) => me.courses.owned.find((c) => c.courseId === courseId && !(c.endsAt && Date.parse(c.endsAt) <= now));
const countText = (course: AppCourse) => {
  const seconds = course.lessons.reduce((sum, l) => sum + l.seconds, 0);
  return `${course.lessons.length} ${course.lessons.length === 1 ? "lesson" : "lessons"}${seconds ? `, ${lengthText(seconds)}` : ""}`;
};
const priceText = (course: AppCourse) => {
  if (!course.priceMinor) return "Free";
  return `${(course.plans?.length ?? 0) > 1 ? "From " : ""}${money(course.priceMinor, course.currency)}`;
};
const Badges = ({ course }: { course: AppCourse }) => (course.isNew || course.featured ? (
  <span className="badges">{course.isNew ? <span className="tag good">New</span> : null}{course.featured ? <span className="tag">Featured</span> : null}</span>
) : null);

export function CourseList({ courses, me, data }: { courses: AppCourse[]; me: AppPersonal; data: AppData }) {
  return (
    <div className="stack">
      {courses.map((course) => {
        const mine = Boolean(ownership(me, course.id));
        const done = course.lessons.filter((l) => lessonDone(l.id, data)).length;
        const count = course.lessons.length;
        return (
          <a key={course.id} className="card course" href={hrefFor("courses", course.id)}>
            <span className={`course-cover bg-${course.background}`}>{course.imageRef ? <Picture source={course.imageRef} /> : <GraduationCap size={28} strokeWidth={1.6} aria-hidden="true" />}</span>
            <span className="row-main">
              <Badges course={course} />
              <b>{course.title}</b>
              <small>{countText(course)}</small>
              {mine ? <span className="course-progress"><Beats value={done / count} label={`${done} of ${count} lessons done`} /></span>
                : sellsCourses(me) ? <span className="course-price">{priceText(course)}</span> : null}
            </span>
          </a>
        );
      })}
    </div>
  );
}

export function Courses({ content, me, data }: ScreenProps) {
  const all = homeCourses(content, me);
  if (!all.length) return <EmptyScreen icon={GraduationCap} title="No courses yet">Courses from the academy will be here.</EmptyScreen>;
  const mine = all.filter((c) => ownership(me, c.id));
  const others = all.filter((c) => !ownership(me, c.id));
  return (
    <>
      {mine.length ? <section className="section"><div className="section-head"><h2>My courses</h2></div><CourseList courses={mine} me={me} data={data} /></section> : null}
      {others.length ? <section className="section">{mine.length ? <div className="section-head"><h2>More courses</h2></div> : null}<CourseList courses={others} me={me} data={data} /></section> : null}
    </>
  );
}

/** A lesson another page asked to open, such as from Offline downloads. */
let wanted: string | null = null;
export const openLesson = (courseId: string, lessonId: string) => {
  wanted = lessonId;
  location.hash = hrefFor("courses", courseId);
};

export function CourseDetail({ content, me, data, now, id }: ScreenProps & { id: string }) {
  const [watching, setWatching] = useState<string | null>(() => wanted);
  useEffect(() => { wanted = null; }, []);
  const downloads = useDownloads();
  const course = content.courses.find((c) => c.id === id);
  const mine = ownership(me, id, now);
  const [buying, setBuying] = useState(false);
  // A payment made on another page is looked up when the student comes back, without pressing anything.
  const waiting = me.courses.waiting.includes(id) && !mine;
  useEffect(() => {
    if (!waiting || isPreview()) return;
    let again: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(again);
      void checkCourse(id).then((owned) => { if (!owned) again = setTimeout(() => void checkCourse(id).catch(() => undefined), 13_000); }).catch(() => undefined);
    };
    look();
    const stop = onResume(look);
    return () => { clearTimeout(again); stop(); };
  }, [id, waiting]);
  const [, setSeen] = useState(0);
  const welcome = Boolean(mine) && boughtCourse() === id;
  const greeted = () => { rememberBought(null); setSeen((n) => n + 1); };
  if (!course) return <Empty>This course is no longer listed.</Empty>;
  const sells = sellsCourses(me) && course.onSale;
  const prices = plansOf({ priceMode: course.priceMode ?? null, plans: course.plans ?? null, priceMinor: course.priceMinor, accessDays: course.accessDays }).plans.map(planPrice);
  const lesson = course.lessons.find((l) => l.id === watching);
  const next = lesson ? course.lessons[course.lessons.indexOf(lesson) + 1] : undefined;
  const open = (l: AppLesson) => Boolean(mine) || l.preview;
  const groups: { name: string | null; lessons: AppLesson[] }[] = [];
  for (const l of course.lessons) {
    if (!groups.length || groups.at(-1)!.name !== l.section) groups.push({ name: l.section, lessons: [] });
    groups.at(-1)!.lessons.push(l);
  }
  return (
    <>
      {lesson ? <LessonView key={lesson.id} course={course} lesson={lesson} data={data} me={me} now={now} owned={Boolean(mine)} onClose={() => setWatching(null)} onNext={next && open(next) ? () => setWatching(next.id) : undefined} /> : (
        <div className={`banner event-hero bg-${course.background}${course.imageRef ? " with-picture" : ""}`}>
          {course.imageRef ? <Picture source={course.imageRef} className="banner-picture" /> : null}
          <div className="banner-text"><h3>{course.title}</h3><p>{countText(course)}</p></div>
        </div>
      )}
      {lesson ? null : <About course={course} />}
      {mine ? <p className="venue owned"><Check size={18} aria-hidden="true" />{mine.endsAt ? `Yours until ${plainDate(dayKey(mine.endsAt, me.branch.timeZone))}` : "Yours to keep"}</p>
        : sells ? <Includes course={course} /> : course.onSale ? <p className="alert">Ask the front desk to add this course to your account.</p> : null}
      {mine && me.chats.some((chat) => chat.id === course.id) ? <a className="button quiet course-chat" href={hrefFor("chat", course.id)}><MessagesSquare size={18} aria-hidden="true" />Open the group chat</a> : null}
      {mine ? null : <div className="section-head"><h2>Course content</h2><small>{groups.length} {groups.length === 1 ? "chapter" : "chapters"}, {countText(course)}</small></div>}
      {groups.map((group, index) => {
        const list = (
          <ul className="card lessons">
            {group.lessons.map((l) => (
              <LessonRow key={l.id} course={course} lesson={l} me={me} number={course.lessons.indexOf(l) + 1} playing={l.id === watching} done={lessonDone(l.id, data)}
                open={open(l)} owned={Boolean(mine)} saved={downloads.get(l.id)} onOpen={() => setWatching(l.id)} />
            ))}
          </ul>
        );
        if (mine || !group.name) return <section key={index} className="section">{group.name ? <div className="section-head"><h2>{group.name}</h2></div> : null}{list}</section>;
        return (
          <details key={index} className="section chapter" open={index === 0 || group.lessons.some((l) => l.preview)}>
            <summary><b>{group.name}</b><small>{group.lessons.length} {group.lessons.length === 1 ? "lesson" : "lessons"}</small><ChevronDown size={18} aria-hidden="true" /></summary>
            {list}
          </details>
        );
      })}
      {!mine && sells ? (
        <div className="buy-bar">
          <span>{waiting ? <small role="status">Waiting for your payment</small> : <><b>{Math.min(...prices) ? `${prices.length > 1 ? "From " : ""}${money(Math.min(...prices), course.currency)}` : "Free"}</b>{course.offers?.length ? <small>Offers available</small> : null}</>}</span>
          <button type="button" className="button" onClick={() => setBuying(true)}>{waiting ? "Continue" : Math.min(...prices) ? "Buy now" : "Enrol now"}</button>
        </div>
      ) : null}
      {buying && !mine && sells ? (
        <Sheet title="Checkout" onClose={() => setBuying(false)}>
          <div className="checkout-course">
            <span className={`course-cover bg-${course.background}`}>{course.imageRef ? <Picture source={course.imageRef} /> : <GraduationCap size={28} strokeWidth={1.6} aria-hidden="true" />}</span>
            <span className="row-main"><b>{course.title}</b><small>{countText(course)}</small></span>
          </div>
          <BuyPanel course={course} me={me} now={now} />
        </Sheet>
      ) : null}
      {welcome ? (
        <Sheet title="You're in!" onClose={greeted}>
          <div className="stack welcome">
            <CircleCheck size={56} aria-hidden="true" />
            <p><b>{course.title}</b> is yours now.</p>
            <p className="chat-note">{mine?.paidMinor ? `Payment of ${money(mine.paidMinor, mine.currency ?? course.currency)} received.` : "Added to My courses."}</p>
            <button type="button" className="button" onClick={() => { greeted(); if (course.lessons[0]) setWatching(course.lessons[0].id); }}>Start learning</button>
          </div>
        </Sheet>
      ) : null}
      {mine ? <SaveAll course={course} me={me} saved={downloads} /> : null}
      {mine && course.options?.certificate.on ? <CertificatePanel course={course} data={data} /> : null}
    </>
  );
}

const BOUGHT = "forge.student.bought";
/** The course just paid for, so its welcome shows once, also after the app was reloaded. */
const boughtCourse = () => { try { return localStorage.getItem(BOUGHT); } catch { return null; } };
const rememberBought = (id: string | null) => { try { if (id) localStorage.setItem(BOUGHT, id); else localStorage.removeItem(BOUGHT); } catch { /* no welcome, nothing else is lost */ } };

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="player reader" aria-label={title} onClose={onClose}>
      <header><h2>{title}</h2><button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={24} aria-hidden="true" /></button></header>
      <div className="sheet-body stack">{children}</div>
    </dialog>
  );
}

/** What the money buys, counted from the lessons. */
function Includes({ course }: { course: AppCourse }) {
  const items = course.lessons.flatMap((l) => l.items ?? []);
  const count = (types: string[]) => items.filter((item) => types.includes(item.type)).length;
  const seconds = course.lessons.reduce((sum, l) => sum + l.seconds, 0);
  const many = (n: number, one: string, more: string) => (n ? `${n} ${n === 1 ? one : more}` : null);
  const lines = [
    seconds ? `${lengthText(seconds)} of video` : null, many(count(["pdf"]), "PDF", "PDFs"), many(count(["image"]), "picture", "pictures"), many(count(["zip"]), "file to download", "files to download"),
    many(count(["quiz", "test"]), "quiz or test", "quizzes and tests"), many(count(["live"]), "live class", "live classes"),
    course.options?.certificate.on ? "Certificate when you finish" : null, course.options?.chat ? "Group chat with the class" : null,
  ].filter(Boolean);
  if (!lines.length) return null;
  return (
    <section className="section"><div className="section-head"><h2>This course includes</h2></div>
      <ul className="card includes">{lines.map((line) => <li key={line}><Check size={16} aria-hidden="true" />{line}</li>)}</ul>
    </section>
  );
}

function About({ course }: { course: AppCourse }) {
  return (
    <>
      {course.categories?.length || course.isNew || course.featured ? (
        <div className="badges about-tags"><Badges course={course} />{course.categories?.map((pair) => <span key={categoryText(pair)} className="tag">{categoryText(pair)}</span>)}</div>
      ) : null}
      {course.faculty?.length ? <p className="venue">With {course.faculty.join(", ")}</p> : null}
      {course.summary ? <p className="prose">{course.summary}</p> : null}
    </>
  );
}

function LessonRow({ course, lesson, me, number, playing, done, open, owned, saved, onOpen }: {
  course: AppCourse; lesson: AppLesson; me: AppPersonal; number: number; playing: boolean; done: boolean; open: boolean; owned: boolean; saved: DownloadState | undefined; onOpen: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const percent = Math.round((saved?.done ?? 0) * 100);
  const holds = [...new Set((lesson.items ?? []).map((item) => ITEM_NAMES[item.type]))];
  const facts = [lesson.videoId ? lengthText(lesson.seconds) : null, ...holds,
    saved?.status === "saved" ? "Saved on this phone" : saved?.status === "saving" ? `Saving ${percent}%` : saved?.status === "waiting" ? "Waiting to save" : saved?.status === "paused" ? saved.problem ?? `Stopped at ${percent}%` : null,
  ].filter(Boolean).join(", ");
  return (
    <li className={`row${playing ? " playing" : ""}`}>
      <button type="button" className="lesson-open" disabled={!open} aria-current={playing || undefined} onClick={onOpen}>
        <span className={`lesson-mark${done ? " done" : ""}`} aria-hidden="true">{!open ? <Lock size={17} /> : done ? <Check size={19} /> : playing ? <Play size={17} /> : number}</span>
        <span className="row-main"><b>{lesson.title}{done ? <span className="sr"> (watched)</span> : null}</b><small>{facts}</small>
          {!owned && lesson.items?.length ? <small className="lesson-holds">{lesson.items.map((item) => <span key={item.id}>{ITEM_NAMES[item.type]}: {item.title}</span>)}</small> : null}</span>
        {!owned && lesson.preview ? <span className="tag good">Preview</span> : null}
      </button>
      {!owned || !lesson.videoId || !canSaveVideos(course.options ?? DEFAULT_OPTIONS) || !(canSave() || isPreview()) ? null : asking ? (
        <span className="lesson-ask">
          <button type="button" className="chip quiet" onClick={() => { setAsking(false); void removeLesson(lesson.id); }}>Remove</button>
          <button type="button" className="icon-button" aria-label="Keep it" onClick={() => setAsking(false)}><X size={20} aria-hidden="true" /></button>
        </span>
      ) : saved?.status === "saved" ? <button type="button" className="icon-button" aria-label={`Remove ${lesson.title} from this phone`} onClick={() => setAsking(true)}><Trash2 size={20} aria-hidden="true" /></button>
        : saved?.status === "saving" || saved?.status === "waiting" ? <button type="button" className="icon-button" aria-label={`Stop saving ${lesson.title}`} onClick={() => void removeLesson(lesson.id)}><LoaderCircle size={22} className="spin" aria-hidden="true" /></button>
          : <button type="button" className="icon-button" aria-label={`Save ${lesson.title} on this phone`} onClick={() => void saveLesson(course.id, me.student.id, lesson)}><Download size={21} aria-hidden="true" /></button>}
    </li>
  );
}

function SaveAll({ course, me, saved }: { course: AppCourse; me: AppPersonal; saved: ReadonlyMap<string, DownloadState> }) {
  const videos = course.lessons.filter((l) => l.videoId);
  if (!videos.length || !canSaveVideos(course.options ?? DEFAULT_OPTIONS)) return null;
  if (!canSave() && !isPreview()) {
    return <p className="alert">To watch without internet, {/iPhone|iPad/.test(navigator.userAgent) ? "add this app to your Home Screen: tap Share, then “Add to Home Screen”. Then open it from there." : "install this app on your phone and open it from there."}</p>;
  }
  const states = videos.map((l) => saved.get(l.id)?.status);
  const left = videos.filter((_, i) => states[i] !== "saved");
  const busy = states.some((s) => s === "saving" || s === "waiting");
  if (!left.length) return <p className="chat-note">All videos are saved. They play only in this app, also without internet.</p>;
  return (
    <div className="stack">
      {busy ? <p className="chat-note" role="status">Keep the app open until the videos are saved.</p> : (
        <button type="button" className="button quiet" onClick={() => { for (const l of left.slice(0, MAX_LESSONS)) void saveLesson(course.id, me.student.id, l); }}>
          <Download size={19} aria-hidden="true" />Save {left.length === videos.length ? "all videos" : `the other ${left.length}`} ({fileSize(left.reduce((sum, l) => sum + l.bytes, 0))})
        </button>
      )}
      <p className="chat-note">Saved videos play only in this app, also without internet. Use Wi-Fi to save mobile data.</p>
    </div>
  );
}

// ---------- Watching ----------

function LessonView({ course, lesson, data, me, now, owned, onClose, onNext }: { course: AppCourse; lesson: AppLesson; data: AppData; me: AppPersonal; now: number; owned: boolean; onClose: () => void; onNext?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const done = lessonDone(lesson.id, data);
  const options = course.options ?? DEFAULT_OPTIONS;
  const used = me.courses.views?.[lesson.id];
  const limit = options.restrict.on ? options.restrict : null;
  useEffect(() => { box.current?.scrollIntoView({ block: "start" }); }, []);
  const appOnly = !options.webVideos && !canSave() && !isPreview();
  return (
    <div ref={box} className="section">
      {!lesson.videoId ? null : appOnly ? <p className="alert">The video of this course plays only in the academy&apos;s app.</p>
        : <Film course={course} lesson={lesson} data={data} me={me} />}
      <div className="lesson-head">
        <div className="row-main">
          <h2>{lesson.title}</h2>
          <small>{course.title}</small>
          {lesson.videoId && limit ? <small>{[limit.maxViews ? `${Math.max(0, limit.maxViews - (used?.views ?? 0))} of ${limit.maxViews} views left` : null,
            limit.maxMinutes ? `${Math.max(0, limit.maxMinutes - Math.round((used?.seconds ?? 0) / 60))} min of watching left` : null].filter(Boolean).join(", ")}</small> : null}
        </div>
        {done && onNext ? <button type="button" className="chip" onClick={onNext}><Play size={16} aria-hidden="true" />Next</button> : null}
        <button type="button" className="icon-button" aria-label="Close lesson" onClick={onClose}><X size={22} aria-hidden="true" /></button>
      </div>
      {lesson.notes ? <p className="prose">{lesson.notes}</p> : null}
      <LessonItems course={course} lesson={lesson} me={me} owned={owned} syncedAt={data.syncedAt} zone={me.branch.timeZone} now={now} />
      {!lesson.videoId && owned && !done ? <button type="button" className="button quiet" onClick={() => void finishLesson(lesson.id)}><Check size={18} aria-hidden="true" />Mark as done</button> : null}
    </div>
  );
}

function Film({ course, lesson, data, me }: { course: AppCourse; lesson: AppLesson; data: AppData; me: AppPersonal }) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [big, setBig] = useState(false);
  const [wide, setWide] = useState(true);
  const [attempt, setAttempt] = useState(0);
  // A change from the academy while the lesson plays must not restart it.
  const [first] = useState({ me, syncedAt: data.syncedAt });
  const timed = Boolean(course.options?.restrict.on && course.options.restrict.maxMinutes);
  // Seconds actually played, for courses that limit watching time.
  const played = useRef({ at: 0, seconds: 0 });

  useEffect(() => {
    guardScreen(true);
    return () => guardScreen(false);
  }, []);
  useEffect(() => {
    let left = false;
    let stop: (() => void) | null = null;
    const screen = video.current;
    const watched = played.current;
    void (async () => {
      if (isPreview()) throw new Error("This is a preview. Lessons play in the real app.");
      const kept = await savedFilm(lesson, first.me.student.id);
      if (kept) {
        const no = offlineProblem(first.me, course.id, first.syncedAt);
        if (no) throw new Error(no);
      }
      const film = kept ?? await onlineVideo(lesson.id);
      if (left || !screen) return;
      const start = positionOf(lesson.id);
      if (start && start < film.info.seconds - 10) screen.addEventListener("loadedmetadata", () => { screen.currentTime = start; }, { once: true });
      stop = play(screen, film, (message) => { if (!left) setProblem(message); });
      // Phones may refuse to start by themselves; the play button is right there.
      void screen.play().catch(() => undefined);
    })().catch((error: unknown) => {
      if (left) return;
      const text = problemText(error);
      setProblem(text.startsWith("You're offline") && canSave() ? "You're offline, and this lesson is not saved on this phone." : text);
    });
    return () => {
      left = true;
      if (screen && screen.currentTime) keepPosition(lesson.id, screen.ended ? 0 : screen.currentTime);
      stop?.();
      const seconds = Math.round(watched.seconds);
      watched.seconds = 0;
      if (timed && seconds > 5) void api("POST", `/app/lessons/${encodeURIComponent(lesson.id)}/watched`, { seconds }).catch(() => undefined);
    };
  }, [attempt, course.id, first, lesson, timed]);

  const noted = useRef(0);
  const onTime = () => {
    const screen = video.current!;
    const step = screen.currentTime - played.current.at;
    played.current.at = screen.currentTime;
    // Anything bigger is a jump along the bar, not watching.
    if (step > 0 && step < 2) played.current.seconds += step;
    if (Math.abs(screen.currentTime - noted.current) < 5) return;
    noted.current = screen.currentTime;
    keepPosition(lesson.id, screen.currentTime);
    if (screen.currentTime > lesson.seconds * 0.95) void finishLesson(lesson.id);
  };
  return (
    <div className={`film${big ? " big" : ""}${wide ? " wide" : ""}`}>
      {problem ? (
        <div className="film-note" role="alert"><p>{problem}</p>{isPreview() ? null : <button type="button" className="chip" onClick={() => { setProblem(null); setReady(false); setAttempt(attempt + 1); }}>Try again</button>}</div>
      ) : <>
        <video ref={video} controls playsInline disablePictureInPicture controlsList="nodownload nofullscreen noremoteplayback" aria-label={lesson.title} onContextMenu={(e) => e.preventDefault()}
          onLoadedData={() => { setReady(true); setWide(video.current!.videoWidth > video.current!.videoHeight); }} onTimeUpdate={onTime} onEnded={() => { keepPosition(lesson.id, 0); void finishLesson(lesson.id); }} />
        {ready ? null : <div className="film-note" role="status"><LoaderCircle size={30} className="spin" aria-hidden="true" /><span className="sr">Opening the lesson</span></div>}
        <button type="button" className="film-size" aria-label={big ? "Smaller" : "Full screen"} onClick={() => setBig(!big)}>{big ? <Minimize2 size={20} aria-hidden="true" /> : <Maximize2 size={20} aria-hidden="true" />}</button>
      </>}
    </div>
  );
}

// ---------- Buying (website and iPhone app only) ----------

const NO_ADDRESS: Address = { name: "", phone: "", line1: "", line2: "", city: "", state: "", pincode: "" };
const ADDRESS_FIELDS: { key: keyof Address; label: string; auto: string; optional?: boolean; max: number }[] = [
  { key: "name", label: "Name", auto: "name", max: 120 },
  { key: "phone", label: "Phone number", auto: "tel", max: 20 },
  { key: "line1", label: "Address", auto: "address-line1", max: 200 },
  { key: "line2", label: "Area or landmark (optional)", auto: "address-line2", optional: true, max: 200 },
  { key: "city", label: "City", auto: "address-level2", max: 80 },
  { key: "state", label: "State", auto: "address-level1", max: 80 },
  { key: "pincode", label: "PIN code", auto: "postal-code", max: 12 },
];

function BuyPanel({ course, me, now }: { course: AppCourse; me: AppPersonal; now: number }) {
  const options = course.options ?? DEFAULT_OPTIONS;
  const { plans } = plansOf({ priceMode: course.priceMode ?? null, plans: course.plans ?? null, priceMinor: course.priceMinor, accessDays: course.accessDays });
  const [planId, setPlanId] = useState(plans[0]!.id);
  const plan = plans.find((p) => p.id === planId) ?? plans[0]!;
  const [code, setCode] = useState("");
  const [quote, setQuote] = useState<CoursePrice | null>(null);
  const [address, setAddress] = useState<Address>(() => ({ ...NO_ADDRESS, name: `${me.student.firstName} ${me.student.lastName}`.trim(), phone: me.student.phone ?? "" }));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const waiting = me.courses.waiting.includes(course.id);
  const price = quote && quote.planId === plan.id ? quote : null;
  const sum = price ?? charges(planPrice(plan), null, options);
  const total = sum.totalMinor;
  const canPay = total === 0 || Boolean(me.online?.pay);
  const offers = (course.offers ?? []).filter((offer) => offer.minPriceMinor <= planPrice(plan) && (!offer.endsAt || Date.parse(offer.endsAt) > now));
  const show = (minor: number) => money(minor, course.currency);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try { await action(); } catch (error) { setProblem(problemText(error)); } finally { setBusy(false); }
  };
  const ask = (couponCode: string, forPlan: string) => run(async () => {
    setQuote(null);
    setQuote(await coursePrice(course.id, { couponCode, planId: forPlan }));
    setCode(couponCode);
  });
  const choose = (next: string) => {
    setPlanId(next);
    setProblem(null);
    if (quote?.couponCode) void ask(quote.couponCode, next);
  };
  const apply = (e: FormEvent) => {
    e.preventDefault();
    if (code.trim()) void ask(code.trim(), plan.id);
  };
  const buy = (e: FormEvent) => {
    e.preventDefault();
    rememberBought(course.id);
    void run(() => buyCourse(course.id, { couponCode: price?.couponCode ?? null, planId: plan.id, ...(options.shipping.on ? { address } : {}) }));
  };
  return (
    <div className="card stack buy">
      {plans.length > 1 ? (
        <fieldset className="plans">
          <legend className="sr">Choose how long</legend>
          {plans.map((p) => (
            <label key={p.id} className={`plan-choice${p.id === plan.id ? " on" : ""}`}>
              <input type="radio" name="plan" checked={p.id === plan.id} onChange={() => choose(p.id)} />
              <span>{validityText(planValidity(p, course.expiresOn ?? null))}</span>
              <b>{planPrice(p) ? show(planPrice(p)) : "Free"}</b>
            </label>
          ))}
        </fieldset>
      ) : null}
      <div className="buy-price">
        <span className="amount">{total ? show(total) : "Free"}</span>
        {plan.discountMinor || sum.discountMinor ? <s>{show(plan.priceMinor)}</s> : null}
        <small>{course.expiresOn ? validityText({ until: course.expiresOn }) : plan.count ? `Watch for ${validityText(planValidity(plan, null))}` : "Yours to keep"}</small>
      </div>
      {total ? (
        <dl className="sum">
          <div><dt>Course</dt><dd>{show(sum.listMinor)}</dd></div>
          {sum.discountMinor ? <div><dt>Coupon</dt><dd>- {show(sum.discountMinor)}</dd></div> : null}
          {sum.taxMinor ? <div><dt>{sum.taxInclusive ? `Includes tax ${sum.taxPercent}%` : `Tax ${sum.taxPercent}%`}</dt><dd>{show(sum.taxMinor)}</dd></div> : null}
          {sum.feeMinor ? <div><dt>Internet handling charge</dt><dd>{show(sum.feeMinor)}</dd></div> : null}
          <div className="sum-total"><dt>Total</dt><dd>{show(total)}</dd></div>
        </dl>
      ) : null}
      {price?.couponCode ? <p className="tag good buy-coupon">Coupon {price.couponCode} used<button type="button" aria-label="Remove coupon" onClick={() => { setQuote(null); setCode(""); }}><X size={15} aria-hidden="true" /></button></p> : null}
      {!price?.couponCode && offers.length && planPrice(plan) ? (
        <ul className="offers">
          {offers.map((offer) => (
            <li key={offer.code}>
              <span><b>{offer.code}</b><small>{offer.name ? `${offer.name}: ` : ""}{offer.percentOff ? `${offer.percentOff}% off` : `${show(offer.amountOffMinor ?? 0)} off`}{offer.endsAt ? `, until ${plainDate(dayKey(offer.endsAt, me.branch.timeZone))}` : ""}</small></span>
              <button type="button" className="chip quiet" disabled={busy} onClick={() => void ask(offer.code, plan.id)}>Apply</button>
            </li>
          ))}
        </ul>
      ) : null}
      {!price?.couponCode && planPrice(plan) ? (
        <form className="buy-code" onSubmit={apply}>
          <label className="field"><span className="sr">Coupon code</span><input autoCapitalize="characters" autoComplete="off" placeholder="Coupon code" maxLength={40} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} /></label>
          <button className="button quiet" disabled={busy || !code.trim()}>Apply</button>
        </form>
      ) : null}
      {problem ? <p className="alert bad" role="alert">{problem}</p> : null}
      {canPay ? (
        <form className="stack" onSubmit={buy}>
          {options.shipping.on ? (
            <fieldset className="address stack">
              <legend>Where should we send the course material? It is sent within {options.shipping.days} days.</legend>
              {ADDRESS_FIELDS.map((field) => (
                <label key={field.key} className="field"><span>{field.label}</span>
                  <input autoComplete={field.auto} required={!field.optional} maxLength={field.max} value={address[field.key]}
                    inputMode={field.key === "phone" ? "tel" : field.key === "pincode" ? "numeric" : undefined}
                    onChange={(e) => setAddress({ ...address, [field.key]: e.target.value })} />
                </label>
              ))}
            </fieldset>
          ) : null}
          <button className="button" disabled={busy}>
            {busy ? "One moment..." : total ? waiting ? "Continue payment" : `Pay ${show(total)}` : "Enrol for free"}
          </button>
        </form>
      ) : <p className="alert">Ask the front desk to buy this course.</p>}
      {waiting ? <button type="button" className="button quiet" disabled={busy} onClick={() => void run(async () => {
        if (!await checkCourse(course.id)) setProblem("The payment has not arrived yet. It can take a minute.");
      })}>I have paid</button> : null}
      {canPay && total ? <p className="chat-note">Secure payment by Razorpay: UPI, cards and net banking.</p> : null}
    </div>
  );
}
