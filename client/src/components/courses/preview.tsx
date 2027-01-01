"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, CircleHelp, Download, FileArchive, FileText, Image as ImageIcon, Link2, Radio, StickyNote } from "lucide-react";
import { hintClass } from "@/components/student-app/fields";
import { Button } from "@/components/ui/button";
import type { AdminLesson, CoursesApi } from "@/lib/courses/admin-api";
import { importKey, openPiece } from "@/lib/courses/cipher";
import { drawPage, loadPdfjs } from "@/lib/courses/pdf";
import { linkReader } from "@/lib/courses/player";
import { fromBase64 } from "@/lib/courses/shared";
import type { ItemType, LessonItem } from "@/lib/courses/terms";
import { LessonPlayer } from "./lesson-video";
import { dayTimeText } from "./shared";

export const ITEM_ICONS: Record<ItemType, typeof FileText> = { text: StickyNote, pdf: FileText, link: Link2, image: ImageIcon, zip: FileArchive, quiz: CircleHelp, test: CircleHelp, live: Radio };

const errorClass = "text-sm text-[var(--color-danger-text)]";
type Pdf = import("pdfjs-dist").PDFDocumentProxy;

/** Fetches an uploaded PDF, picture or zip file and unlocks it in this page. */
async function openFile(api: CoursesApi, fileId: string, mime: string, signal: AbortSignal): Promise<Blob> {
  const ticket = await api.watch(fileId);
  const key = await importKey(fromBase64(ticket.key), "decrypt");
  const read = linkReader(ticket, (from) => api.watchMore(fileId, from));
  const parts: ArrayBuffer[] = [];
  try {
    for (let index = 0; index < ticket.pieces.length; index++) parts.push(await openPiece(key, ticket.videoId, index, await read(index, signal)));
  } catch {
    signal.throwIfAborted();
    throw new Error("This file could not be loaded. Upload it again if this keeps happening.");
  }
  return new Blob(parts, { type: mime });
}

/** A page is drawn when it comes near the screen, so a long PDF stays light. */
function PdfPage({ doc, number, ratio }: { doc: Pdf; number: number; ratio: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current!;
    const watcher = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      watcher.disconnect();
      void drawPage(doc, number, target, Math.min(1400, Math.round(target.clientWidth * Math.min(2, devicePixelRatio)))).catch(() => undefined);
    }, { rootMargin: "300px" });
    watcher.observe(target);
    return () => watcher.disconnect();
  }, [doc, number]);
  return <canvas ref={canvas} className="w-full bg-white" style={{ aspectRatio: ratio }} role="img" aria-label={`Page ${number}`} />;
}

/** A picture or PDF as the student sees it; a zip file as a download. */
export function FilePreview({ api, item }: { api: CoursesApi; item: LessonItem }) {
  const [file, setFile] = useState<{ url: string } | { doc: Pdf; ratio: number; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wanted, setWanted] = useState(item.type !== "zip");
  const { fileId, mime, type } = item;
  useEffect(() => {
    if (!wanted || !fileId) return;
    const stop = new AbortController();
    let url: string | null = null;
    let task: { destroy: () => Promise<void> } | null = null;
    void (async () => {
      const blob = await openFile(api, fileId, mime ?? "application/octet-stream", stop.signal);
      stop.signal.throwIfAborted();
      url = URL.createObjectURL(blob);
      if (type !== "pdf") return setFile({ url });
      const pdfjs = await loadPdfjs();
      const loading = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) });
      task = loading;
      const doc = await loading.promise;
      const { width, height } = (await doc.getPage(1)).getViewport({ scale: 1 });
      if (!stop.signal.aborted) setFile({ doc, ratio: width / height, url });
    })().catch((problem: unknown) => { if (!stop.signal.aborted) setError(problem instanceof Error ? problem.message : "This file could not be opened."); });
    return () => {
      stop.abort();
      void task?.destroy();
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, fileId, mime, type, wanted]);

  if (error) return <p role="alert" className={errorClass}>{error}</p>;
  if (!wanted) return <Button type="button" size="sm" variant="secondary" onClick={() => setWanted(true)}><Download className="size-4" aria-hidden="true" />Get the file to check it</Button>;
  if (!file) return <p role="status" className={hintClass}>Opening the file…</p>;
  // eslint-disable-next-line @next/next/no-img-element -- opened from memory
  if (type === "image") return <img src={file.url} alt={item.title} className="max-h-80 max-w-full rounded-lg border border-[var(--color-border)] object-contain" />;
  if ("doc" in file) {
    return (
      <div className="space-y-1">
        <div className="max-h-96 max-w-xl space-y-2 overflow-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2" tabIndex={0} role="group" aria-label={`Pages of ${item.title}`}>
          {Array.from({ length: file.doc.numPages }, (_, i) => <PdfPage key={i} doc={file.doc} number={i + 1} ratio={file.ratio} />)}
        </div>
        <p className={hintClass}>{file.doc.numPages} {file.doc.numPages === 1 ? "page" : "pages"}</p>
      </div>
    );
  }
  return <a href={file.url} download={`${item.title}.zip`} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline"><Download className="size-4" aria-hidden="true" />Save {item.title}.zip</a>;
}

function ItemPreview({ api, item, zone }: { api: CoursesApi; item: LessonItem; zone: string }) {
  if (item.type === "text") return <p className="whitespace-pre-line text-sm">{item.body}</p>;
  if (item.type === "pdf" || item.type === "image" || item.type === "zip") return item.fileId ? <FilePreview key={item.fileId} api={api} item={item} /> : <p className={hintClass}>No file yet.</p>;
  if (item.type === "quiz" || item.type === "test") {
    return (
      <ol className="list-decimal space-y-2 pl-5 text-sm">
        {(item.questions ?? []).map((question, index) => (
          <li key={index}><p className="font-semibold">{question.q}</p>
            <ul>{question.options.map((option, o) => <li key={o} className="flex items-center gap-2">{o === question.answer ? <Check className="size-4" aria-label="Right answer" /> : <span className="size-4" aria-hidden="true" />}{option}</li>)}</ul>
          </li>
        ))}
      </ol>
    );
  }
  const link = item.url ? <a href={item.url} target="_blank" rel="noreferrer" className="break-all text-sm underline">{item.url}</a> : null;
  if (item.type === "link") return link;
  return (
    <div className="space-y-1">
      {item.startsAt ? <p className="text-sm">{dayTimeText(item.startsAt, zone)}</p> : null}
      {link ?? <p className={hintClass}>Held in this app. Students with the course join from their app{item.saveRecording === false ? "." : ", and the recording is added to the course."}</p>}
    </div>
  );
}

/** Everything one subchapter holds, opened the way a student gets it. */
export function LessonPreview({ api, lesson, zone }: { api: CoursesApi; lesson: AdminLesson; zone: string }) {
  return (
    <div className="space-y-4 rounded-lg bg-[var(--color-bg-subtle)] p-3">
      {lesson.videoId ? <LessonPlayer key={lesson.videoId} api={api} videoId={lesson.videoId} title={lesson.title} /> : null}
      {lesson.items.map((item) => {
        const Icon = ITEM_ICONS[item.type];
        return (
          <div key={item.id} className="space-y-1">
            <p className="flex items-center gap-2 text-sm font-bold"><Icon className="size-4" aria-hidden="true" />{item.title}</p>
            <ItemPreview api={api} item={item} zone={zone} />
          </div>
        );
      })}
      {!lesson.videoId && !lesson.items.length ? <p className={hintClass}>This subchapter is empty.</p> : null}
    </div>
  );
}
