import { escapeHtml, extOf } from "../utils";
import { htmlToPdf, elementsToPdf, elementToCanvas } from "../renderPdf";
import { loadPptx } from "./pptx";

/** Word (.docx) → HTML using mammoth (images are inlined as data URIs). */
export async function docxToHtml(file: Blob): Promise<string> {
  const mammoth: any = await import("mammoth");
  const res = await (mammoth.default ?? mammoth).convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  return res.value as string;
}

export async function docxToText(file: Blob): Promise<string> {
  const mammoth: any = await import("mammoth");
  const res = await (mammoth.default ?? mammoth).extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return res.value as string;
}

/** Any spreadsheet → one HTML table per sheet. */
export async function sheetToHtml(file: Blob): Promise<string> {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  return wb.SheetNames.map(
    (n) => `<h2>${escapeHtml(n)}</h2>` + XLSX.utils.sheet_to_html(wb.Sheets[n], { header: "", footer: "" }).replace(/<\/?(html|head|body|meta|title)[^>]*>/g, ""),
  ).join("");
}

export async function markdownToHtml(md: string) {
  const { marked } = await import("marked");
  return marked.parse(md, { async: false }) as string;
}

const CODE_CSS = "pre{font-size:12px;line-height:1.45}";

/** Turn a text-like file into HTML suitable for PDF rendering. */
export async function textFileToHtml(file: File): Promise<{ html: string; css?: string }> {
  const text = await file.text();
  const ext = extOf(file.name);
  if (ext === "md" || ext === "markdown") return { html: await markdownToHtml(text) };
  if (ext === "html" || ext === "htm") {
    const doc = new DOMParser().parseFromString(text, "text/html");
    doc.querySelectorAll("script,iframe,object,embed,link").forEach((n) => n.remove());
    const style = Array.from(doc.querySelectorAll("style")).map((s) => s.textContent).join("\n");
    return { html: doc.body.innerHTML, css: style };
  }
  return { html: `<pre>${escapeHtml(text)}</pre>`, css: CODE_CSS };
}

/** Render every PowerPoint slide offscreen at its real size. Caller must call cleanup(). */
export async function renderSlides(file: Blob) {
  const deck = await loadPptx(await file.arrayBuffer());
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-30000px;top:0;";
  document.body.appendChild(host);
  const els = deck.slides.map((s) => {
    const wrap = document.createElement("div");
    wrap.innerHTML = s.html;
    const el = wrap.firstElementChild as HTMLElement;
    host.appendChild(el);
    return el;
  });
  await Promise.all(
    Array.from(host.querySelectorAll("img")).map((img) => (img.complete ? null : new Promise((r) => ((img.onload = r), (img.onerror = r))))),
  );
  return { deck, els, cleanup: () => host.remove() };
}

export async function pptxToPdf(file: Blob, onProgress?: (d: number, t: number) => void) {
  const { els, cleanup } = await renderSlides(file);
  try {
    return await elementsToPdf(els, onProgress);
  } finally {
    cleanup();
  }
}

export async function pptxToImages(file: Blob, type: string, onProgress?: (d: number, t: number) => void) {
  const { els, cleanup } = await renderSlides(file);
  const out: Blob[] = [];
  try {
    for (let i = 0; i < els.length; i++) {
      const c = await elementToCanvas(els[i], 2);
      out.push(await new Promise<Blob>((r) => c.toBlob((b) => r(b!), type, 0.92)));
      onProgress?.(i + 1, els.length);
    }
  } finally {
    cleanup();
  }
  return out;
}

export const DOC_TO_PDF_EXT = ["docx", "doc", "odt", "rtf", "xlsx", "xls", "xlsm", "ods", "csv", "tsv", "pptx", "html", "htm", "md", "markdown", "txt"];

/** Convert an office / text document into PDF bytes. */
export async function documentToPdf(file: File, onProgress?: (msg: string) => void): Promise<Uint8Array> {
  const ext = extOf(file.name);
  if (ext === "docx") return htmlToPdf(await docxToHtml(file), { onProgress });
  if (ext === "pptx") return pptxToPdf(file, (d, t) => onProgress?.(`Slide ${d} of ${t}`));
  if (["xlsx", "xls", "xlsm", "ods", "csv", "tsv"].includes(ext))
    return htmlToPdf(await sheetToHtml(file), { landscape: true, margin: 36, css: "table{font-size:12px}", onProgress });
  if (ext === "odt" || ext === "rtf" || ext === "doc") {
    const { loadDocumentHtml } = await import("./docLoad");
    return htmlToPdf(await loadDocumentHtml(file), { onProgress });
  }
  const { html, css } = await textFileToHtml(file);
  return htmlToPdf(html, { css, onProgress });
}
