"use client";

/**
 * Recordings of course classes that still have to go to their course. The file stays on
 * this computer until every piece of it has arrived, encrypted; the list of what is
 * waiting is kept in this browser (IndexedDB), so closing the page loses nothing.
 */
import type { UploadApi } from "@/lib/courses/upload";

export interface PendingRecording {
  id: string; meetingId: string; courseTitle: string; title: string; name: string; at: number;
  /** In the chosen folder or in the browser's own storage. */
  handle: FileSystemFileHandle | null;
  /** Only when this browser can't write a file while it records. */
  blob: Blob | null;
  /** In the browser's own storage: deleted once it is uploaded. */
  temporary: boolean;
}
export interface Progress { uploading: boolean; done: number; error: string | null }

interface ReadableHandle extends FileSystemFileHandle {
  queryPermission(options: { mode: "read" }): Promise<PermissionState>;
  requestPermission(options: { mode: "read" }): Promise<PermissionState>;
}

function store<T>(mode: IDBTransactionMode, work: (rows: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("forge-course-recordings", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("pending", { keyPath: "id" });
    open.onerror = () => reject(open.error ?? new Error("Storage is not available."));
    open.onsuccess = () => {
      const request = work(open.result.transaction("pending", mode).objectStore("pending"));
      request.onsuccess = () => { resolve(request.result); open.result.close(); };
      request.onerror = () => { reject(request.error ?? new Error("Storage is not available.")); open.result.close(); };
    };
  });
}

const progress = new Map<string, Progress>();
const listeners = new Set<() => void>();
const leavingWarns = (event: BeforeUnloadEvent) => event.preventDefault();
function tell() {
  const busy = [...progress.values()].some((p) => p.uploading);
  if (busy) window.addEventListener("beforeunload", leavingWarns); else window.removeEventListener("beforeunload", leavingWarns);
  listeners.forEach((listener) => listener());
}
export function onRecordings(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const progressOf = (id: string): Progress | null => progress.get(id) ?? null;

export const listPending = async (): Promise<PendingRecording[]> =>
  (await store<PendingRecording[]>("readonly", (rows) => rows.getAll()).catch(() => [])).sort((a, b) => b.at - a.at);
export async function savePending(entry: PendingRecording): Promise<void> {
  await store("readwrite", (rows) => rows.put(entry));
  tell();
}
/** Takes it off the list. A file in the chosen folder stays there. */
export async function discard(entry: PendingRecording): Promise<void> {
  await store("readwrite", (rows) => rows.delete(entry.id));
  if (entry.temporary && entry.handle) await navigator.storage.getDirectory().then((root) => root.removeEntry(entry.handle!.name)).catch(() => undefined);
  progress.delete(entry.id);
  tell();
}

/** A file in the browser's own storage, or null where the browser can't write one bit by bit. */
export async function temporaryFile(name: string): Promise<FileSystemFileHandle | null> {
  try {
    void navigator.storage.persist?.();
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(`${name}.mp4`, { create: true });
    return "createWritable" in handle ? handle : null;
  } catch {
    return null;
  }
}

const lockName = (id: string) => `forge-recording-${id}`;
/** Held while a recording is being written, so another tab does not send half a file. */
export function holdFile(id: string): () => void {
  let release: () => void = () => undefined;
  const done = new Promise<void>((resolve) => { release = resolve; });
  void navigator.locks?.request(lockName(id), () => done);
  return () => release();
}
/** Runs `work` unless another tab holds this recording. */
async function ifFree(id: string, work: () => Promise<void>): Promise<boolean> {
  if (!navigator.locks) {
    await work();
    return true;
  }
  return await navigator.locks.request(lockName(id), { ifAvailable: true }, async (lock) => {
    if (lock) await work();
    return Boolean(lock);
  });
}

let queue: Promise<void> = Promise.resolve();
/** Uploads one after the other. */
export function queueUpload(entry: PendingRecording, api: UploadApi): void {
  if (progress.get(entry.id)?.uploading) return;
  progress.set(entry.id, { uploading: true, done: 0, error: null });
  tell();
  queue = queue.then(() => send(entry, api));
}

async function send(entry: PendingRecording, api: UploadApi): Promise<void> {
  try {
    const free = await ifFree(entry.id, async () => {
      if (entry.handle && !entry.temporary) {
        const handle = entry.handle as ReadableHandle;
        if (await handle.queryPermission({ mode: "read" }) !== "granted" && await handle.requestPermission({ mode: "read" }).catch(() => "denied") !== "granted") {
          throw new Error("Allow this page to read the folder: press Upload.");
        }
      }
      const file = entry.handle
        ? await entry.handle.getFile().catch(() => { throw new Error("The file is no longer where it was saved on this computer."); })
        : new File([entry.blob!], `${entry.name}.mp4`, { type: "video/mp4" });
      // Nothing was written before the recording stopped.
      if (!file.size) return discard(entry);
      const { uploadLesson } = await import("@/lib/courses/upload");
      await uploadLesson(file, {
        hd: false, signal: new AbortController().signal, api,
        onState: (state) => { progress.set(entry.id, { uploading: true, done: state.done, error: null }); tell(); },
      });
      await discard(entry);
    });
    if (!free) progress.delete(entry.id);
  } catch (error) {
    progress.set(entry.id, { uploading: false, done: 0, error: error instanceof Error ? error.message : "The upload did not work. Try again." });
  }
  tell();
}
