import { saveFile } from "./platform";

/** Save a file: native Save dialog on Windows, Documents folder on Android, download on the web. */
export function downloadBlob(blob: Blob, filename: string) {
  return saveFile(blob, filename);
}

export function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
}

export function baseName(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(0, i) : name;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[u]}`;
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode image"))), type, quality),
  );
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("This image format can't be decoded on this device"));
    img.src = src;
  });
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Render HTML to a real PDF file and save it (works offline in every shell — no print dialog). */
export async function printHtml(title: string, bodyHtml: string, extraCss = "", landscape = false) {
  const { htmlToPdf } = await import("./renderPdf");
  const bytes = await htmlToPdf(bodyHtml, { css: extraCss, landscape });
  await saveFile(new Blob([bytes], { type: "application/pdf" }), `${title.replace(/\.[a-z0-9]+$/i, "")}.pdf`);
}
