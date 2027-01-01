"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Circle, FolderOpen, Square } from "lucide-react";
import type { UploadApi } from "@/lib/courses/upload";
import { fileSize } from "@/lib/media/plan";
import { holdFile, onRecordings, progressOf, queueUpload, savePending, temporaryFile, type PendingRecording } from "@/lib/meetings/course-recordings";
import { mediaKey, type MeetingEngine, type MeetingState } from "@/lib/meetings/engine";
import { canChooseFolder, chooseFolder, mayWrite, newFile, recordingName, savedFolder, type RecordingFolder } from "@/lib/meetings/folder";
import { recordScene, type Tile } from "@/lib/meetings/layout";
import { RECORDING, startRecording, type ActiveRecording } from "@/lib/meetings/recorder";
import { Control, Pop } from "./room";
import { useNow } from "./use-meeting";

type Phase = { name: "idle" } | { name: "starting" } | { name: "recording"; since: number } | { name: "saving" };
const words = (error: unknown) => (error instanceof Error ? error.message : "The recording could not be started.");

/**
 * Recording a class on this computer. It lives in the page and not in the room, so a
 * recording is still finished and saved after the person has left the class. A course class
 * that keeps its recording is recorded by itself for its host, and uploaded after the class.
 */
export function useRecording(title: string, upload: UploadApi | null = null, meetingId = "") {
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [folder, setFolder] = useState<RecordingFolder | null>(null);
  const [height, setHeight] = useState<720 | 1080>(720);
  const [withStudents, setWithStudents] = useState(false);
  const active = useRef<ActiveRecording | null>(null);
  const live = useRef<{ engine: MeetingEngine; state: MeetingState; withStudents: boolean; talking: string | null } | null>(null);
  const saving = useRef<{ file: string; folder: string | null }>({ file: "", folder: null });
  // Course class recordings: the one being made, and those waiting for the class to end.
  const entry = useRef<{ row: PendingRecording; release: () => void } | null>(null);
  const waiting = useRef<PendingRecording[]>([]);
  const sent = useRef<string | null>(null);
  const autoTried = useRef(false);
  const [sending, setSending] = useState<string | null>(null);
  useEffect(() => onRecordings(() => {
    const progress = sent.current ? progressOf(sent.current) : null;
    setSending(!sent.current ? null : progress?.error ? `The recording is kept on this computer. ${progress.error} You can upload it from the Live Classes page.`
      : progress ? `Adding the recording to the course: ${Math.round(progress.done * 100)}%. Keep this page open.` : "The recording is in the course. Students who have it can watch it.");
  }), []);

  useEffect(() => { void savedFolder().then((held) => { if (held) setFolder(held); }); }, []);
  const busy = phase.name !== "idle";
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const scene = () => {
    const now = live.current!;
    return recordScene(now.state.room!, now.state.people, now.talking, now.withStudents);
  };
  const start = async (choose: boolean, auto = false) => {
    const { engine, state } = live.current!;
    const course = upload ? state.ticket?.saveFor ?? null : null;
    setResult(null);
    try {
      let place = folder;
      // A course class is never held up by a question: without a folder it is kept by the browser until it is uploaded.
      if (canChooseFolder() && (choose || (!place && !course))) {
        place = await chooseFolder();
        if (!place) return;
        setFolder(place);
        // Choosing another folder is not yet asking to record.
        if (choose) return;
      }
      if (place && !await mayWrite(place, !auto)) {
        if (!course) throw new Error("Allow this page to save files in the folder, or choose another one.");
        place = null;
      }
      setPhase({ name: "starting" });
      const key = crypto.randomUUID();
      const name = course ? `${recordingName(title)} ${key.slice(0, 4)}` : recordingName(title);
      let file = place ? await newFile(place, name).catch(() => { if (course) return null; throw new Error("This folder can't be opened any more. Choose it again."); }) : null;
      const temporary = Boolean(course && !file);
      if (temporary) file = await temporaryFile(name);
      saving.current = { file: file?.name ?? `${name}.mp4`, folder: temporary ? null : place?.name ?? null };
      const picture = (tile: Tile) => {
        const { state } = live.current!;
        return tile.id === state.you ? (tile.kind === "screen" ? state.screen : state.cam) : state.media.get(mediaKey(tile.id, tile.kind)) ?? null;
      };
      const sounds = () => [
        engine.voice, engine.screenSound,
        ...[...live.current!.state.media].filter(([key]) => key.endsWith("/mic") || key.endsWith("/sound")).map(([, track]) => track),
      ].filter((track): track is MediaStreamTrack => Boolean(track));
      active.current = await startRecording({
        file, height: course ? 720 : height, compact: Boolean(course), sources: { scene, picture, sounds },
        onFailure(message) {
          active.current = null;
          entry.current?.release();
          if (entry.current?.row.handle) waiting.current.push(entry.current.row);
          entry.current = null;
          setPhase({ name: "idle" });
          setResult({ ok: false, text: message });
          engine.host({ do: "record", on: false });
          engine.notify(message);
        },
      });
      if (course) {
        const row: PendingRecording = { id: key, meetingId, courseTitle: course.title, title, name, at: Date.now(), handle: file, blob: null, temporary };
        entry.current = { row, release: holdFile(key) };
        // On the list from the start, so it can be uploaded even if this computer switches off.
        if (file) await savePending(row).catch(() => undefined);
      }
      setPhase({ name: "recording", since: Date.now() });
      engine.host({ do: "record", on: true });
    } catch (error) {
      setPhase({ name: "idle" });
      engine.notify(words(error));
    }
  };
  /** After the class: send what was recorded for the course. */
  const flush = useCallback(() => {
    autoTried.current = false;
    if (!upload) return;
    for (const row of waiting.current.splice(0)) {
      sent.current = row.id;
      queueUpload(row, upload);
    }
  }, [upload]);
  const stop = useCallback(async (left = false) => {
    const recording = active.current;
    if (!recording) {
      if (left) flush();
      return;
    }
    active.current = null;
    const made = entry.current;
    entry.current = null;
    setPhase({ name: "saving" });
    live.current?.engine.host({ do: "record", on: false });
    live.current?.engine.watch([], "recording");
    try {
      const blob = await recording.stop();
      if (made) {
        made.release();
        if (blob) made.row.blob = blob;
        // Kept in the browser; if even that fails it is still sent while this page is open.
        await savePending(made.row).catch(() => undefined);
        waiting.current.push(made.row);
      }
      if (blob && !made) {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = saving.current.file;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      }
      const text = made
        ? `Recording saved${saving.current.folder ? ` in the folder “${saving.current.folder}”` : ""}. It is added to “${made.row.courseTitle}” after you leave the class.`
        : `Recording saved: ${saving.current.file}, in ${saving.current.folder ? `the folder “${saving.current.folder}”` : "your Downloads folder"} on this computer.`;
      setResult({ ok: true, text });
      // After the class the page says it by itself.
      if (!left) live.current?.engine.notify(text);
    } catch {
      setResult({ ok: false, text: "The end of the recording could not be saved. What was saved before is in the folder." });
    } finally {
      setPhase({ name: "idle" });
      if (left) flush();
    }
  }, [flush]);

  /** The button in the control bar and its small window. */
  const control = (engine: MeetingEngine, state: MeetingState) => (state.ticket?.record ? (
    <RecordControl {...{ engine, state, phase, folder, height, setHeight, withStudents, setWithStudents }}
      bytes={() => active.current?.bytes ?? 0} onStart={() => void start(false)} onChoose={() => void start(true)} onStop={() => void stop()}
      onState={(talking) => {
        live.current = { engine, state, withStudents, talking };
        // The course asked for the recording, so the host's computer starts it. Phones can't keep up.
        if (upload && state.ticket?.saveFor?.auto && state.status === "in" && state.room && !autoTried.current && phase.name === "idle" && !/Android|iPhone|iPad/.test(navigator.userAgent)) {
          autoTried.current = true;
          if (state.room.recording === null) void start(false, true);
        }
      }} />
  ) : null);
  const after = phase.name === "saving" ? "Saving your recording. Keep this page open." : sending ?? result?.text ?? null;
  return { control, stop, after, busy };
}

function RecordControl({ engine, state, phase, folder, height, setHeight, withStudents, setWithStudents, bytes, onStart, onChoose, onStop, onState }: {
  engine: MeetingEngine; state: MeetingState; phase: Phase; folder: RecordingFolder | null; height: 720 | 1080; setHeight: (height: 720 | 1080) => void;
  withStudents: boolean; setWithStudents: (on: boolean) => void; bytes: () => number; onStart: () => void; onChoose: () => void; onStop: () => void; onState: (talking: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [talking, setTalking] = useState<string | null>(null);
  if (state.speaking[0] && state.speaking[0] !== talking) setTalking(state.speaking[0]);
  const recording = phase.name === "recording";
  useEffect(() => { onState(talking); });

  // The pictures in the recording may be bigger than on this screen, or not on it at all.
  const { room, people, you } = state;
  const wanted = recording && room ? (() => {
    const { main, side } = recordScene(room, people, talking, withStudents);
    return JSON.stringify([...main.map((t) => ({ t, height: main.length > 1 ? height / 2 : height })), ...side.map((t) => ({ t, height: height / 5 }))]
      .filter(({ t }) => t.id !== you).map(({ t, height: h }) => ({ key: t.key, height: Math.round(h) })));
  })() : "[]";
  useEffect(() => { engine.watch(JSON.parse(wanted) as { key: string; height: number }[], "recording"); }, [engine, wanted]);
  // After a lost connection the room has forgotten that this class is being recorded.
  const missing = recording && state.status === "in" && room?.recording === null;
  useEffect(() => { if (missing) engine.host({ do: "record", on: true }); }, [engine, missing]);

  const course = state.ticket?.saveFor ?? null;
  const other = !recording && room?.recording;
  const close = useCallback(() => setOpen(false), []);
  return (
    <Pop open={open} onClose={close} control={(
      <Control label={recording ? "Recording" : phase.name === "saving" ? "Saving…" : "Record"} on={recording} expanded={open} onClick={() => setOpen(!open)} icon={recording ? Square : Circle} />
    )}>
      <div className="live-record">
        {recording ? (
          <>
            <Progress since={phase.since} bytes={bytes} />
            <p className="live-hint">{course ? `This recording is added to “${course.title}” after you leave.` : `Saving to “${folder?.name ?? "Downloads"}” on this computer.`} Keep this tab open; you can use other windows.</p>
            <button type="button" className="live-button danger" onClick={() => { close(); onStop(); }}><Square aria-hidden="true" />Stop and save</button>
          </>
        ) : other ? <p>{other} is already recording this class.</p> : (
          <>
            <h2>Record this class</h2>
            {canChooseFolder() ? (
              <div className="live-folder"><FolderOpen aria-hidden="true" /><span className="grow">{folder ? <><small>Saved in</small><b>{folder.name}</b></> : "Choose where recordings are saved"}</span>{folder ? <button type="button" className="live-button" onClick={onChoose}>Change</button> : null}</div>
            ) : <p className="live-hint">This browser can&apos;t save into a folder you choose, so the file goes to Downloads when you stop. For long classes use Chrome or Edge on a computer.</p>}
            {course ? <p className="live-hint">This class keeps its recording: it is uploaded to “{course.title}” after you leave, and students who have the course can watch it. About 650 MB an hour.</p> : <div className="live-switches" role="group" aria-label="Recording quality">
              {([720, 1080] as const).map((h) => <button key={h} type="button" aria-pressed={height === h} onClick={() => setHeight(h)}>{h === 720 ? "HD" : "Full HD"}, {RECORDING[h].gbPerHour} GB/h</button>)}
            </div>}
            <label className="live-check"><input type="checkbox" checked={withStudents} onChange={(e) => setWithStudents(e.target.checked)} /><span><b>Show students too</b><small>Off: only hosts, shared screens and the spotlight. Voices are always recorded.</small></span></label>
            <p className="live-hint">{course ? "" : "The file stays on this computer and is never uploaded. "}Everyone sees that you are recording.</p>
            <button type="button" className="live-button accent" disabled={phase.name !== "idle"} onClick={() => { close(); onStart(); }}><Circle aria-hidden="true" />{folder || course || !canChooseFolder() ? "Start recording" : "Choose a folder and record"}</button>
          </>
        )}
      </div>
    </Pop>
  );
}

function Progress({ since, bytes }: { since: number; bytes: () => number }) {
  const now = useNow();
  const s = Math.max(0, Math.floor((now - since) / 1000));
  const size = bytes();
  return <p role="timer"><b>{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</b>{size ? ` · ${fileSize(size)}` : ""}</p>;
}
