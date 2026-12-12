import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import { loadPdfJs, renderPageToCanvas } from "../pdfTools";
import { canvasToBlob } from "../utils";

export const loadLib = async (f: Blob | Uint8Array) =>
  PDFDocument.load(f instanceof Uint8Array ? f : await f.arrayBuffer(), { ignoreEncryption: true });

export const pdfBlob = (bytes: Uint8Array) => new Blob([bytes], { type: "application/pdf" });

/** "1-3, 5, 8-" → [[0,1,2],[4],[7..last]] (0-based, clamped). */
export function parseRanges(spec: string, total: number): number[][] {
  const out: number[][] = [];
  for (const part of spec.split(/[,;\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d*)\s*-\s*(\d*)$/);
    if (m) {
      const a = Math.max(1, m[1] ? +m[1] : 1);
      const b = Math.min(total, m[2] ? +m[2] : total);
      if (a <= b) out.push(Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i));
    } else if (/^\d+$/.test(part)) {
      const n = +part;
      if (n >= 1 && n <= total) out.push([n - 1]);
    } else throw new Error(`“${part}” isn't a page or range like 2 or 3-7`);
  }
  if (!out.length) throw new Error("Enter pages like 1-3, 5, 8-10");
  return out;
}

export async function pickPages(src: PDFDocument, indices: number[]) {
  const out = await PDFDocument.create();
  for (const p of await out.copyPages(src, indices)) out.addPage(p);
  return out.save({ useObjectStreams: true });
}

export async function textImagePng(text: string, sizePx: number, color: string, bold = true) {
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d")!;
  const font = `${bold ? "700 " : ""}${sizePx}px system-ui, "Noto Sans", Arial, sans-serif`;
  ctx.font = font;
  const lines = text.split("\n");
  c.width = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width)) + sizePx * 0.2);
  c.height = Math.ceil(lines.length * sizePx * 1.25);
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = "top";
  lines.forEach((l, i) => ctx.fillText(l, sizePx * 0.1, i * sizePx * 1.25 + sizePx * 0.1));
  return new Uint8Array(await (await canvasToBlob(c, "image/png")).arrayBuffer());
}

export async function watermark(
  bytes: ArrayBuffer,
  o: { text: string; size: number; color: string; opacity: number; rotation: number; position: "center" | "tile" | "top" | "bottom"; image?: Blob; imageScale?: number },
) {
  const doc = await loadLib(new Uint8Array(bytes));
  const png = o.image
    ? new Uint8Array(await o.image.arrayBuffer())
    : await textImagePng(o.text, o.size * 4, o.color);
  const isJpg = png[0] === 0xff && png[1] === 0xd8;
  const img = isJpg ? await doc.embedJpg(png) : await doc.embedPng(png);
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const w = o.image ? width * (o.imageScale ?? 0.4) : img.width / 4;
    const h = (w * img.height) / img.width;
    const place = (cx: number, cy: number) => {
      const rad = (o.rotation * Math.PI) / 180;
      // rotate around the centre: pdf-lib rotates around the bottom-left anchor
      const x = cx - (w / 2) * Math.cos(rad) + (h / 2) * Math.sin(rad);
      const y = cy - (w / 2) * Math.sin(rad) - (h / 2) * Math.cos(rad);
      page.drawImage(img, { x, y, width: w, height: h, opacity: o.opacity, rotate: degrees(o.rotation) });
    };
    if (o.position === "tile") {
      const stepX = w * 1.6, stepY = Math.max(h * 3, 120);
      for (let y = stepY / 2; y < height + stepY; y += stepY)
        for (let x = stepX / 2 - (Math.round(y / stepY) % 2) * (stepX / 2); x < width + stepX; x += stepX) place(x, y);
    } else if (o.position === "top") place(width / 2, height - h - 24);
    else if (o.position === "bottom") place(width / 2, h + 24);
    else place(width / 2, height / 2);
  }
  return doc.save({ useObjectStreams: true });
}

export async function pageNumbers(
  bytes: ArrayBuffer,
  o: { format: string; position: string; size: number; start: number; skipFirst: boolean; margin: number },
) {
  const doc = await loadLib(new Uint8Array(bytes));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const counted = pages.length - (o.skipFirst ? 1 : 0);
  pages.forEach((page, i) => {
    if (o.skipFirst && i === 0) return;
    const n = i - (o.skipFirst ? 1 : 0) + o.start;
    const label = o.format.replace("{n}", String(n)).replace("{total}", String(counted + o.start - 1));
    const { width, height } = page.getSize();
    const tw = font.widthOfTextAtSize(label, o.size);
    const [v, h] = o.position.split("-");
    const x = h === "left" ? o.margin : h === "right" ? width - o.margin - tw : (width - tw) / 2;
    const y = v === "top" ? height - o.margin - o.size : o.margin;
    page.drawText(label, { x, y, size: o.size, font, color: rgb(0.15, 0.15, 0.15) });
  });
  return doc.save({ useObjectStreams: true });
}

/** Crop margins given in mm, applied to every page (or odd/even for book scans). */
export async function cropPdf(bytes: ArrayBuffer, mm: { top: number; right: number; bottom: number; left: number }) {
  const doc = await loadLib(new Uint8Array(bytes));
  const k = 72 / 25.4;
  for (const page of doc.getPages()) {
    const b = page.getMediaBox();
    const box = {
      x: b.x + mm.left * k,
      y: b.y + mm.bottom * k,
      w: b.width - (mm.left + mm.right) * k,
      h: b.height - (mm.top + mm.bottom) * k,
    };
    if (box.w < 20 || box.h < 20) throw new Error("Those margins remove the whole page.");
    page.setCropBox(box.x, box.y, box.w, box.h);
    page.setMediaBox(box.x, box.y, box.w, box.h);
  }
  return doc.save({ useObjectStreams: true });
}

export async function rotateAll(bytes: ArrayBuffer, angle: number, which: "all" | "odd" | "even" | string) {
  const doc = await loadLib(new Uint8Array(bytes));
  const pages = doc.getPages();
  const targets =
    which === "all" ? pages.map((_, i) => i) : which === "odd" ? pages.map((_, i) => i).filter((i) => i % 2 === 0) : which === "even" ? pages.map((_, i) => i).filter((i) => i % 2 === 1) : parseRanges(which, pages.length).flat();
  for (const i of targets) pages[i].setRotation(degrees((pages[i].getRotation().angle + angle + 360) % 360));
  return doc.save({ useObjectStreams: true });
}

/** Rasterise each page (true redaction / flatten everything / grayscale). */
export async function rasterize(
  bytes: Uint8Array,
  o: { dpi: number; quality: number; grayscale?: boolean; boxes?: Map<number, { x: number; y: number; w: number; h: number }[]>; onlyPages?: Set<number> },
  onProgress?: (d: number, t: number) => void,
) {
  const js = await loadPdfJs(bytes);
  const src = await loadLib(bytes);
  const out = await PDFDocument.create();
  for (let i = 1; i <= js.numPages; i++) {
    if (o.onlyPages && !o.onlyPages.has(i - 1)) {
      const [p] = await out.copyPages(src, [i - 1]);
      out.addPage(p);
      continue;
    }
    const page = await js.getPage(i);
    const vp1 = page.getViewport({ scale: 1 });
    const canvas = await renderPageToCanvas(js, i, o.dpi / 72);
    const ctx = canvas.getContext("2d")!;
    for (const b of o.boxes?.get(i - 1) ?? []) {
      ctx.fillStyle = "#000";
      ctx.fillRect(b.x * canvas.width, b.y * canvas.height, b.w * canvas.width, b.h * canvas.height);
    }
    if (o.grayscale) {
      const d = ctx.getImageData(0, 0, canvas.width, canvas.height);
      for (let k = 0; k < d.data.length; k += 4) {
        const g = 0.299 * d.data[k] + 0.587 * d.data[k + 1] + 0.114 * d.data[k + 2];
        d.data[k] = d.data[k + 1] = d.data[k + 2] = g;
      }
      ctx.putImageData(d, 0, 0);
    }
    const jpg = await canvasToBlob(canvas, "image/jpeg", o.quality);
    const img = await out.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
    out.addPage([vp1.width, vp1.height]).drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
    onProgress?.(i, js.numPages);
  }
  return out.save({ useObjectStreams: true });
}

// ---------- text extraction ----------
export type TextLine = { y: number; x: number; size: number; text: string; bold: boolean; items: { x: number; w: number; text: string }[] };

export async function pageLines(bytes: Uint8Array): Promise<{ lines: TextLine[]; width: number; height: number }[]> {
  const js = await loadPdfJs(bytes);
  const pages = [];
  for (let i = 1; i <= js.numPages; i++) {
    const page = await js.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const styles = tc.styles as Record<string, { fontFamily: string }>;
    const items = (tc.items as any[])
      .filter((it) => it.str !== undefined && it.str.length)
      .map((it) => {
        const [a, b, , d, e, f] = it.transform;
        const size = Math.hypot(a, b) || Math.abs(d) || 10;
        const fam = (styles[it.fontName]?.fontFamily ?? "") + " " + it.fontName;
        return { x: e, y: vp.height - f, size, text: it.str as string, w: it.width as number, bold: /bold|black|heavy|semibold/i.test(fam) };
      })
      .sort((p, q) => p.y - q.y || p.x - q.x);
    const lines: TextLine[] = [];
    for (const it of items) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - it.y) < Math.max(2, it.size * 0.35)) {
        last.items.push({ x: it.x, w: it.w, text: it.text });
        last.size = Math.max(last.size, it.size);
        last.bold = last.bold && it.bold;
      } else lines.push({ y: it.y, x: it.x, size: it.size, text: "", bold: it.bold, items: [{ x: it.x, w: it.w, text: it.text }] });
    }
    for (const l of lines) {
      l.items.sort((p, q) => p.x - q.x);
      l.x = l.items[0].x;
      let s = "";
      let end = -Infinity;
      for (const it of l.items) {
        if (s && it.x - end > l.size * 0.25 && !s.endsWith(" ") && !it.text.startsWith(" ")) s += " ";
        s += it.text;
        end = it.x + it.w;
      }
      l.text = s.replace(/\s+/g, " ").trim();
    }
    pages.push({ lines: lines.filter((l) => l.text), width: vp.width, height: vp.height });
  }
  return pages;
}

export async function pdfText(bytes: Uint8Array) {
  const pages = await pageLines(bytes);
  return pages.map((p) => p.lines.map((l) => l.text).join("\n")).join("\n\n");
}

// ---------- compare ----------
export type DiffRow = { kind: "same" | "add" | "del"; a?: string; b?: string };

export function diffLines(a: string[], b: string[]): DiffRow[] {
  const n = a.length, m = b.length;
  if (n * m > 25_000_000) throw new Error("These documents are too long to compare line by line.");
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const rows: DiffRow[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) rows.push({ kind: "same", a: a[i++], b: b[j++] });
    else if (dp[i + 1][j] >= dp[i][j + 1]) rows.push({ kind: "del", a: a[i++] });
    else rows.push({ kind: "add", b: b[j++] });
  }
  while (i < n) rows.push({ kind: "del", a: a[i++] });
  while (j < m) rows.push({ kind: "add", b: b[j++] });
  return rows;
}

// ---------- PDF → Office ----------
export async function pdfToDocx(bytes: Uint8Array, mode: "text" | "exact", onProgress?: (m: string) => void): Promise<Blob> {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, ImageRun, PageBreak } = await import("docx");
  const children: any[] = [];
  if (mode === "exact") {
    const js = await loadPdfJs(bytes);
    for (let i = 1; i <= js.numPages; i++) {
      onProgress?.(`Page ${i} of ${js.numPages}…`);
      const canvas = await renderPageToCanvas(js, i, 2);
      const data = new Uint8Array(await (await canvasToBlob(canvas, "image/jpeg", 0.88)).arrayBuffer());
      const w = 600, h = (600 * canvas.height) / canvas.width;
      children.push(new Paragraph({ children: [new ImageRun({ type: "jpg", data, transformation: { width: w, height: h } } as any)] }));
      if (i < js.numPages) children.push(new Paragraph({ children: [new PageBreak()] }));
    }
  } else {
    const pages = await pageLines(bytes);
    const sizes = pages.flatMap((p) => p.lines.map((l) => Math.round(l.size)));
    const freq = new Map<number, number>();
    sizes.forEach((s) => freq.set(s, (freq.get(s) ?? 0) + 1));
    const body = [...freq.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 11;
    pages.forEach((p, pi) => {
      let para: { text: string; size: number; bold: boolean } | null = null;
      let lastY = -Infinity;
      const flush = () => {
        if (!para) return;
        const ratio = para.size / body;
        const heading = ratio > 1.6 ? HeadingLevel.HEADING_1 : ratio > 1.3 ? HeadingLevel.HEADING_2 : ratio > 1.12 && para.bold ? HeadingLevel.HEADING_3 : undefined;
        children.push(
          heading
            ? new Paragraph({ heading, children: [new TextRun(para.text)] })
            : new Paragraph({ children: [new TextRun({ text: para.text, bold: para.bold, size: Math.round(Math.min(para.size, 28) * 2) })], spacing: { after: 120 } }),
        );
        para = null;
      };
      for (const l of p.lines) {
        const gap = l.y - lastY;
        const newPara = !para || gap > l.size * 1.75 || Math.abs(l.size - para.size) > 1 || /^[•\-–▪●◦]\s/.test(l.text);
        if (newPara) {
          flush();
          para = { text: l.text, size: l.size, bold: l.bold };
        } else para!.text += (para!.text.endsWith("-") ? "" : " ") + l.text;
        lastY = l.y;
      }
      flush();
      if (pi < pages.length - 1) children.push(new Paragraph({ children: [new PageBreak()] }));
    });
    if (!pages.some((p) => p.lines.length)) throw new Error("No text found — this PDF looks scanned. Run “OCR PDF” first, or choose “Exact look”.");
  }
  return Packer.toBlob(new Document({ sections: [{ children }] }));
}

export async function pdfToXlsx(bytes: Uint8Array): Promise<Blob> {
  const XLSX = await import("xlsx");
  const pages = await pageLines(bytes);
  const wb = XLSX.utils.book_new();
  pages.forEach((p, pi) => {
    // Column starts: cluster the x positions of text runs across the page.
    const xs = p.lines.flatMap((l) => l.items.map((it) => it.x)).sort((a, b) => a - b);
    const cols: number[] = [];
    for (const x of xs) if (!cols.length || x - cols[cols.length - 1] > 14) cols.push(x);
    const rows = p.lines.map((l) => {
      const row: string[] = Array(cols.length).fill("");
      // merge runs that belong to the same cell
      for (const it of l.items) {
        let c = 0;
        for (let k = 0; k < cols.length; k++) if (it.x >= cols[k] - 3) c = k;
        row[c] = row[c] ? `${row[c]} ${it.text.trim()}` : it.text.trim();
      }
      return row.map((v) => {
        const num = v.replace(/[, ]/g, "");
        return /^-?\(?\$?€?£?₹?\d+(\.\d+)?\)?%?$/.test(num) && !/^0\d/.test(num) ? +num.replace(/[()$€£₹%]/g, "") * (num.startsWith("(") ? -1 : 1) : v;
      });
    });
    // drop empty columns
    const used = cols.map((_, c) => rows.some((r) => r[c] !== ""));
    const clean = rows.map((r) => r.filter((_, c) => used[c]));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(clean.length ? clean : [[""]]), `Page ${pi + 1}`);
  });
  return new Blob([XLSX.write(wb, { bookType: "xlsx", type: "array" })], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export async function pdfToPptx(bytes: Uint8Array, onProgress?: (m: string) => void): Promise<Blob> {
  const PptxGenJS = (await import("pptxgenjs")).default;
  const js = await loadPdfJs(bytes);
  const first = (await js.getPage(1)).getViewport({ scale: 1 });
  const pptx = new PptxGenJS();
  const W = 10, H = (10 * first.height) / first.width;
  pptx.defineLayout({ name: "PDF", width: W, height: H });
  pptx.layout = "PDF";
  for (let i = 1; i <= js.numPages; i++) {
    onProgress?.(`Slide ${i} of ${js.numPages}…`);
    const canvas = await renderPageToCanvas(js, i, 2);
    const slide = pptx.addSlide();
    slide.addImage({ data: canvas.toDataURL("image/jpeg", 0.9), x: 0, y: 0, w: W, h: H });
  }
  return (await pptx.write({ outputType: "blob" })) as Blob;
}

export async function setMetadata(bytes: ArrayBuffer, m: { title: string; author: string; subject: string; keywords: string }) {
  const doc = await loadLib(new Uint8Array(bytes));
  if (m.title) doc.setTitle(m.title);
  if (m.author) doc.setAuthor(m.author);
  if (m.subject) doc.setSubject(m.subject);
  if (m.keywords) doc.setKeywords(m.keywords.split(",").map((s) => s.trim()).filter(Boolean));
  doc.setProducer("AnyFile Studio");
  doc.setModificationDate(new Date());
  return doc.save({ useObjectStreams: true });
}

export async function flattenForms(bytes: ArrayBuffer) {
  const doc = await loadLib(new Uint8Array(bytes));
  try {
    doc.getForm().flatten();
  } catch {
    /* no form */
  }
  return doc.save({ useObjectStreams: true });
}

export async function imageToPdfPage(doc: PDFDocument, blob: Blob, fit: "image" | "a4", margin = 0) {
  const data = new Uint8Array(await blob.arrayBuffer());
  const img = data[0] === 0xff && data[1] === 0xd8 ? await doc.embedJpg(data) : await doc.embedPng(data);
  if (fit === "image") {
    const page = doc.addPage([img.width * 0.75, img.height * 0.75]);
    page.drawImage(img, { x: 0, y: 0, width: img.width * 0.75, height: img.height * 0.75 });
    return;
  }
  const landscape = img.width > img.height;
  const [pw, ph] = landscape ? [841.89, 595.28] : [595.28, 841.89];
  const page = doc.addPage([pw, ph]);
  const s = Math.min((pw - margin * 2) / img.width, (ph - margin * 2) / img.height);
  const w = img.width * s, h = img.height * s;
  page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
}

// ---------- search-based redaction ----------
export const EMAIL_RE = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
export const PHONE_RE = /(\+?\d[\d\s().-]{7,}\d)/g;

/** Find where words / patterns occur, as page-fraction boxes for `rasterize`. */
export async function findTextBoxes(bytes: Uint8Array, patterns: RegExp[]) {
  const js = await loadPdfJs(bytes);
  const boxes = new Map<number, { x: number; y: number; w: number; h: number }[]>();
  let count = 0;
  for (let i = 1; i <= js.numPages; i++) {
    const page = await js.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    for (const it of tc.items as any[]) {
      const str: string = it.str ?? "";
      if (!str) continue;
      const [a, b, , , e, f] = it.transform;
      const size = Math.hypot(a, b) || 10;
      for (const re of patterns) {
        re.lastIndex = 0;
        for (const m of str.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"))) {
          if (!m[0].length) continue;
          const x1 = e + (it.width * m.index!) / str.length;
          const x2 = e + (it.width * (m.index! + m[0].length)) / str.length;
          const r = vp.convertToViewportRectangle([x1 - 1, f - size * 0.25, x2 + 1, f + size * 0.95]);
          const box = {
            x: Math.min(r[0], r[2]) / vp.width,
            y: Math.min(r[1], r[3]) / vp.height,
            w: Math.abs(r[2] - r[0]) / vp.width,
            h: Math.abs(r[3] - r[1]) / vp.height,
          };
          if (!boxes.has(i - 1)) boxes.set(i - 1, []);
          boxes.get(i - 1)!.push(box);
          count++;
        }
      }
    }
  }
  return { boxes, count };
}
