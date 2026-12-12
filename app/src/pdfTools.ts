import { PDFDocument, PDFImage } from "pdf-lib";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { canvasToBlob, loadImage } from "./utils";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
export { pdfjs };

export async function loadPdfJs(bytes: Uint8Array) {
  // pdf.js transfers the buffer to its worker, so give it a copy.
  return pdfjs.getDocument({ data: bytes.slice() }).promise;
}

/** Embed any browser-decodable image; non-JPG/PNG formats are converted through a canvas. */
export async function embedImage(doc: PDFDocument, file: Blob): Promise<PDFImage> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
  const isJpg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (isPng) return doc.embedPng(bytes);
  if (isJpg) return doc.embedJpg(bytes);
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const c = document.createElement("canvas");
    c.width = img.naturalWidth || 800;
    c.height = img.naturalHeight || 600;
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const png = await canvasToBlob(c, "image/png");
    return doc.embedPng(new Uint8Array(await png.arrayBuffer()));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function appendImagesAsPages(doc: PDFDocument, images: File[]) {
  for (const f of images) {
    const img = await embedImage(doc, f);
    // Fit to A4 width in points, keeping aspect ratio.
    const maxW = 595;
    const scale = Math.min(1, maxW / img.width);
    const w = img.width * scale;
    const h = img.height * scale;
    const page = doc.addPage([w, h]);
    page.drawImage(img, { x: 0, y: 0, width: w, height: h });
  }
}

export async function imagesToPdf(images: File[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  await appendImagesAsPages(doc, images);
  return doc.save();
}

export async function mergePdfs(files: File[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const f of files) {
    const src = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true });
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
  }
  return out.save();
}

/**
 * Strong compression: re-renders every page as a JPEG at the given resolution.
 * Text stops being selectable, but scanned / image-heavy PDFs shrink a lot.
 */
export async function rasterCompress(
  bytes: Uint8Array,
  dpi: number,
  quality: number,
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  const src = await loadPdfJs(bytes);
  const out = await PDFDocument.create();
  for (let i = 1; i <= src.numPages; i++) {
    const page = await src.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: dpi / 72 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const jpg = await canvasToBlob(canvas, "image/jpeg", quality);
    const img = await out.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
    const p = out.addPage([base.width, base.height]);
    p.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
    onProgress?.(i, src.numPages);
  }
  return out.save({ useObjectStreams: true });
}

export async function renderPageToCanvas(pdf: any, pageNumber: number, scale: number, rotation = 0) {
  const page = await pdf.getPage(pageNumber);
  const vp = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return canvas;
}
