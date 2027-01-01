/**
 * Makes a scanned or picture-heavy PDF smaller on this device: every page is drawn
 * and saved again as a JPEG. Text can no longer be selected afterwards, so the
 * result is used only when it really is smaller.
 */
import { drawPage, loadPdfjs } from "./pdf";

/** Wide enough to read small print when a phone zooms in. */
const PAGE_PIXELS = 1600;
const MAX_PAGES = 200;

interface Picture { jpeg: Uint8Array; width: number; height: number; points: [number, number] }

export async function compressPdf(file: Blob, { signal, onProgress }: { signal: AbortSignal; onProgress: (done: number) => void }): Promise<Blob> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const document = await task.promise;
    if (document.numPages > MAX_PAGES) return file;
    const canvas = window.document.createElement("canvas");
    const pages: Picture[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      signal.throwIfAborted();
      const size = (await document.getPage(number)).getViewport({ scale: 1 });
      await drawPage(document, number, canvas, Math.min(PAGE_PIXELS, Math.round(size.width * 2.5)));
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.72));
      if (!blob) return file;
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height, points: [size.width, size.height] });
      onProgress(number / document.numPages);
    }
    const smaller = picturePdf(pages);
    return smaller.size < file.size * 0.9 ? smaller : file;
  } finally {
    await task.destroy();
  }
}

/** The smallest kind of PDF: one JPEG filling each page. */
export function picturePdf(pages: Picture[]): Blob {
  const parts: (string | Uint8Array)[] = ["%PDF-1.4\n"];
  const offsets: number[] = [];
  let length = 9;
  const add = (data: string | Uint8Array) => { parts.push(data); length += data.length; };
  const object = (number: number, body: string, stream?: Uint8Array | string) => {
    offsets[number] = length;
    add(`${number} 0 obj\n${body}\n`);
    if (stream !== undefined) { add("stream\n"); add(stream); add("\nendstream\n"); }
    add("endobj\n");
  };
  const first = 3;
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${first + i * 3} 0 R`).join(" ")}] >>`);
  pages.forEach((page, i) => {
    const n = first + i * 3;
    const [w, h] = page.points.map((v) => Math.round(v * 100) / 100);
    const draw = `q ${w} 0 0 ${h} 0 0 cm /P Do Q`;
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
    object(n + 1, `<< /Length ${draw.length} >>`, draw);
    object(n + 2, `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>`, page.jpeg);
  });
  const start = length;
  const count = first + pages.length * 3;
  add(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`);
  add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: "application/pdf" });
}
