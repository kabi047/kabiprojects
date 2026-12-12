import html2canvas from "html2canvas";
import { PDFDocument, PDFFont, PDFPage, StandardFonts } from "pdf-lib";
import { canvasToBlob } from "./utils";

const A4 = { w: 595.28, h: 841.89 };
const PAGE_PX = 794; // A4 width at 96 dpi

/** Renders an HTML string into a paginated A4 PDF (works offline on every platform, no print dialog). */
export async function htmlToPdf(
  html: string,
  opts: { css?: string; landscape?: boolean; margin?: number; onProgress?: (msg: string) => void } = {},
): Promise<Uint8Array> {
  const page = opts.landscape ? { w: A4.h, h: A4.w } : A4;
  const widthPx = opts.landscape ? Math.round(PAGE_PX * 1.414) : PAGE_PX;
  const margin = opts.margin ?? 56;
  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${widthPx}px;background:#fff;color:#111;padding:${margin}px;box-sizing:border-box;font:15px/1.55 Calibri,"Segoe UI","Noto Sans",Arial,sans-serif;`;
  host.innerHTML = `<style>
    img{max-width:100%} table{border-collapse:collapse;max-width:100%} td,th{border:1px solid #999;padding:4px 8px;vertical-align:top}
    pre{white-space:pre-wrap;font-family:Consolas,monospace;font-size:13px} h1,h2,h3{line-height:1.2}
    ${opts.css ?? ""}</style>${html}`;
  document.body.appendChild(host);
  try {
    await Promise.all(
      Array.from(host.querySelectorAll("img")).map((img) =>
        img.complete ? null : new Promise((r) => ((img.onload = r), (img.onerror = r))),
      ),
    );
    opts.onProgress?.("Rendering pages…");
    const words = collectWords(host);
    const canvas = await html2canvas(host, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false });
    const k = canvas.width / widthPx;
    return canvasToPagedPdf(canvas, page, margin * 2 * k, words.map((w) => ({ ...w, x: w.x * k, y: w.y * k, w: w.w * k, h: w.h * k })));
  } finally {
    host.remove();
  }
}

/** Slice one tall canvas into PDF pages, preferring cuts in blank rows so text lines aren't split. */
export async function canvasToPagedPdf(canvas: HTMLCanvasElement, page = A4, marginPx = 0, words: Word[] = []): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = words.length ? await doc.embedFont(StandardFonts.Helvetica) : null;
  const pageHpx = Math.floor((canvas.width * page.h) / page.w);
  const ctx = canvas.getContext("2d")!;
  let y = 0;
  while (y < canvas.height - 2) {
    let end = Math.min(canvas.height, y + pageHpx - (y === 0 ? 0 : marginPx / 2));
    if (end < canvas.height) {
      // Look up to 15% of a page upwards for a white row to cut on.
      const limit = Math.floor(pageHpx * 0.15);
      for (let k = 0; k < limit; k++) {
        const row = ctx.getImageData(0, end - k, canvas.width, 1).data;
        let blank = true;
        for (let i = 0; i < row.length; i += 16) if (row[i] < 245 || row[i + 1] < 245 || row[i + 2] < 245) { blank = false; break; }
        if (blank) {
          end -= k;
          break;
        }
      }
    }
    const slice = document.createElement("canvas");
    slice.width = canvas.width;
    slice.height = pageHpx;
    const sctx = slice.getContext("2d")!;
    sctx.fillStyle = "#fff";
    sctx.fillRect(0, 0, slice.width, slice.height);
    const top = y === 0 ? 0 : marginPx / 2;
    sctx.drawImage(canvas, 0, y, canvas.width, end - y, 0, top, canvas.width, end - y);
    const jpg = await canvasToBlob(slice, "image/jpeg", 0.92);
    const img = await doc.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
    const pdfPage = doc.addPage([page.w, page.h]);
    pdfPage.drawImage(img, { x: 0, y: 0, width: page.w, height: page.h });
    if (font) {
      const k = page.w / canvas.width;
      const sliceStart = y;
      const inSlice = words.filter((w) => w.y + w.h / 2 >= sliceStart && w.y + w.h / 2 < end);
      drawTextLayer(pdfPage, font, inSlice, (w) => ({ x: w.x * k, top: (w.y - sliceStart + top) * k, w: w.w * k, h: w.h * k }));
    }
    y = end;
  }
  if (!doc.getPageCount()) doc.addPage([page.w, page.h]);
  return doc.save();
}

/** Render a list of fixed-size elements (e.g. slides) one per page. */
export async function elementsToPdf(elements: HTMLElement[], onProgress?: (d: number, t: number) => void): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const words = collectWords(el);
    const cssW = el.getBoundingClientRect().width || el.offsetWidth;
    const canvas = await html2canvas(el, { scale: 2, backgroundColor: "#ffffff", logging: false });
    const jpg = await canvasToBlob(canvas, "image/jpeg", 0.92);
    const img = await doc.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
    const w = 720;
    const h = (w * canvas.height) / canvas.width;
    const pg = doc.addPage([w, h]);
    pg.drawImage(img, { x: 0, y: 0, width: w, height: h });
    const k = w / cssW;
    drawTextLayer(pg, font, words, (wd) => ({ x: wd.x * k, top: wd.y * k, w: wd.w * k, h: wd.h * k }));
    onProgress?.(i + 1, elements.length);
  }
  return doc.save();
}

/** Render an element to a canvas (used for slide → image export). */
export function elementToCanvas(el: HTMLElement, scale = 2) {
  return html2canvas(el, { scale, backgroundColor: "#ffffff", logging: false });
}

// ---------- invisible text layer (makes rendered PDFs searchable & copyable) ----------
export type Word = { text: string; x: number; y: number; w: number; h: number };

/** Positions of every word inside `root`, in CSS pixels relative to its top-left corner. */
export function collectWords(root: HTMLElement): Word[] {
  const base = root.getBoundingClientRect();
  const words: Word[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest("style,script") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.nodeValue ?? "";
    for (const m of t.matchAll(/\S+/g)) {
      range.setStart(n, m.index!);
      range.setEnd(n, m.index! + m[0].length);
      // a word can wrap with a hyphen across lines: use each line box separately
      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
      if (rects.length === 1)
        words.push({ text: m[0], x: rects[0].left - base.left, y: rects[0].top - base.top, w: rects[0].width, h: rects[0].height });
      else if (rects.length > 1) {
        const r = rects[0];
        words.push({ text: m[0], x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height });
      }
      if (words.length > 200_000) return words;
    }
  }
  return words;
}

/** Draw words as invisible Helvetica text stretched to cover the rendered word. */
export function drawTextLayer(page: PDFPage, font: PDFFont, words: Word[], map: (w: Word) => { x: number; top: number; w: number; h: number }) {
  const H = page.getHeight();
  for (const word of words) {
    const clean = Array.from(word.text).filter((ch) => {
      try {
        font.encodeText(ch);
        return true;
      } catch {
        return false;
      }
    }).join("");
    if (!clean) continue;
    const b = map(word);
    const natural = font.widthOfTextAtSize(clean, 10);
    const size = natural > 0 ? Math.max(1, Math.min(b.h * 1.2, (10 * b.w) / natural)) : b.h * 0.8;
    page.drawText(clean + " ", { x: b.x, y: H - b.top - b.h * 0.8, size, font, opacity: 0 });
  }
}
