import "server-only";
import { json, queryKeys, integer } from "../api/input";
import { conflict, forbidden, invalid, missing } from "../api/problem";
import { identify, type Context } from "../api/context";
import { id } from "../platform/crypto";
import { audit } from "../services/audit";
import { playableFields, videoTicket, type PlayableVideo } from "./course-videos";
import { fromWeb, visibleTo } from "./course-sales";
import { student } from "./student-app-shared";
import { readOptions, type LessonItem } from "../../lib/courses/terms";

/* What a student does with a subchapter besides watching: files, quizzes, time watched and certificates. */

const owned = (course: string, member: string) => `EXISTS (SELECT 1 FROM forge.course_access x WHERE x.course_id=${course} AND x.member_id=${member} AND (x.ends_at IS NULL OR x.ends_at>now()))`;

interface Found { courseId: string; item: LessonItem; options: unknown; hasCourse: boolean; allowed: boolean }

/** One thing in a subchapter, and whether this student may open it. */
async function findItem(context: Context, branchId: string, memberId: string): Promise<Found> {
  const row = await context.db.one<Found>(`
    SELECT c.id AS "courseId",i.item,c.options,${owned("c.id", "$3")} AS "hasCourse",
      (${owned("c.id", "$3")} OR (l.preview AND c.status='published' AND ${visibleTo("c", "$3")})) AS allowed
    FROM forge.course_lessons l JOIN forge.courses c ON c.id=l.course_id CROSS JOIN LATERAL jsonb_array_elements(l.items) i(item)
    WHERE l.id=$1 AND l.branch_id=$2 AND i.item->>'id'=$4
  `, [context.params.id, branchId, memberId, context.params.itemId]);
  if (!row) missing("This is no longer part of the course.");
  if (!row.allowed) forbidden("This is part of a course you don't have.");
  return row;
}

/** A PDF, zip file or picture, as encrypted pieces with their key. */
export async function openFile(context: Context) {
  queryKeys(context, ["from", "on", "save"]);
  const { branchId, memberId } = student(context);
  const { item, options: raw } = await findItem(context, branchId, memberId);
  if (!item.fileId) missing("This is not a file.");
  const options = readOptions(raw);
  const web = fromWeb(context);
  const save = context.query.get("save") === "1";
  if (item.type === "pdf") {
    if (web && options.pdfWeb === "off") forbidden("Open this PDF in the academy's app.");
    if (save && (web ? options.pdfWeb !== "download" : options.pdfApp === "view")) forbidden("This PDF can be read but not saved.");
  }
  const file = await context.db.one<PlayableVideo>(`SELECT ${playableFields} FROM forge.course_videos v WHERE v.id=$1 AND v.branch_id=$2 AND v.status='ready' AND v.kind='file'`, [item.fileId, branchId]);
  if (!file) missing("This file is not available.");
  return videoTicket(context, file);
}

// ---------- Quizzes and tests ----------

/** A little longer than the time limit, for a slow line. */
const GRACE_SECONDS = 30;

interface Attempt { id: string; startedAt: Date }

async function quizItem(context: Context, branchId: string, memberId: string) {
  const found = await findItem(context, branchId, memberId);
  if (!found.item.questions?.length || (found.item.type !== "quiz" && found.item.type !== "test")) missing("There is no quiz here.");
  return found;
}

const history = (context: Context, memberId: string) => context.db.one<{ taken: number; best: number | null; total: number | null; passed: boolean }>(`
  SELECT count(*)::int AS taken,max(score)::int AS best,max(total)::int AS total,coalesce(bool_or(passed),false) AS passed
  FROM forge.course_attempts WHERE lesson_id=$1 AND item_id=$2 AND member_id=$3 AND (submitted_at IS NOT NULL OR score IS NOT NULL)
`, [context.params.id, context.params.itemId, memberId]);

const openAttempt = (context: Context, memberId: string, minutes: number) => context.db.one<Attempt>(`
  SELECT id,started_at AS "startedAt" FROM forge.course_attempts WHERE lesson_id=$1 AND item_id=$2 AND member_id=$3 AND submitted_at IS NULL
    AND started_at>now()-make_interval(mins=>$4::int) ORDER BY started_at DESC LIMIT 1
`, [context.params.id, context.params.itemId, memberId, minutes]);

/** The questions, without the answers. A test with a time limit or limited attempts counts from here. */
export async function openQuiz(context: Context) {
  queryKeys(context, []);
  const { branchId, memberId } = student(context);
  const { item, courseId } = await quizItem(context, branchId, memberId);
  const past = (await history(context, memberId))!;
  const counted = item.type === "test" && Boolean(item.minutes || item.attempts);
  let endsAt: string | null = null;
  if (counted) {
    const minutes = item.minutes ?? 240;
    const attempt = await context.db.transaction(async () => {
      // One at a time, so two phones cannot both take the last attempt.
      await context.db.rows("SELECT 1 FROM forge.members WHERE id=$1 AND branch_id=$2 FOR UPDATE", [memberId, branchId]);
      const running = await openAttempt(context, memberId, minutes);
      if (running) return running;
      const started = await context.db.one<{ n: number }>("SELECT count(*)::int AS n FROM forge.course_attempts WHERE lesson_id=$1 AND item_id=$2 AND member_id=$3", [context.params.id, context.params.itemId, memberId]);
      if (item.attempts && (started?.n ?? 0) >= item.attempts) conflict("You have used all your attempts for this test.", "no-attempts-left");
      return (await context.db.one<Attempt>(`INSERT INTO forge.course_attempts (id,branch_id,course_id,lesson_id,item_id,member_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,started_at AS "startedAt"`,
        [id("att"), branchId, courseId, context.params.id, context.params.itemId, memberId]))!;
    });
    if (item.minutes) endsAt = new Date(attempt.startedAt.getTime() + item.minutes * 60_000).toISOString();
  }
  return {
    title: item.title, type: item.type, passPercent: item.passPercent ?? 60, minutes: item.minutes ?? null, attempts: item.attempts ?? null, endsAt,
    taken: past.taken, best: past.best, passed: past.passed, questions: item.questions!.map(({ q, options }) => ({ q, options })),
  };
}

export async function submitQuiz(context: Context) {
  const { branchId, memberId } = student(context);
  const { answers } = await json(context, 4_096);
  const { item, courseId } = await quizItem(context, branchId, memberId);
  const questions = item.questions!;
  if (!Array.isArray(answers) || answers.length !== questions.length) invalid("The test changed meanwhile. Open it again.");
  const chosen = answers.map((value) => (value === null ? -1 : integer(value, "answer", 0, 5)));
  const score = questions.reduce((sum, question, i) => sum + (chosen[i] === question.answer ? 1 : 0), 0);
  const passed = score * 100 >= (item.passPercent ?? 60) * questions.length;
  const counted = item.type === "test" && Boolean(item.minutes || item.attempts);
  await context.db.transaction(async () => {
    await context.db.rows("SELECT 1 FROM forge.members WHERE id=$1 AND branch_id=$2 FOR UPDATE", [memberId, branchId]);
    if (counted) {
      const running = await openAttempt(context, memberId, item.minutes ? item.minutes + Math.ceil(GRACE_SECONDS / 60) : 240);
      if (!running || (item.minutes && Date.now() > running.startedAt.getTime() + item.minutes * 60_000 + GRACE_SECONDS * 1000)) conflict("The time for this test is over.", "time-over");
      await context.db.rows("UPDATE forge.course_attempts SET submitted_at=now(),score=$2,total=$3,passed=$4 WHERE id=$1", [running.id, score, questions.length, passed]);
    } else {
      // A practice quiz keeps one row a day per student, so retrying never fills the database.
      const today = await context.db.one<{ id: string }>("SELECT id FROM forge.course_attempts WHERE lesson_id=$1 AND item_id=$2 AND member_id=$3 AND started_at>now()-interval '1 day' ORDER BY started_at DESC LIMIT 1",
        [context.params.id, context.params.itemId, memberId]);
      if (today) await context.db.rows("UPDATE forge.course_attempts SET submitted_at=now(),score=$2,total=$3,passed=passed OR $4 WHERE id=$1", [today.id, score, questions.length, passed]);
      else await context.db.rows("INSERT INTO forge.course_attempts (id,branch_id,course_id,lesson_id,item_id,member_id,submitted_at,score,total,passed) VALUES ($1,$2,$3,$4,$5,$6,now(),$7,$8,$9)",
        [id("att"), branchId, courseId, context.params.id, context.params.itemId, memberId, score, questions.length, passed]);
    }
  });
  // A quiz is for practice, so it shows the answers. A test does not.
  return { score, total: questions.length, passed, correct: item.type === "quiz" ? questions.map((question) => question.answer) : null };
}

// ---------- Watch time ----------

/** How long a lesson with a watch limit was on the screen, as the app measured it. */
export async function watchedTime(context: Context) {
  const { branchId, memberId } = student(context);
  const seconds = integer((await json(context, 256)).seconds, "seconds", 0, 86_400);
  await context.db.rows(`
    UPDATE forge.course_views w SET seconds=least(w.seconds+$4::int,600000) WHERE w.lesson_id=$1 AND w.member_id=$2 AND w.branch_id=$3
  `, [context.params.id, memberId, branchId, seconds]);
  return { saved: true };
}

// ---------- Certificates ----------

/** Made when the student has watched enough; asking again returns the same one. */
export async function issueCertificate(context: Context) {
  const { branchId, memberId } = student(context);
  const row = await context.db.one<{ title: string; options: unknown; name: string; academy: string; total: number; done: number; hasCourse: boolean }>(`
    SELECT c.title,c.options,trim(m.first_name||' '||m.last_name) AS name,b.name AS academy,${owned("c.id", "$3")} AS "hasCourse",
      (SELECT count(*)::int FROM forge.course_lessons l WHERE l.course_id=c.id AND (l.video_id IS NOT NULL OR l.items<>'[]'::jsonb)) AS total,
      (SELECT count(*)::int FROM forge.course_progress p JOIN forge.course_lessons l ON l.id=p.lesson_id WHERE l.course_id=c.id AND p.member_id=$3) AS done
    FROM forge.courses c JOIN forge.members m ON m.id=$3 AND m.branch_id=c.branch_id JOIN forge.branches b ON b.id=c.branch_id WHERE c.id=$1 AND c.branch_id=$2
  `, [context.params.id, branchId, memberId]);
  if (!row) missing("Course not found.");
  const { certificate } = readOptions(row.options);
  if (!certificate.on) missing("This course has no certificate.");
  const existing = await context.db.one<{ id: string; issuedAt: Date }>('SELECT id,issued_at AS "issuedAt" FROM forge.course_certificates WHERE course_id=$1 AND member_id=$2', [context.params.id, memberId]);
  if (!existing) {
    if (!row.hasCourse) forbidden("This course is not in your account.");
    if (!row.total || row.done * 100 < certificate.percent * row.total) conflict(`Finish ${certificate.percent}% of the lessons to get the certificate. You have finished ${row.done} of ${row.total}.`, "not-finished");
    await context.db.transaction(async () => {
      await context.db.rows("INSERT INTO forge.course_certificates (id,branch_id,course_id,member_id) VALUES ($1,$2,$3,$4) ON CONFLICT (course_id,member_id) DO NOTHING",
        [id("crt"), branchId, context.params.id, memberId]);
      await audit(context, "course.certificate_issued", "course", context.params.id!, { memberId });
    });
  }
  const saved = existing ?? (await context.db.one<{ id: string; issuedAt: Date }>('SELECT id,issued_at AS "issuedAt" FROM forge.course_certificates WHERE course_id=$1 AND member_id=$2', [context.params.id, memberId]))!;
  return { number: saved.id, issuedAt: saved.issuedAt, title: certificate.title, signer: certificate.signer, student: row.name, course: row.title, academy: row.academy };
}

export async function courseCertificates(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const items = await context.db.rows(`
    SELECT k.id AS number,k.issued_at AS "issuedAt",k.member_id AS "memberId",trim(m.first_name||' '||m.last_name) AS name,m.member_code AS "memberCode"
    FROM forge.course_certificates k JOIN forge.members m ON m.id=k.member_id WHERE k.course_id=$1 AND k.branch_id=$2 AND m.status<>'anonymized' ORDER BY k.issued_at DESC LIMIT 500
  `, [context.params.id, a.branchId]);
  return { items };
}
