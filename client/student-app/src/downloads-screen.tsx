import { useState } from "react";
import { FileText, FolderDown, Play, Trash2 } from "lucide-react";
import { fileSize } from "@/lib/media/plan";
import { openLesson } from "./courses";
import { EmptyScreen } from "./components";
import { PdfDialog } from "./lesson-items";
import { courseFile, offlineProblem, removeLesson, savedEntry, useDownloads, type DownloadState } from "./lib/downloads";
import type { ScreenProps } from "./screens";

type Entry = { key: string; state: DownloadState; found: NonNullable<ReturnType<typeof savedEntry>> };

/** Everything kept for use without internet, by course. */
export function Downloads({ content, me, data }: ScreenProps) {
  const downloads = useDownloads();
  const [reading, setReading] = useState<Entry | null>(null);
  const entries: Entry[] = [];
  for (const [key, state] of downloads) {
    const found = savedEntry(content, key);
    if (found) entries.push({ key, state, found });
  }
  if (!entries.length) {
    return <EmptyScreen icon={FolderDown} title="Nothing saved yet">Open a course and save a video or PDF to use it without internet.</EmptyScreen>;
  }
  const courses = [...new Set(entries.map((e) => e.found.course))];
  return (
    <>
      {courses.map((course) => (
        <section key={course.id} className="section">
          <div className="section-head"><h2>{course.title}</h2></div>
          <ul className="card lessons">
            {entries.filter((e) => e.found.course === course).map((entry) => {
              const { key, state, found: { lesson, item } } = entry;
              const title = item ? item.title : lesson.title;
              const ready = state.status === "saved";
              return (
                <li key={key} className="row">
                  <button type="button" className="lesson-open" disabled={!ready} onClick={() => (item ? setReading(entry) : openLesson(course.id, lesson.id))}>
                    <span className="lesson-mark" aria-hidden="true">{item ? <FileText size={17} /> : <Play size={17} />}</span>
                    <span className="row-main"><b>{title}</b><small>{ready ? `${item ? "PDF" : "Video"}, ${fileSize(state.bytes)}` : state.problem ?? `Saving ${Math.round(state.done * 100)}%`}</small></span>
                  </button>
                  <button type="button" className="icon-button" aria-label={`Remove ${title} from this phone`} onClick={() => void removeLesson(key)}><Trash2 size={20} aria-hidden="true" /></button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <p className="chat-note">Saved copies open only in this app.</p>
      {reading?.found.item ? (
        <PdfDialog title={reading.found.item.title} guard={reading.found.course.options?.pdfApp !== "device"} onClose={() => setReading(null)}
          load={() => courseFile(reading.found.lesson.id, reading.found.item!, me.student.id, { check: () => offlineProblem(me, reading.found.course.id, data.syncedAt) })} />
      ) : null}
    </>
  );
}
