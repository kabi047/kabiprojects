import { baseName, canvasToBlob, extOf } from "../utils";
import type { Output } from "./types";

export const u8 = async (f: Blob) => new Uint8Array(await f.arrayBuffer());
export const stem = (f: File | string) => baseName(typeof f === "string" ? f : f.name);
export const pdf = (name: string, bytes: Uint8Array): Output => ({ name, blob: new Blob([bytes], { type: "application/pdf" }) });
export const out = (name: string, blob: Blob): Output => ({ name, blob });
export const txt = (name: string, text: string, type = "text/plain;charset=utf-8"): Output => ({ name, blob: new Blob([text], { type }) });

export const IMG_TYPES: Record<string, { mime: string; ext: string }> = {
  jpg: { mime: "image/jpeg", ext: "jpg" },
  png: { mime: "image/png", ext: "png" },
  webp: { mime: "image/webp", ext: "webp" },
};

/** Encode a canvas in any supported output format (incl. BMP and ICO, which browsers can't encode natively). */
export async function encodeCanvas(c: HTMLCanvasElement, fmt: string, quality = 0.9): Promise<Blob> {
  if (fmt === "bmp") return canvasToBmp(c);
  if (fmt === "ico") return canvasToIco(c);
  const t = IMG_TYPES[fmt] ?? IMG_TYPES.png;
  if (t.mime === "image/jpeg") {
    // JPEG has no transparency: paint on white instead of black.
    const w = document.createElement("canvas");
    w.width = c.width;
    w.height = c.height;
    const ctx = w.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w.width, w.height);
    ctx.drawImage(c, 0, 0);
    c = w;
  }
  return canvasToBlob(c, t.mime, quality);
}

function canvasToBmp(c: HTMLCanvasElement) {
  const { width: w, height: h } = c;
  const data = c.getContext("2d")!.getImageData(0, 0, w, h).data;
  const row = Math.ceil((w * 3) / 4) * 4;
  const buf = new ArrayBuffer(54 + row * h);
  const v = new DataView(buf);
  v.setUint16(0, 0x424d);
  v.setUint32(2, buf.byteLength, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, w, true);
  v.setInt32(22, h, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  v.setUint32(34, row * h, true);
  const bytes = new Uint8Array(buf);
  for (let y = 0; y < h; y++) {
    const dst = 54 + (h - 1 - y) * row;
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const a = data[s + 3] / 255;
      bytes[dst + x * 3] = data[s + 2] * a + 255 * (1 - a);
      bytes[dst + x * 3 + 1] = data[s + 1] * a + 255 * (1 - a);
      bytes[dst + x * 3 + 2] = data[s] * a + 255 * (1 - a);
    }
  }
  return new Blob([buf], { type: "image/bmp" });
}

async function canvasToIco(c: HTMLCanvasElement) {
  const sizes = [16, 32, 48, 64, 128, 256];
  const pngs: Uint8Array[] = [];
  for (const s of sizes) {
    const t = document.createElement("canvas");
    t.width = t.height = s;
    const k = Math.min(s / c.width, s / c.height);
    const ctx = t.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(c, (s - c.width * k) / 2, (s - c.height * k) / 2, c.width * k, c.height * k);
    pngs.push(await u8(await canvasToBlob(t, "image/png")));
  }
  const head = new DataView(new ArrayBuffer(6 + 16 * sizes.length));
  head.setUint16(2, 1, true);
  head.setUint16(4, sizes.length, true);
  let offset = head.byteLength;
  sizes.forEach((s, i) => {
    const e = 6 + i * 16;
    head.setUint8(e, s === 256 ? 0 : s);
    head.setUint8(e + 1, s === 256 ? 0 : s);
    head.setUint16(e + 4, 1, true);
    head.setUint16(e + 6, 32, true);
    head.setUint32(e + 8, pngs[i].length, true);
    head.setUint32(e + 12, offset, true);
    offset += pngs[i].length;
  });
  return new Blob([head.buffer, ...pngs], { type: "image/x-icon" });
}

export function scaleCanvas(c: HTMLCanvasElement, w: number, h: number) {
  w = Math.max(1, Math.round(w));
  h = Math.max(1, Math.round(h));
  if (w === c.width && h === c.height) return c;
  // Step down in halves for smoother large reductions.
  let src = c;
  while (src.width / 2 > w && src.height / 2 > h) {
    const half = document.createElement("canvas");
    half.width = Math.round(src.width / 2);
    half.height = Math.round(src.height / 2);
    half.getContext("2d")!.drawImage(src, 0, 0, half.width, half.height);
    src = half;
  }
  const t = document.createElement("canvas");
  t.width = w;
  t.height = h;
  const ctx = t.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, w, h);
  return t;
}

/** Parse "90", "1:30", "01:02:03.5" into seconds. */
export function parseTime(s: string): number {
  const t = String(s).trim();
  if (!t) return 0;
  const parts = t.split(":").map(Number);
  if (parts.some((n) => isNaN(n))) throw new Error(`“${s}” isn't a time. Use seconds (90) or mm:ss (1:30).`);
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

export function imageOutName(f: File, fmt: string, suffix = "") {
  return `${stem(f)}${suffix}.${fmt === "jpg" ? "jpg" : fmt}`;
}

export function keepFormat(f: File) {
  const e = extOf(f.name);
  return e === "jpeg" || e === "jfif" ? "jpg" : ["png", "webp", "jpg"].includes(e) ? e : "jpg";
}
