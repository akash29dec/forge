/**
 * pdf.js, loaded only when someone opens or shrinks a PDF. The "legacy" build is
 * used because it also runs on older phones.
 */
let worker: Worker | null = null;

export async function loadPdfjs() {
  // The check is written this way so the server's bundle leaves pdf.js out: a Worker has little room.
  if (typeof window !== "undefined") {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    worker ??= new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
    pdfjs.GlobalWorkerOptions.workerPort = worker;
    return pdfjs;
  }
  throw new Error("PDFs are opened in the browser.");
}

/** Draws one page onto a canvas that is `width` pixels wide. */
export async function drawPage(document: import("pdfjs-dist").PDFDocumentProxy, number: number, canvas: HTMLCanvasElement, width: number): Promise<void> {
  const page = await document.getPage(number);
  const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  page.cleanup();
}
