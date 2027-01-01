import { useState } from "react";
import { Award, Download } from "lucide-react";
import type { AppCourse } from "@/lib/student-app/config";
import { api } from "./lib/api";
import { plainDate } from "./lib/dates";
import { isPreview } from "./lib/mode";
import { problemText } from "./lib/requests";
import { lessonDone, type AppData } from "./lib/store";
import { saveToDevice } from "./lib/vault";

/* The certificate is drawn on the phone from a few words the server keeps, so no file is stored anywhere. */

interface Certificate { number: string; issuedAt: string; title: string; signer: string; student: string; course: string; academy: string }

export function CertificatePanel({ course, data }: { course: AppCourse; data: AppData }) {
  const [made, setMade] = useState<{ url: string; file: Blob } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const percent = course.options!.certificate.percent;
  const total = course.lessons.length;
  const done = course.lessons.filter((l) => lessonDone(l.id, data)).length;
  const need = Math.ceil((percent * total) / 100);

  const get = async () => {
    if (isPreview()) return setNote({ text: "This is a preview, so no certificate is made.", bad: false });
    setBusy(true);
    setNote(null);
    try {
      const file = await drawCertificate(await api<Certificate>("POST", `/app/courses/${encodeURIComponent(course.id)}/certificate`, {}));
      setMade({ url: URL.createObjectURL(file), file });
    } catch (error) {
      setNote({ text: problemText(error), bad: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card stack certificate">
      <div className="item-head">
        <span className="round-icon"><Award size={20} aria-hidden="true" /></span>
        <span className="row-main"><b>Certificate</b><small>{done >= need ? "You have earned it." : `Finish ${need} of ${total} lessons to get it. ${done} done.`}</small></span>
      </div>
      {made ? <>
        <img className="certificate-sheet" src={made.url} alt="Your certificate" />
        <button type="button" className="button" onClick={() => void saveToDevice(made.file, `Certificate ${course.title}.png`).then(
          (text) => setNote({ text, bad: false }), (error: unknown) => setNote({ text: problemText(error), bad: true }))}>
          <Download size={18} aria-hidden="true" />Save certificate
        </button>
      </> : <button type="button" className="button quiet" disabled={busy || done < need} onClick={() => void get()}>{busy ? "One moment..." : "Show my certificate"}</button>}
      {note ? <p className={note.bad ? "alert bad" : "alert"} role="status">{note.text}</p> : null}
    </div>
  );
}

const WIDTH = 1600, HEIGHT = 1130;

export async function drawCertificate(certificate: Certificate): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const draw = canvas.getContext("2d")!;
  const font = getComputedStyle(document.body).fontFamily;
  await document.fonts?.ready;
  draw.fillStyle = "#fffdf8";
  draw.fillRect(0, 0, WIDTH, HEIGHT);
  draw.strokeStyle = "#8a6a2f";
  draw.lineWidth = 10;
  draw.strokeRect(40, 40, WIDTH - 80, HEIGHT - 80);
  draw.lineWidth = 2;
  draw.strokeRect(62, 62, WIDTH - 124, HEIGHT - 124);
  draw.textAlign = "center";
  const line = (text: string, y: number, size: number, color: string, weight = 400) => {
    // A long name or course shrinks to stay inside the frame.
    let px = size;
    for (draw.font = `${weight} ${px}px ${font}`; draw.measureText(text).width > WIDTH - 220 && px > 20; px -= 2) draw.font = `${weight} ${px}px ${font}`;
    draw.fillStyle = color;
    draw.fillText(text, WIDTH / 2, y);
  };
  line(certificate.academy, 190, 46, "#8a6a2f", 600);
  line(certificate.title, 320, 72, "#1d1a26", 700);
  line("This is to certify that", 430, 34, "#5c5868");
  line(certificate.student, 540, 76, "#1d1a26", 600);
  line("has completed the course", 630, 34, "#5c5868");
  line(certificate.course, 730, 52, "#1d1a26", 600);
  line(`on ${plainDate(certificate.issuedAt.slice(0, 10))}`, 810, 32, "#5c5868");
  if (certificate.signer) {
    draw.fillStyle = "#1d1a26";
    draw.fillRect(WIDTH / 2 - 180, 930, 360, 2);
    line(certificate.signer, 975, 32, "#1d1a26", 600);
  }
  line(`Certificate number ${certificate.number}`, 1050, 24, "#8b8798");
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The certificate could not be drawn."))), "image/png"));
}
