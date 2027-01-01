import "server-only";
import { choice, integer, optional, string, object, instant } from "../api/input";
import { conflict, invalid } from "../api/problem";
import { identify, type Context } from "../api/context";
import { id } from "../platform/crypto";
import { fileInUse } from "./course-videos";
import { FILE_LIMITS, isFileItem, ITEM_TYPES, MAX_ITEMS, MAX_QUESTIONS, type ItemType, type LessonItem, type Question } from "../../lib/courses/terms";

/* What staff add to a subchapter besides its video. Checked here before it is stored. */

const ITEM_ID = /^itm_[A-Za-z0-9]{1,36}$/;

function link(value: unknown, field: string): string {
  const text = string(value, field, 600);
  if (!/^https:\/\/[^\s]+$/.test(text)) invalid(`${field} must start with https://`);
  return text;
}

function questions(value: unknown): Question[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_QUESTIONS) invalid(`Add 1 to ${MAX_QUESTIONS} questions.`);
  return value.map((raw, n) => {
    const row = object(raw);
    if (!Array.isArray(row.options) || row.options.length < 2 || row.options.length > 6) invalid(`Question ${n + 1} needs 2 to 6 answers.`);
    const options = row.options.map((option) => string(option, `An answer of question ${n + 1}`, 200));
    return { q: string(row.q, `Question ${n + 1}`, 400), options, answer: integer(row.answer, `The right answer of question ${n + 1}`, 0, options.length - 1) };
  });
}

/** Checks the list. A newly attached file must be an upload that has arrived and that nothing else uses. */
export async function parseItems(context: Context, value: unknown, before: LessonItem[]): Promise<LessonItem[]> {
  const a = identify(context);
  if (!Array.isArray(value) || value.length > MAX_ITEMS) invalid(`A subchapter holds at most ${MAX_ITEMS} things.`);
  const kept = new Set(before.map((item) => item.fileId).filter(Boolean));
  const ids = new Set<string>();
  const items: LessonItem[] = [];
  for (const raw of value) {
    const row = object(raw);
    const type = choice(row.type, "content type", ITEM_TYPES.map((t) => t.key) as ItemType[]);
    let itemId = typeof row.id === "string" && ITEM_ID.test(row.id) ? row.id : id("itm");
    if (ids.has(itemId)) itemId = id("itm");
    ids.add(itemId);
    const item: LessonItem = { id: itemId, type, title: string(row.title, "Name", 120) };
    if (type === "text") item.body = string(row.body, "Notes", 4000);
    if (type === "link") item.url = link(row.url, "Link");
    if (isFileItem(type)) {
      const fileId = string(row.fileId, "File", 64);
      const file = await context.db.one<{ mime: string; bytes: number; used: boolean }>(`
        SELECT v.mime,v.bytes::float8 AS bytes,${fileInUse} AS used FROM forge.course_videos v WHERE v.id=$1 AND v.branch_id=$2 AND v.status='ready' AND v.kind='file' FOR UPDATE
      `, [fileId, a.branchId]);
      if (!file || (file.used && !kept.has(fileId))) conflict("The file is not ready. Upload it again.", "video-not-ready");
      const limit = FILE_LIMITS[type as "pdf" | "zip" | "image"];
      if (!limit.mimes.includes(file.mime)) invalid(`“${item.title}” is not the right kind of file.`);
      if (items.some((other) => other.fileId === fileId)) invalid("The same file is added twice.");
      Object.assign(item, { fileId, mime: file.mime, bytes: file.bytes });
    }
    if (type === "quiz" || type === "test") {
      item.questions = questions(row.questions);
      item.passPercent = integer(row.passPercent ?? 60, "Pass mark", 0, 100);
      item.minutes = row.minutes == null ? null : integer(row.minutes, "Time limit", 1, 240);
      item.attempts = row.attempts == null ? null : integer(row.attempts, "Attempts", 1, 20);
    }
    if (type === "live") {
      item.meetingId = optional(row.meetingId, "Live class", 64);
      item.url = row.url ? link(row.url, "Link") : undefined;
      item.startsAt = row.startsAt ? instant(row.startsAt, "Time") : null;
      item.saveRecording = row.saveRecording !== false;
      if (item.meetingId) {
        const meeting = await context.db.one<{ startsAt: Date }>('SELECT starts_at AS "startsAt" FROM forge.meetings WHERE id=$1 AND branch_id=$2', [item.meetingId, a.branchId]);
        if (!meeting) invalid("That live class does not exist any more.");
        item.startsAt = meeting.startsAt.toISOString();
        item.url = undefined;
      } else if (!item.url) invalid("Choose a live class, or paste its link.");
    }
    items.push(item);
  }
  return items;
}
