import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { assetUrl } from "../platform";
import { canvasToBlob } from "../utils";

/** Tesseract OCR with the English model, shipped inside the app. */
let worker: Promise<any> | null = null;

async function getWorker() {
  if (!worker) {
    worker = (async () => {
      const { createWorker } = await import("tesseract.js");
      return createWorker("eng", 1, {
        workerPath: assetUrl("vendor/tesseract/worker.min.js"),
        corePath: assetUrl("vendor/tesseract/core"),
        langPath: assetUrl("vendor/tesseract/lang"),
        gzip: true,
        workerBlobURL: false,
        cacheMethod: "none",
      });
    })().catch((e) => {
      worker = null;
      throw e;
    });
  }
  return worker;
}

export type OcrWord = { text: string; x0: number; y0: number; x1: number; y1: number };

export async function ocrCanvas(canvas: HTMLCanvasElement): Promise<{ text: string; words: OcrWord[] }> {
  const w = await getWorker();
  const { data } = await w.recognize(canvas, {}, { text: true, blocks: true });
  const words: OcrWord[] = [];
  for (const b of data.blocks ?? [])
    for (const p of b.paragraphs ?? [])
      for (const l of p.lines ?? [])
        for (const wd of l.words ?? []) words.push({ text: wd.text, ...wd.bbox });
  return { text: data.text ?? "", words };
}

/**
 * Build a searchable PDF page: the scanned image plus an invisible text layer
 * placed over each recognised word, so text can be selected, searched and copied.
 */
export async function addOcrPage(doc: PDFDocument, canvas: HTMLCanvasElement, pageW: number, pageH: number) {
  const { words, text } = await ocrCanvas(canvas);
  const jpg = await canvasToBlob(canvas, "image/jpeg", 0.85);
  const img = await doc.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
  const page = doc.addPage([pageW, pageH]);
  page.drawImage(img, { x: 0, y: 0, width: pageW, height: pageH });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const sx = pageW / canvas.width;
  const sy = pageH / canvas.height;
  for (const w of words) {
    const clean = Array.from(w.text).filter((ch) => {
      try {
        font.encodeText(ch);
        return true;
      } catch {
        return false;
      }
    }).join("");
    if (!clean.trim()) continue;
    const h = (w.y1 - w.y0) * sy;
    const target = (w.x1 - w.x0) * sx;
    const natural = font.widthOfTextAtSize(clean, 10);
    // Size the invisible text so its width matches the word in the image (selection lines up).
    const size = natural > 0 ? Math.min(h * 1.6, Math.max(3, (10 * target) / natural)) : h;
    page.drawText(clean, {
      x: w.x0 * sx,
      y: pageH - w.y1 * sy + h * 0.15,
      size,
      font,
      color: rgb(0, 0, 0),
      opacity: 0,
    });
  }
  return text;
}
