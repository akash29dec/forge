import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Download, ExternalLink, FileArchive, FileText, Image as ImageIcon, ListChecks, LoaderCircle, NotebookPen, Radio, Smartphone, Trash2, X, type LucideIcon } from "lucide-react";
import { fileSize } from "@/lib/media/plan";
import { drawPage, loadPdfjs } from "@/lib/courses/pdf";
import { DEFAULT_OPTIONS, type CourseOptions, type ItemType } from "@/lib/courses/terms";
import type { AppCourse, AppLesson, AppLessonItem, AppPersonal } from "@/lib/student-app/config";
import { api } from "./lib/api";
import { dayName, time } from "./lib/dates";
import { canSave, courseFile, fileKey, offlineProblem, removeLesson, saveFile, useDownloads } from "./lib/downloads";
import { isPreview } from "./lib/mode";
import { problemText } from "./lib/requests";
import { hrefFor } from "./lib/route";
import { guardScreen, saveToDevice } from "./lib/vault";

/* What a subchapter holds besides its video: notes, files, links, quizzes and live classes. */

const ICONS: Record<ItemType, LucideIcon> = {
  text: NotebookPen, pdf: FileText, link: ExternalLink, image: ImageIcon, zip: FileArchive, quiz: ListChecks, test: ListChecks, live: Radio,
};
export const ITEM_NAMES: Record<ItemType, string> = { text: "Notes", pdf: "PDF", link: "Link", image: "Picture", zip: "Zip file", quiz: "Quiz", test: "Test", live: "Live class" };

/** What a student may do with a PDF here: keep a copy inside the app, or put one outside it. */
export function pdfRights(options: CourseOptions, installed: boolean): { read: boolean; keep: boolean; toDevice: boolean } {
  if (!installed) return { read: options.pdfWeb !== "off", keep: false, toDevice: options.pdfWeb === "download" };
  return { read: true, keep: options.pdfApp !== "view", toDevice: options.pdfApp === "device" };
}

interface Where { course: AppCourse; lesson: AppLesson; me: AppPersonal; owned: boolean; syncedAt: number | null; zone: string; now: number }

export function LessonItems(where: Where) {
  const items = where.lesson.items ?? [];
  if (!items.length) return null;
  return <div className="stack lesson-items">{items.map((item) => <Item key={item.id} item={item} {...where} />)}</div>;
}

function Item({ item, ...where }: Where & { item: AppLessonItem }) {
  const { course, lesson, me, owned, syncedAt, zone, now } = where;
  const Icon = ICONS[item.type];
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const downloads = useDownloads();
  const key = fileKey(lesson.id, item.id);
  const saved = downloads.get(key);
  const options = course.options ?? DEFAULT_OPTIONS;
  const rights = pdfRights(options, canSave() || isPreview());
  const check = () => offlineProblem(me, course.id, syncedAt);

  const toDevice = async () => {
    if (isPreview()) return setNote({ text: "This is a preview, so nothing was saved.", bad: false });
    setBusy(true);
    setNote(null);
    try {
      const file = await courseFile(lesson.id, item, me.student.id, { toSave: true });
      const extension = item.type === "pdf" ? ".pdf" : item.type === "zip" ? ".zip" : "";
      setNote({ text: await saveToDevice(file, item.title.toLowerCase().endsWith(extension) ? item.title : `${item.title}${extension}`), bad: false });
    } catch (error) {
      setNote({ text: problemText(error), bad: true });
    } finally {
      setBusy(false);
    }
  };

  const facts: (string | null | undefined)[] = [ITEM_NAMES[item.type], item.bytes ? fileSize(item.bytes) : null];
  if (item.type === "quiz" || item.type === "test") facts.push(item.questionCount ? `${item.questionCount} ${item.questionCount === 1 ? "question" : "questions"}` : null, item.minutes ? `${item.minutes} min` : null);
  if (item.type === "live" && item.startsAt) facts.push(`${dayName(item.startsAt, zone, now)}, ${time(item.startsAt, zone)}`);
  if (saved?.status === "saved") facts.push("Kept in this app");
  else if (saved?.status === "saving" || saved?.status === "waiting") facts.push(`Saving ${Math.round(saved.done * 100)}%`);
  else if (saved?.problem) facts.push(saved.problem);

  let action: ReactNode = null;
  if (item.type === "pdf") action = rights.read ? <button type="button" className="chip" onClick={() => setOpen(true)}>Read</button> : null;
  else if (item.type === "image") action = <button type="button" className="chip" onClick={() => setOpen(true)}>View</button>;
  else if (item.type === "quiz" || item.type === "test") action = <button type="button" className="chip" onClick={() => setOpen(true)}>Start</button>;
  else if (item.type === "link" && item.url) action = <a className="chip" href={item.url} target="_blank" rel="noopener noreferrer">Open</a>;
  else if (item.type === "live") {
    action = item.meetingId ? <a className="chip" href={hrefFor("live", item.meetingId)}>Join</a> : item.url ? <a className="chip" href={item.url} target="_blank" rel="noopener noreferrer">Join</a> : null;
  } else if (item.type === "zip") action = owned ? <button type="button" className="chip" disabled={busy} onClick={() => void toDevice()}>{busy ? "Saving..." : "Download"}</button> : null;

  return (
    <div className="card item">
      <div className="item-head">
        <span className="round-icon"><Icon size={20} aria-hidden="true" /></span>
        <span className="row-main"><b>{item.title}</b><small>{facts.filter(Boolean).join(", ")}</small></span>
        {action}
      </div>
      {item.type === "text" && item.body ? <p className="prose">{item.body}</p> : null}
      {item.type === "pdf" && !rights.read ? <p className="chat-note">Open this PDF in the academy&apos;s app.</p> : null}
      {item.type === "pdf" && owned && (rights.keep || rights.toDevice) ? (
        <div className="item-actions">
          {rights.keep && (canSave() || isPreview()) ? (
            saved?.status === "saved" ? <button type="button" className="chip quiet" onClick={() => void removeLesson(key)}><Trash2 size={16} aria-hidden="true" />Remove from app</button>
              : saved?.status === "saving" || saved?.status === "waiting" ? <button type="button" className="chip quiet" onClick={() => void removeLesson(key)}><LoaderCircle size={16} className="spin" aria-hidden="true" />Stop</button>
                : <button type="button" className="chip quiet" onClick={() => void saveFile(course.id, me.student.id, lesson.id, item)}><Download size={16} aria-hidden="true" />Keep in app</button>
          ) : null}
          {rights.toDevice ? <button type="button" className="chip quiet" disabled={busy} onClick={() => void toDevice()}><Smartphone size={16} aria-hidden="true" />{busy ? "Saving..." : "Save to device"}</button> : null}
        </div>
      ) : null}
      {note ? <p className={note.bad ? "alert bad" : "alert"} role="status">{note.text}</p> : null}
      {open && item.type === "pdf" ? <PdfDialog title={item.title} guard={!rights.toDevice} load={() => courseFile(lesson.id, item, me.student.id, { check })} onClose={() => setOpen(false)} /> : null}
      {open && item.type === "image" ? <ImageDialog title={item.title} load={() => courseFile(lesson.id, item, me.student.id, { check })} onClose={() => setOpen(false)} /> : null}
      {open && (item.type === "quiz" || item.type === "test") ? <QuizDialog lessonId={lesson.id} item={item} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

// ---------- Windows ----------

function Window({ title, onClose, children, guard }: { title: string; onClose: () => void; children: ReactNode; guard?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (!guard) return;
    guardScreen(true);
    return () => guardScreen(false);
  }, [guard]);
  return (
    <dialog ref={dialog} className="player reader" aria-label={title} onClose={onClose}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={24} aria-hidden="true" /></button>
      </header>
      {children}
    </dialog>
  );
}

const Opening = () => <p className="reader-wait" role="status"><LoaderCircle size={28} className="spin" aria-hidden="true" /><span className="sr">Opening</span></p>;

type Pdf = import("pdfjs-dist").PDFDocumentProxy;

export function PdfDialog({ title, load, guard, onClose }: { title: string; load: () => Promise<Blob>; guard: boolean; onClose: () => void }) {
  const [pdf, setPdf] = useState<{ doc: Pdf; ratio: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [first] = useState(() => load);
  useEffect(() => {
    let left = false;
    let task: { destroy: () => Promise<void> } | null = null;
    void (async () => {
      if (isPreview()) throw new Error("This is a preview. PDFs open in the real app.");
      const [pdfjs, file] = await Promise.all([loadPdfjs(), first()]);
      const loading = pdfjs.getDocument({ data: await file.arrayBuffer() });
      task = loading;
      const doc = await loading.promise;
      const { width, height } = (await doc.getPage(1)).getViewport({ scale: 1 });
      if (!left) setPdf({ doc, ratio: width / height });
    })().catch((error: unknown) => { if (!left) setProblem(problemText(error)); });
    return () => { left = true; void task?.destroy(); };
  }, [first]);
  return (
    <Window title={title} onClose={onClose} guard={guard}>
      {problem ? <p className="alert bad" role="alert">{problem}</p> : !pdf ? <Opening /> : (
        <div className="pages" onContextMenu={(e) => e.preventDefault()}>
          {Array.from({ length: pdf.doc.numPages }, (_, i) => <Page key={i} doc={pdf.doc} number={i + 1} ratio={pdf.ratio} />)}
        </div>
      )}
    </Window>
  );
}

/** A page is drawn when it comes near the screen, so a long PDF stays light. */
function Page({ doc, number, ratio }: { doc: Pdf; number: number; ratio: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current!;
    const watcher = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      watcher.disconnect();
      void drawPage(doc, number, target, Math.min(1600, Math.round(target.clientWidth * Math.min(2, devicePixelRatio)))).catch(() => undefined);
    }, { rootMargin: "600px" });
    watcher.observe(target);
    return () => watcher.disconnect();
  }, [doc, number]);
  return <canvas ref={canvas} className="page-sheet" style={{ aspectRatio: ratio }} role="img" aria-label={`Page ${number}`} />;
}

function ImageDialog({ title, load, onClose }: { title: string; load: () => Promise<Blob>; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [first] = useState(() => load);
  useEffect(() => {
    let left = false;
    let made: string | null = null;
    void (async () => {
      if (isPreview()) throw new Error("This is a preview. Pictures open in the real app.");
      const file = await first();
      if (!left) setUrl(made = URL.createObjectURL(file));
    })().catch((error: unknown) => { if (!left) setProblem(problemText(error)); });
    return () => { left = true; if (made) URL.revokeObjectURL(made); };
  }, [first]);
  return (
    <Window title={title} onClose={onClose}>
      {problem ? <p className="alert bad" role="alert">{problem}</p> : url ? <img className="picture-sheet" src={url} alt={title} draggable={false} /> : <Opening />}
    </Window>
  );
}

// ---------- Quizzes and tests ----------

interface Quiz {
  passPercent: number; attempts: number | null; endsAt: string | null; taken: number; best: number | null; passed: boolean;
  questions: { q: string; options: string[] }[];
}
interface Result { score: number; total: number; passed: boolean; correct: number[] | null }

function QuizDialog({ lessonId, item, onClose }: { lessonId: string; item: AppLessonItem; onClose: () => void }) {
  const path = `/app/lessons/${encodeURIComponent(lessonId)}/quiz/${encodeURIComponent(item.id)}`;
  const test = item.type === "test";
  const counted = test && Boolean(item.minutes || item.attempts);
  // A counted test starts only when the student says so.
  const [started, setStarted] = useState(!counted);
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState<number | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!started) return;
    let active = true;
    void (async () => {
      if (isPreview()) throw new Error("This is a preview. Quizzes work in the real app.");
      const found = await api<Quiz>("GET", path);
      if (!active) return;
      setQuiz(found);
      setAnswers(found.questions.map(() => null));
    })().catch((error: unknown) => { if (active) setProblem(problemText(error)); });
    return () => { active = false; };
  }, [path, round, started]);

  const endsAt = quiz?.endsAt ? Date.parse(quiz.endsAt) : null;
  useEffect(() => {
    if (!endsAt || result) return;
    const tick = () => setLeft(Math.max(0, Math.round((endsAt - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [endsAt, result]);

  const send = async () => {
    setBusy(true);
    setProblem(null);
    try { setResult(await api<Result>("POST", path, { answers })); } catch (error) { setProblem(problemText(error)); } finally { setBusy(false); }
  };
  // Time up: send what is there.
  const sent = useRef(false);
  useEffect(() => {
    if (left !== 0 || sent.current || result) return;
    sent.current = true;
    void send();
  });

  const again = () => { sent.current = false; setResult(null); setQuiz(null); setLeft(null); setProblem(null); setStarted(!counted); setRound(round + 1); };
  const answered = answers.filter((a) => a !== null).length;
  const more = !item.attempts || !test || (quiz ? quiz.taken + 1 < item.attempts : true);

  return (
    <Window title={item.title} onClose={onClose} guard={test}>
      {!started ? (
        <div className="stack">
          <p>{[item.questionCount ? `${item.questionCount} questions` : null, item.minutes ? `${item.minutes} minutes` : null, item.attempts ? `${item.attempts} attempts` : null].filter(Boolean).join(", ")}</p>
          <p className="chat-note">The attempt counts from when you start.</p>
          <button type="button" className="button" onClick={() => setStarted(true)}>Start the test</button>
        </div>
      ) : result ? (
        <div className="stack">
          <p className={`tag ${result.passed ? "good" : "bad"} quiz-score`}>{result.passed ? <Check size={16} aria-hidden="true" /> : null}{result.score} of {result.total} correct. {result.passed ? "Passed." : `You need ${quiz!.passPercent}% to pass.`}</p>
          {result.correct ? quiz!.questions.map((q, i) => (
            <div key={i} className="card question">
              <b>{i + 1}. {q.q}</b>
              <p>{answers[i] === result.correct![i] ? "Correct: " : "The answer is: "}{q.options[result.correct![i]!]}</p>
            </div>
          )) : null}
          {more ? <button type="button" className="button quiet" onClick={again}>Try again</button> : null}
          <button type="button" className="button" onClick={onClose}>Done</button>
        </div>
      ) : !quiz ? (problem ? <p className="alert bad" role="alert">{problem}</p> : <Opening />) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          {left !== null ? <p className="tag quiz-clock" role="timer">Time left {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</p> : quiz.best !== null ? <p className="chat-note">Your best so far: {quiz.best} of {quiz.questions.length}</p> : null}
          {quiz.questions.map((q, i) => (
            <fieldset key={i} className="card question">
              <legend className="sr">Question {i + 1}</legend>
              <b>{i + 1}. {q.q}</b>
              {q.options.map((option, n) => (
                <label key={n} className="choice-line">
                  <input type="radio" name={`q${i}`} checked={answers[i] === n} onChange={() => setAnswers(answers.map((a, at) => (at === i ? n : a)))} />
                  <span>{option}</span>
                </label>
              ))}
            </fieldset>
          ))}
          {problem ? <p className="alert bad" role="alert">{problem}</p> : null}
          <button className="button" disabled={busy || !answered}>{busy ? "One moment..." : answered < quiz.questions.length ? `Submit (${answered} of ${quiz.questions.length} answered)` : "Submit"}</button>
        </form>
      )}
    </Window>
  );
}
