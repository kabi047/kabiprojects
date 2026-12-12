import { extOf, loadImage } from "../utils";

/** Camera RAW formats. We decode the full-size JPEG preview every camera embeds in its RAW files. */
export const RAW_EXT = [
  "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "dng", "orf", "rw2", "raf", "pef", "srw",
  "x3f", "3fr", "iiq", "rwl", "kdc", "dcr", "mrw", "erf", "mef", "mos", "raw",
];
export const HEIC_EXT = ["heic", "heif"];
export const TIFF_EXT = ["tif", "tiff"];
export const PSD_EXT = ["psd", "psb"];
export const NATIVE_IMAGE_EXT = ["png", "jpg", "jpeg", "jfif", "webp", "gif", "bmp", "svg", "ico", "avif", "apng"];
export const ALL_IMAGE_EXT = [...NATIVE_IMAGE_EXT, ...RAW_EXT, ...HEIC_EXT, ...TIFF_EXT, ...PSD_EXT];

export function isImageFile(f: File) {
  return ALL_IMAGE_EXT.includes(extOf(f.name)) || f.type.startsWith("image/");
}

function canvasFrom(src: CanvasImageSource, w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.drawImage(src, 0, 0, w, h);
  return c;
}

async function fromBlob(blob: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    return canvasFrom(img, img.naturalWidth || 1024, img.naturalHeight || 768);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Walk JPEG markers properly so thumbnails nested inside EXIF don't confuse us. Returns end offset or -1. */
function jpegEnd(b: Uint8Array, start: number): number {
  let i = start + 2;
  while (i + 4 < b.length) {
    if (b[i] !== 0xff) return -1;
    const m = b[i + 1];
    if (m === 0xd9) return i + 2;
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2) return -1;
    if (m === 0xda) {
      // Entropy-coded data: scan to the real EOI (FF D9), skipping stuffed bytes and restart markers.
      let j = i + 2 + len;
      while (j + 1 < b.length) {
        if (b[j] === 0xff) {
          const n = b[j + 1];
          if (n === 0xd9) return j + 2;
          if (n === 0x00 || (n >= 0xd0 && n <= 0xd7) || n === 0xff) {
            j += n === 0xff ? 1 : 2;
            continue;
          }
          if (n === 0xda || (n >= 0xc0 && n <= 0xfe)) {
            // progressive JPEG: another segment
            i = j;
            break;
          }
        }
        j++;
      }
      if (j + 1 >= b.length) return -1;
      continue;
    }
    i += 2 + len;
  }
  return -1;
}

export function extractLargestJpeg(bytes: Uint8Array): Uint8Array | null {
  let best: [number, number] | null = null;
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      const end = jpegEnd(bytes, i);
      if (end > i && (!best || end - i > best[1] - best[0])) best = [i, end];
      if (end > i) i = end - 1;
    }
  }
  return best && best[1] - best[0] > 4096 ? bytes.subarray(best[0], best[1]) : null;
}

/** Decode almost any image file into a canvas. */
export async function decodeImage(file: File): Promise<HTMLCanvasElement> {
  const ext = extOf(file.name);
  if (HEIC_EXT.includes(ext) || /heic|heif/.test(file.type)) {
    try {
      return await fromBlob(file); // Safari and some Android WebViews decode HEIC natively
    } catch {
      const heic2any = (await import("heic2any")).default;
      const out = await heic2any({ blob: file, toType: "image/png" });
      return fromBlob(Array.isArray(out) ? out[0] : out);
    }
  }
  if (TIFF_EXT.includes(ext)) {
    const UTIF: any = (await import("utif")).default ?? (await import("utif"));
    const buf = await file.arrayBuffer();
    const ifds = UTIF.decode(buf);
    const page = ifds.find((d: any) => d.t256) ?? ifds[0];
    UTIF.decodeImage(buf, page);
    const rgba = UTIF.toRGBA8(page);
    const c = document.createElement("canvas");
    c.width = page.width;
    c.height = page.height;
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), page.width, page.height), 0, 0);
    return c;
  }
  if (PSD_EXT.includes(ext)) {
    const { readPsd } = await import("ag-psd");
    const psd = readPsd(await file.arrayBuffer(), { skipLayerImageData: true, skipThumbnail: true });
    if (!psd.canvas) throw new Error("This PSD has no saved composite image (re-save it with “Maximize compatibility”).");
    return psd.canvas as HTMLCanvasElement;
  }
  if (RAW_EXT.includes(ext)) {
    const jpg = extractLargestJpeg(new Uint8Array(await file.arrayBuffer()));
    if (!jpg) throw new Error("No viewable image found in this RAW file.");
    return fromBlob(new Blob([jpg], { type: "image/jpeg" }));
  }
  return fromBlob(file);
}

/** Decode to a JPG/PNG Blob (for PDF embedding or conversion of exotic formats). */
export async function decodeToBlob(file: File, type = "image/png", quality = 0.92): Promise<Blob> {
  const ext = extOf(file.name);
  if (["jpg", "jpeg", "png"].includes(ext)) return file;
  const c = await decodeImage(file);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("encode failed"))), type, quality));
}

/** EXIF orientation of a JPEG (1 = upright, 0 = unknown / not a JPEG). */
export function jpegOrientation(b: Uint8Array): number {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 0;
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    const len = (b[i + 2] << 8) | b[i + 3];
    if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78) {
      const t = i + 10; // TIFF header
      const le = b[t] === 0x49;
      const u16 = (o: number) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o: number) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 2 ** 24 : b[o] * 2 ** 24 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]));
      const ifd = t + u32(t + 4);
      const n = u16(ifd);
      for (let k = 0; k < n; k++) {
        const e = ifd + 2 + k * 12;
        if (u16(e) === 0x0112) return u16(e + 8);
      }
      return 1;
    }
    if (marker === 0xda) break;
    i += 2 + len;
  }
  return 1;
}

/**
 * Get a JPEG/PNG blob that pdf-lib can embed, upright (EXIF rotation applied),
 * without re-encoding when the original can be used as-is.
 */
export async function pdfReadyImage(file: File): Promise<Blob> {
  const ext = extOf(file.name);
  const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  if ((ext === "jpg" || ext === "jpeg" || ext === "jfif") && jpegOrientation(head) <= 1) return file;
  if (ext === "png") return file;
  const c = await decodeImage(file);
  const transparent = ["png", "gif", "svg", "webp", "ico", "bmp", "psd", "psb", "avif"].includes(ext);
  return new Promise((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error("encode failed"))), transparent ? "image/png" : "image/jpeg", 0.92),
  );
}

/** Remove EXIF/GPS/comments from JPEG and text/EXIF chunks from PNG without re-encoding. */
export function stripMetadata(b: Uint8Array): Uint8Array | null {
  if (b[0] === 0xff && b[1] === 0xd8) {
    const parts: Uint8Array[] = [b.subarray(0, 2)];
    let i = 2;
    while (i + 4 <= b.length && b[i] === 0xff) {
      const marker = b[i + 1];
      if (marker === 0xda) {
        parts.push(b.subarray(i));
        break;
      }
      const len = (b[i + 2] << 8) | b[i + 3];
      // keep APP0 (JFIF), APP2 (ICC colour profile), APP14 (Adobe colour transform); drop other APPn + COM
      const isApp = marker >= 0xe0 && marker <= 0xef;
      const drop = (isApp && marker !== 0xe0 && marker !== 0xe2 && marker !== 0xee) || marker === 0xfe;
      if (!drop) parts.push(b.subarray(i, i + 2 + len));
      i += 2 + len;
    }
    return concat(parts);
  }
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const parts: Uint8Array[] = [b.subarray(0, 8)];
    let i = 8;
    while (i + 12 <= b.length) {
      const len = ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
      const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
      if (!["tEXt", "iTXt", "zTXt", "eXIf", "tIME"].includes(type)) parts.push(b.subarray(i, i + 12 + len));
      i += 12 + len;
      if (type === "IEND") break;
    }
    return concat(parts);
  }
  return null;
}

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, (o += p.length) - p.length);
  return out;
}
