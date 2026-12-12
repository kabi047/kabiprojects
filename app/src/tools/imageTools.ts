import type { ToolDef } from "./types";
import { encodeCanvas, imageOutName, keepFormat, out, scaleCanvas, stem, txt, u8 } from "./helpers";
import { ALL_IMAGE_EXT, HEIC_EXT, RAW_EXT, decodeImage, stripMetadata } from "../engines/imageDecode";
import { formatBytes } from "../utils";

const IMAGES = "image/*," + ALL_IMAGE_EXT.map((e) => "." + e).join(",");
const FORMATS: [string, string][] = [["jpg", "JPG"], ["png", "PNG"], ["webp", "WebP"], ["bmp", "BMP"], ["ico", "ICO (icon)"]];

async function eachImage(files: File[], ctx: { progress: (m: string, r?: number) => void }, fn: (c: HTMLCanvasElement, f: File) => Promise<{ name: string; blob: Blob }>) {
  const res = [];
  for (const [i, f] of files.entries()) {
    ctx.progress(`${f.name}`, i / files.length);
    res.push(await fn(await decodeImage(f), f));
  }
  return res;
}

export const IMAGE_TOOLS: ToolDef[] = [
  {
    id: "compress-image",
    title: "Compress images",
    desc: "Shrink JPG, PNG, WebP and HEIC photos for sharing.",
    cat: "image",
    icon: "⇲",
    accept: IMAGES,
    multiple: true,
    keywords: "reduce size smaller optimize photo",
    options: [
      { key: "quality", label: "Quality", type: "range", default: 0.7, min: 0.1, max: 0.95, step: 0.05, fmt: (v) => Math.round(v * 100) + "%" },
      { key: "max", label: "Longest side", type: "select", default: "2048", choices: [["0", "Keep size"], ["3840", "3840 px (4K)"], ["2048", "2048 px"], ["1280", "1280 px"], ["800", "800 px"]] },
      { key: "fmt", label: "Save as", type: "select", default: "jpg", choices: [["keep", "Same format"], ["jpg", "JPG"], ["webp", "WebP (smallest)"]] },
    ],
    async run(files, o, ctx) {
      let before = 0, after = 0;
      const res = await eachImage(files, ctx, async (c, f) => {
        const m = +o.max;
        if (m && Math.max(c.width, c.height) > m) {
          const k = m / Math.max(c.width, c.height);
          c = scaleCanvas(c, c.width * k, c.height * k);
        }
        const fmt = o.fmt === "keep" ? keepFormat(f) : o.fmt;
        let blob = await encodeCanvas(c, fmt, +o.quality);
        if (blob.size >= f.size && fmt === keepFormat(f)) blob = f;
        before += f.size;
        after += blob.size;
        return out(imageOutName(f, fmt, "-compressed"), blob);
      });
      return { files: res, note: `${formatBytes(before)} → ${formatBytes(after)} (${Math.max(0, Math.round((1 - after / before) * 100))}% smaller)` };
    },
  },
  {
    id: "resize-image",
    title: "Resize images",
    desc: "By percentage or exact pixels, keeping the proportions.",
    cat: "image",
    icon: "⤡",
    accept: IMAGES,
    multiple: true,
    keywords: "scale dimensions pixels",
    options: [
      { key: "mode", label: "Resize by", type: "select", default: "percent", choices: [["percent", "Percentage"], ["pixels", "Pixels"]] },
      { key: "percent", label: "Size", type: "range", default: 50, min: 5, max: 200, fmt: (v) => v + "%", show: (o) => o.mode === "percent" },
      { key: "w", label: "Width (px, 0 = auto)", type: "number", default: 1080, min: 0, show: (o) => o.mode === "pixels" },
      { key: "h", label: "Height (px, 0 = auto)", type: "number", default: 0, min: 0, show: (o) => o.mode === "pixels" },
      { key: "fmt", label: "Save as", type: "select", default: "keep", choices: [["keep", "Same format"], ...FORMATS.slice(0, 3)] },
    ],
    async run(files, o, ctx) {
      return {
        files: await eachImage(files, ctx, async (c, f) => {
          let w: number, h: number;
          if (o.mode === "percent") [w, h] = [(c.width * o.percent) / 100, (c.height * o.percent) / 100];
          else {
            w = +o.w;
            h = +o.h;
            if (!w && !h) throw new Error("Enter a width or a height.");
            if (!w) w = (c.width * h) / c.height;
            if (!h) h = (c.height * w) / c.width;
          }
          const fmt = o.fmt === "keep" ? keepFormat(f) : o.fmt;
          return out(imageOutName(f, fmt, `-${Math.round(w)}x${Math.round(h)}`), await encodeCanvas(scaleCanvas(c, w, h), fmt, 0.9));
        }),
      };
    },
  },
  {
    id: "convert-image",
    title: "Convert images",
    desc: "Between JPG, PNG, WebP, BMP, ICO — from HEIC, RAW, TIFF, PSD, SVG, GIF too.",
    cat: "image",
    icon: "⇄",
    accept: IMAGES,
    multiple: true,
    keywords: "jpg png webp heic raw tiff psd bmp ico format",
    options: [
      { key: "fmt", label: "Convert to", type: "select", default: "jpg", choices: FORMATS },
      { key: "quality", label: "Quality", type: "range", default: 0.9, min: 0.3, max: 1, step: 0.05, fmt: (v) => Math.round(v * 100) + "%", show: (o) => o.fmt === "jpg" || o.fmt === "webp" },
    ],
    async run(files, o, ctx) {
      return { files: await eachImage(files, ctx, async (c, f) => out(imageOutName(f, o.fmt), await encodeCanvas(c, o.fmt, +o.quality))) };
    },
  },
  {
    id: "heic-to-jpg",
    title: "HEIC to JPG",
    desc: "Open iPhone photos anywhere.",
    cat: "image",
    icon: "",
    accept: HEIC_EXT.map((e) => "." + e).join(",") + ",image/heic,image/heif",
    multiple: true,
    keywords: "iphone apple heif",
    async run(files, _o, ctx) {
      return { files: await eachImage(files, ctx, async (c, f) => out(imageOutName(f, "jpg"), await encodeCanvas(c, "jpg", 0.92))) };
    },
  },
  {
    id: "raw-to-jpg",
    title: "RAW to JPG",
    desc: "Camera RAW (CR2, CR3, NEF, ARW, DNG, RAF, ORF…) to JPG.",
    cat: "image",
    icon: "◉",
    accept: RAW_EXT.map((e) => "." + e).join(","),
    multiple: true,
    keywords: "canon nikon sony dng camera",
    async run(files, _o, ctx) {
      return {
        files: await eachImage(files, ctx, async (c, f) => out(imageOutName(f, "jpg"), await encodeCanvas(c, "jpg", 0.92))),
        note: "Uses the full-size preview your camera stores inside the RAW file.",
      };
    },
  },
  {
    id: "rotate-image",
    title: "Rotate & flip images",
    desc: "Fix sideways photos in bulk.",
    cat: "image",
    icon: "⟳",
    accept: IMAGES,
    multiple: true,
    options: [
      { key: "angle", label: "Rotate", type: "select", default: "90", choices: [["0", "Don't rotate"], ["90", "90° clockwise"], ["-90", "90° counter-clockwise"], ["180", "180°"]] },
      { key: "flip", label: "Flip", type: "select", default: "none", choices: [["none", "No flip"], ["h", "Mirror horizontally"], ["v", "Flip vertically"]] },
    ],
    async run(files, o, ctx) {
      return {
        files: await eachImage(files, ctx, async (c, f) => {
          const a = ((+o.angle % 360) + 360) % 360;
          const t = document.createElement("canvas");
          [t.width, t.height] = a === 90 || a === 270 ? [c.height, c.width] : [c.width, c.height];
          const x = t.getContext("2d")!;
          x.translate(t.width / 2, t.height / 2);
          x.rotate((a * Math.PI) / 180);
          x.scale(o.flip === "h" ? -1 : 1, o.flip === "v" ? -1 : 1);
          x.drawImage(c, -c.width / 2, -c.height / 2);
          const fmt = keepFormat(f);
          return out(imageOutName(f, fmt, "-rotated"), await encodeCanvas(t, fmt, 0.92));
        }),
      };
    },
  },
  {
    id: "watermark-image",
    title: "Watermark images",
    desc: "Add your name, logo text or © to photos.",
    cat: "image",
    icon: "≋",
    accept: IMAGES,
    multiple: true,
    keywords: "copyright logo stamp",
    options: [
      { key: "text", label: "Text", type: "text", default: "© My Name" },
      { key: "position", label: "Position", type: "select", default: "br", choices: [["br", "Bottom right"], ["bl", "Bottom left"], ["c", "Centre"], ["tile", "Tiled"]] },
      { key: "size", label: "Size (% of width)", type: "range", default: 4, min: 1, max: 20, fmt: (v) => v + "%" },
      { key: "color", label: "Colour", type: "color", default: "#ffffff" },
      { key: "opacity", label: "Opacity", type: "range", default: 0.6, min: 0.1, max: 1, step: 0.05, fmt: (v) => Math.round(v * 100) + "%" },
    ],
    async run(files, o, ctx) {
      return {
        files: await eachImage(files, ctx, async (c, f) => {
          const x = c.getContext("2d")!;
          const px = Math.max(10, (c.width * o.size) / 100);
          x.font = `bold ${px}px system-ui, sans-serif`;
          x.globalAlpha = +o.opacity;
          x.fillStyle = o.color;
          x.shadowColor = "rgba(0,0,0,.5)";
          x.shadowBlur = px / 6;
          const w = x.measureText(o.text).width;
          const m = px * 0.8;
          if (o.position === "tile") {
            x.save();
            x.rotate(-Math.PI / 6);
            for (let y = -c.height; y < c.height * 2; y += px * 4) for (let xx = -c.width; xx < c.width * 2; xx += w + px * 3) x.fillText(o.text, xx, y);
            x.restore();
          } else if (o.position === "c") {
            x.textAlign = "center";
            x.fillText(o.text, c.width / 2, c.height / 2);
          } else x.fillText(o.text, o.position === "br" ? c.width - w - m : m, c.height - m);
          const fmt = keepFormat(f);
          return out(imageOutName(f, fmt, "-watermarked"), await encodeCanvas(c, fmt, 0.92));
        }),
      };
    },
  },
  {
    id: "strip-metadata",
    title: "Remove photo location & metadata",
    desc: "Delete GPS location, camera details and dates before sharing.",
    cat: "image",
    icon: "⌖",
    accept: IMAGES,
    multiple: true,
    keywords: "exif gps privacy location remove",
    async run(files, _o, ctx) {
      const res = [];
      for (const f of files) {
        ctx.progress(f.name);
        const clean = stripMetadata(await u8(f));
        if (clean) res.push(out(f.name.replace(/(\.[^.]+)?$/, "-clean$1"), new Blob([clean], { type: f.type || "image/jpeg" })));
        else res.push(out(imageOutName(f, "png", "-clean"), await encodeCanvas(await decodeImage(f), "png")));
      }
      return { files: res, note: "JPG and PNG files are cleaned without any loss of quality; other formats are re-saved as PNG." };
    },
  },
  {
    id: "edit-image",
    title: "Photo editor",
    desc: "Crop, filters, brightness, draw and add text.",
    cat: "image",
    icon: "✎",
    accept: IMAGES,
    editor: { kind: "image" },
    keywords: "crop filter brightness contrast draw",
  },
  {
    id: "ocr-image",
    title: "Image to text (OCR)",
    desc: "Copy the text out of photos, screenshots and scans.",
    cat: "image",
    icon: "🔍",
    accept: IMAGES,
    multiple: true,
    camera: true,
    keywords: "recognize read extract text screenshot",
    async run(files, _o, ctx) {
      const { ocrCanvas } = await import("../engines/ocr");
      const texts = [];
      for (const [i, f] of files.entries()) {
        ctx.progress(`Reading ${f.name} (first run loads the text engine)`, i / files.length);
        texts.push((await ocrCanvas(await decodeImage(f))).text.trim());
      }
      const all = texts.join("\n\n—\n\n");
      return { files: [txt(`${files.length === 1 ? stem(files[0]) : "ocr"}.txt`, all)], view: { kind: "text", text: all || "(No text recognised)" } };
    },
  },
];
