import html2canvas from "html2canvas";
import { PDFDocument } from "pdf-lib";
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
    const canvas = await html2canvas(host, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false });
    return canvasToPagedPdf(canvas, page, (margin * 2 * canvas.width) / widthPx);
  } finally {
    host.remove();
  }
}

/** Slice one tall canvas into PDF pages, preferring cuts in blank rows so text lines aren't split. */
export async function canvasToPagedPdf(canvas: HTMLCanvasElement, page = A4, marginPx = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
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
    doc.addPage([page.w, page.h]).drawImage(img, { x: 0, y: 0, width: page.w, height: page.h });
    y = end;
  }
  if (!doc.getPageCount()) doc.addPage([page.w, page.h]);
  return doc.save();
}

/** Render a list of fixed-size elements (e.g. slides) one per page. */
export async function elementsToPdf(elements: HTMLElement[], onProgress?: (d: number, t: number) => void): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const canvas = await html2canvas(el, { scale: 2, backgroundColor: "#ffffff", logging: false });
    const jpg = await canvasToBlob(canvas, "image/jpeg", 0.92);
    const img = await doc.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
    const w = 720;
    const h = (w * canvas.height) / canvas.width;
    doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
    onProgress?.(i + 1, elements.length);
  }
  return doc.save();
}

/** Render an element to a canvas (used for slide → image export). */
export function elementToCanvas(el: HTMLElement, scale = 2) {
  return html2canvas(el, { scale, backgroundColor: "#ffffff", logging: false });
}
