import { useSyncExternalStore } from "react";
import { openPiece } from "@/lib/courses/cipher";
import { linkReader, onlineFilm, type Film } from "@/lib/courses/player";
import { OFFLINE_DAYS, type PieceLinks, type VideoInfo, type VideoTicket } from "@/lib/courses/shared";
import { canSaveVideos, DEFAULT_OPTIONS } from "@/lib/courses/terms";
import { fileSize } from "@/lib/media/plan";
import type { AppContent, AppLesson, AppLessonItem, AppPersonal } from "@/lib/student-app/config";
import { api, downloadPiece, isOffline } from "./api";
import { isPreview } from "./mode";
import { isNative } from "./native";
import { forgetKeys, lockKey, unlockKey, type LockedKey } from "./vault";

/**
 * Lessons and course files saved for use without internet.
 *
 * What is stored is what was uploaded: encrypted pieces, in the app's private
 * storage. There is no video file to find, and the key is locked separately
 * (vault.ts). A saved lesson goes when the course is no longer the student's,
 * when its video is replaced, and when they sign out.
 */
interface SavedLesson {
  /** The lesson, or `lesson~item` for a file of a lesson. */
  lessonId: string; courseId: string; owner: string; info: VideoInfo; locked: LockedKey;
  /** Pieces stored so far. All of them: ready to watch. */
  have: number;
}
export interface DownloadState { status: "waiting" | "saving" | "paused" | "saved"; done: number; bytes: number; problem: string | null; /** Cut off by a lost connection: goes on by itself. */ cutOff?: boolean }

// ---------- Storage ----------

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("forge-courses", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("lessons", { keyPath: "lessonId" });
      request.result.createObjectStore("pieces");
    };
    request.onsuccess = () => {
      request.result.onclose = () => { opening = null; };
      resolve(request.result);
    };
    request.onerror = () => { opening = null; reject(request.error ?? new Error("Storage is not available.")); };
  });
  return opening;
}
async function within<T>(mode: IDBTransactionMode, work: (lessons: IDBObjectStore, pieces: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction(["lessons", "pieces"], mode);
  return new Promise<T>((resolve, reject) => {
    const request = work(tx.objectStore("lessons"), tx.objectStore("pieces"));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("Could not use storage."));
  });
}
const allLessons = () => within("readonly", (lessons) => lessons.getAll() as IDBRequest<SavedLesson[]>);
const readLesson = (id: string) => within("readonly", (lessons) => lessons.get(id) as IDBRequest<SavedLesson | undefined>);
/** Piece and count together, so a phone that dies in between never counts a piece it does not have. */
const keepPiece = (lesson: SavedLesson, index: number, data: ArrayBuffer) => within("readwrite", (lessons, pieces) => {
  pieces.put(data, `${lesson.info.videoId}/${index}`);
  return lessons.put(lesson);
});
const drop = (lesson: SavedLesson) => within("readwrite", (lessons, pieces) => {
  pieces.delete(IDBKeyRange.bound(`${lesson.info.videoId}/`, `${lesson.info.videoId}/\uffff`));
  return lessons.delete(lesson.lessonId);
});

// ---------- What the screens see ----------

let states: ReadonlyMap<string, DownloadState> = new Map();
const listeners = new Set<() => void>();
function show(lessonId: string, state: DownloadState | null) {
  const next = new Map(states);
  if (state) next.set(lessonId, state); else next.delete(lessonId);
  states = next;
  for (const listener of listeners) listener();
}
const sizeOf = (info: VideoInfo) => info.pieces.reduce((sum, [, bytes]) => sum + bytes, 0);
const stateOf = (lesson: SavedLesson): DownloadState => {
  const total = lesson.info.pieces.length;
  return { status: lesson.have >= total ? "saved" : "paused", done: lesson.have / total, bytes: sizeOf(lesson.info), problem: null };
};
let reading: Promise<void> | null = null;
const readAll = () => {
  if (isPreview()) return Promise.resolve();
  reading ??= allLessons().then((lessons) => { for (const lesson of lessons) if (!states.has(lesson.lessonId)) show(lesson.lessonId, stateOf(lesson)); }).catch(() => undefined);
  return reading;
};
export function useDownloads(): ReadonlyMap<string, DownloadState> {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    void readAll();
    return () => { listeners.delete(listener); };
  }, () => states);
}

/** A browser tab may lose its storage at any time, so only the installed app saves lessons. */
export const canSave = () => isNative || matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
/** What the server is told, as courses may allow something in the app but not in a browser. */
export const surface = () => (canSave() ? "app" : "web");

/** Where a file of a lesson is kept. Lesson ids never contain `~`. */
export const fileKey = (lessonId: string, itemId: string) => `${lessonId}~${itemId}`;

const videoPath = (lessonId: string) => `/app/lessons/${encodeURIComponent(lessonId)}/video`;
const filePath = (lessonId: string, itemId: string) => `/app/lessons/${encodeURIComponent(lessonId)}/files/${encodeURIComponent(itemId)}`;
const askFor = <T,>(path: string, query: Record<string, string | number> = {}) =>
  api<T>("GET", `${path}?${new URLSearchParams({ ...Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)])), on: surface() })}`);
const more = (path: string) => (from: number) => askFor<PieceLinks>(path, { from });

/** A lesson's video from the internet. Opening one counts as a view where the course limits them. */
export async function onlineVideo(lessonId: string): Promise<Film> {
  const path = videoPath(lessonId);
  return onlineFilm(await askFor<VideoTicket>(path), more(path), downloadPiece);
}

// ---------- Saving ----------

interface Job { id: string; courseId: string; owner: string; videoId: string; bytes: number; path: string; stop: AbortController }
let queue: Job[] = [];
let working = false;

async function save(job: Omit<Job, "stop">): Promise<void> {
  if (isPreview() || queue.some((other) => other.id === job.id)) return;
  await readAll();
  if (states.get(job.id)?.status === "saved") return;
  queue.push({ ...job, stop: new AbortController() });
  show(job.id, { status: "waiting", done: states.get(job.id)?.done ?? 0, bytes: job.bytes, problem: null });
  void work();
}

export async function saveLesson(courseId: string, owner: string, lesson: AppLesson): Promise<void> {
  if (!lesson.videoId) return;
  await save({ id: lesson.id, courseId, owner, videoId: lesson.videoId, bytes: lesson.bytes, path: videoPath(lesson.id) });
}
/** A PDF or other file of a lesson, to open inside the app without internet. */
export async function saveFile(courseId: string, owner: string, lessonId: string, item: AppLessonItem): Promise<void> {
  if (!item.fileId) return;
  await save({ id: fileKey(lessonId, item.id), courseId, owner, videoId: item.fileId, bytes: item.bytes ?? 0, path: filePath(lessonId, item.id) });
}

/** Stops saving, or deletes the saved lesson. */
export async function removeLesson(lessonId: string): Promise<void> {
  queue.find((job) => job.id === lessonId)?.stop.abort();
  queue = queue.filter((job) => job.id !== lessonId);
  const saved = await readLesson(lessonId).catch(() => undefined);
  if (saved) await drop(saved);
  show(lessonId, null);
}

/** One lesson at a time: two would only share the same connection. */
async function work() {
  if (working) return;
  working = true;
  const awake = await navigator.wakeLock?.request("screen").catch(() => null);
  try {
    for (let job = queue[0]; job; job = queue[0]) {
      const { id } = job;
      try {
        await saveOne(job);
      } catch (error) {
        if (!job.stop.signal.aborted) {
          const saved = await readLesson(id).catch(() => undefined);
          const full = error instanceof DOMException && error.name === "QuotaExceededError";
          const cutOff = !full && (isOffline(error) || error instanceof TypeError || !navigator.onLine);
          const problem = full ? "This phone is full. Make room and try again."
            : cutOff ? "No connection. It goes on when you're back online." : error instanceof Error ? error.message : "It could not be saved.";
          show(id, { status: "paused", done: saved ? stateOf(saved).done : 0, bytes: job.bytes, problem, cutOff });
        }
      }
      queue = queue.filter((other) => other !== job);
    }
  } finally {
    working = false;
    void awake?.release().catch(() => undefined);
  }
}

async function saveOne({ id, courseId, owner, videoId, bytes, path, stop }: Job) {
  const { signal } = stop;
  let saved = await readLesson(id);
  if (saved && (saved.info.videoId !== videoId || saved.owner !== owner)) { await drop(saved); saved = undefined; }
  const left = bytes * (1 - (saved ? stateOf(saved).done : 0));
  const room = await navigator.storage?.estimate?.().catch(() => undefined);
  if (room?.quota && room.quota - (room.usage ?? 0) < left * 1.05) throw new Error(`Not enough room: this needs ${fileSize(left)}.`);
  void navigator.storage?.persist?.().catch(() => undefined);

  const ticket = await askFor<VideoTicket>(path, { save: 1 });
  signal.throwIfAborted();
  if (!saved || saved.info.videoId !== ticket.videoId) {
    if (saved) await drop(saved);
    const { videoId, mime, init, seconds, pieces } = ticket;
    saved = { lessonId: id, courseId, owner, info: { videoId, mime, init, seconds, pieces }, locked: await lockKey(ticket.key), have: 0 };
  }
  const read = linkReader(ticket, more(path), downloadPiece);
  show(id, { ...stateOf(saved), status: "saving" });
  for (let index = saved.have; index < saved.info.pieces.length; index++) {
    const data = await withRetry(() => read(index, signal), signal);
    if (data.byteLength !== saved.info.pieces[index]![1]) throw new Error("Part of it did not arrive. Try again.");
    signal.throwIfAborted();
    saved = { ...saved, have: index + 1 };
    await keepPiece(saved, index, data);
    // Removed while this piece was being written.
    if (signal.aborted) { await drop(saved); return; }
    show(id, { ...stateOf(saved), ...(saved.have < saved.info.pieces.length ? { status: "saving" as const } : {}) });
  }
}

async function withRetry<T>(run: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (signal.aborted || attempt >= 3 || !navigator.onLine) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
}

// ---------- Watching ----------

export async function savedFilm(lesson: Pick<AppLesson, "id" | "videoId">, owner: string): Promise<Film | null> {
  return savedCopy(lesson.id, lesson.videoId, owner);
}

async function savedCopy(id: string, videoId: string | null | undefined, owner: string): Promise<Film | null> {
  const saved = await readLesson(id).catch(() => undefined);
  if (!saved || saved.have < saved.info.pieces.length || saved.info.videoId !== videoId || saved.owner !== owner) return null;
  return {
    info: saved.info, key: await unlockKey(saved.locked),
    read: async (index) => {
      const data = await within("readonly", (_, pieces) => pieces.get(`${saved.info.videoId}/${index}`) as IDBRequest<ArrayBuffer | undefined>);
      if (!data) throw new Error("Part of this saved copy is missing. Remove it from this phone and save it again.");
      return data;
    },
  };
}

/**
 * A file of a lesson, decrypted into memory. The copy saved on the phone is used
 * when there is one; `check` may refuse it (no longer owned, or too long offline).
 * `toSave` asks the server for permission to put it outside the app.
 */
export async function courseFile(lessonId: string, item: AppLessonItem, owner: string, { toSave = false, check }: { toSave?: boolean; check?: () => string | null } = {}): Promise<Blob> {
  let film = toSave ? null : await savedCopy(fileKey(lessonId, item.id), item.fileId, owner);
  if (film) {
    const no = check?.();
    if (no) throw new Error(no);
  } else {
    const path = filePath(lessonId, item.id);
    const ticket = await askFor<VideoTicket>(path, toSave ? { save: 1 } : {});
    film = await onlineFilm(ticket, more(path), downloadPiece);
  }
  const signal = new AbortController().signal;
  const parts: ArrayBuffer[] = [];
  for (let index = 0; index < film.info.pieces.length; index++) parts.push(await openPiece(film.key, film.info.videoId, index, await film.read(index, signal)));
  return new Blob(parts, { type: film.info.mime });
}

const CLOCK = "forge.student.clock";
const DAY = 86_400_000;

/** Why a saved lesson may not be watched without internet right now, or null when it may. */
export function offlineProblem(me: AppPersonal, courseId: string, syncedAt: number | null, now = Date.now()): string | null {
  const mine = me.courses.owned.find((c) => c.courseId === courseId);
  if (!mine || (mine.endsAt && Date.parse(mine.endsAt) <= now)) return "This course is no longer in your account.";
  let latest = syncedAt ?? 0;
  try {
    latest = Math.max(latest, Number(localStorage.getItem(CLOCK)) || 0);
    localStorage.setItem(CLOCK, String(Math.max(latest, now)));
  } catch { /* storage is off: the last update still counts */ }
  if (now < latest - DAY) return "This phone's date is wrong. Set it to automatic, or connect to the internet once.";
  if (!syncedAt || now - syncedAt > OFFLINE_DAYS * DAY) return `Connect to the internet once. Saved lessons need that every ${OFFLINE_DAYS} days.`;
  return null;
}
export const clockIsRight = () => { try { localStorage.removeItem(CLOCK); } catch { /* storage is off */ } };

// ---------- Keeping only what the student may keep ----------

/** After every update from the academy. Also goes on with copies that were cut off. */
export async function tidyDownloads(content: AppContent, me: AppPersonal): Promise<void> {
  clockIsRight();
  await readAll();
  for (const saved of await allLessons()) {
    const found = savedEntry(content, saved.lessonId);
    const mine = found && me.courses.owned.some((c) => c.courseId === found.course.id);
    const options = found?.course.options ?? DEFAULT_OPTIONS;
    // Gone, replaced, or the academy no longer lets it be kept.
    const keep = mine && saved.owner === me.student.id && (found.item
      ? found.item.fileId === saved.info.videoId && (found.item.type !== "pdf" || options.pdfApp !== "view")
      : found.lesson.videoId === saved.info.videoId && canSaveVideos(options));
    if (!keep) await removeLesson(saved.lessonId);
    else if (states.get(saved.lessonId)?.cutOff) {
      if (found.item) void saveFile(found.course.id, me.student.id, found.lesson.id, found.item);
      else void saveLesson(found.course.id, me.student.id, found.lesson);
    }
  }
}

/** What a stored id stands for today, or null when it is no longer in any course. */
export function savedEntry(content: AppContent, id: string): { course: AppContent["courses"][number]; lesson: AppLesson; item: AppLessonItem | null } | null {
  const [lessonId, itemId] = id.split("~");
  for (const course of content.courses) {
    const lesson = course.lessons.find((l) => l.id === lessonId);
    if (!lesson) continue;
    const item = itemId ? lesson.items?.find((i) => i.id === itemId) : null;
    return item === undefined ? null : { course, lesson, item };
  }
  return null;
}

/** Every saved lesson and its key, for signing out. */
export async function forgetDownloads(): Promise<void> {
  for (const job of queue) job.stop.abort();
  queue = [];
  states = new Map();
  for (const listener of listeners) listener();
  await forgetKeys().catch(() => undefined);
  await within("readwrite", (lessons, pieces) => { pieces.clear(); return lessons.clear(); });
  try { localStorage.removeItem(POSITIONS); } catch { /* storage is off */ }
}

// ---------- Where the student stopped ----------

const POSITIONS = "forge.student.lesson-positions";
const positions = (): Record<string, number> => {
  try { return JSON.parse(localStorage.getItem(POSITIONS) ?? "{}") as Record<string, number>; } catch { return {}; }
};
export const positionOf = (lessonId: string) => positions()[lessonId] ?? 0;
export function keepPosition(lessonId: string, seconds: number) {
  const all = positions();
  if (seconds > 5) all[lessonId] = Math.floor(seconds); else delete all[lessonId];
  try { localStorage.setItem(POSITIONS, JSON.stringify(all)); } catch { /* storage is off */ }
}
