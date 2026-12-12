import { PDFDocument } from "pdf-lib";
import type { ToolDef } from "./types";
import { pdf, stem, txt, u8, out, encodeCanvas } from "./helpers";
import { extOf, formatBytes } from "../utils";
import { loadPdfJs, rasterCompress, renderPageToCanvas } from "../pdfTools";
import {
  cropPdf, diffLines, findTextBoxes, flattenForms, imageToPdfPage, loadLib, pageNumbers, parseRanges, pdfText, pdfToDocx,
  pdfToPptx, pdfToXlsx, pickPages, rasterize, rotateAll, setMetadata, watermark, EMAIL_RE, PHONE_RE,
} from "../engines/pdfOps";
import { ALL_IMAGE_EXT, decodeImage, pdfReadyImage } from "../engines/imageDecode";
import { DOC_TO_PDF_EXT, documentToPdf, docxToText } from "../engines/convert";

const PDF = ".pdf,application/pdf";
const IMAGES = "image/*," + ALL_IMAGE_EXT.map((e) => "." + e).join(",");
const isPdf = (f: File) => extOf(f.name) === "pdf" || f.type === "application/pdf";

async function lossless(bytes: Uint8Array) {
  const { optimizePdf } = await import("../engines/qpdf");
  try {
    return await optimizePdf(bytes);
  } catch {
    const doc = await loadLib(bytes);
    return doc.save({ useObjectStreams: true });
  }
}

/** Render an image through a "scanned document" look: grayscale + stretched contrast. */
function enhanceScan(c: HTMLCanvasElement, mode: string) {
  if (mode === "none") return c;
  const ctx = c.getContext("2d")!;
  const d = ctx.getImageData(0, 0, c.width, c.height);
  const g = new Float32Array(c.width * c.height);
  const hist = new Uint32Array(256);
  for (let i = 0, k = 0; i < d.data.length; i += 4, k++) {
    g[k] = 0.299 * d.data[i] + 0.587 * d.data[i + 1] + 0.114 * d.data[i + 2];
    hist[g[k] | 0]++;
  }
  // stretch between the 2nd and 92nd percentile so paper turns white and ink turns dark
  const pct = (p: number) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) if ((acc += hist[v]) >= g.length * p) return v;
    return 255;
  };
  const lo = pct(0.02), hi = Math.max(lo + 1, pct(0.92));
  for (let i = 0, k = 0; i < d.data.length; i += 4, k++) {
    let v = ((g[k] - lo) / (hi - lo)) * 255;
    if (mode === "bw") v = v > 160 ? 255 : 0;
    v = Math.max(0, Math.min(255, v));
    if (mode === "color") {
      const s = 255 / Math.max(1, hi - lo);
      d.data[i] = Math.max(0, Math.min(255, (d.data[i] - lo) * s));
      d.data[i + 1] = Math.max(0, Math.min(255, (d.data[i + 1] - lo) * s));
      d.data[i + 2] = Math.max(0, Math.min(255, (d.data[i + 2] - lo) * s));
    } else d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
  }
  ctx.putImageData(d, 0, 0);
  return c;
}

export const PDF_TOOLS: ToolDef[] = [
  // ---------------- Organize ----------------
  {
    id: "merge-pdf",
    title: "Merge PDF",
    desc: "Combine PDFs and images into one PDF, in the order you want.",
    cat: "organize",
    icon: "⊕",
    accept: PDF + "," + IMAGES,
    multiple: true,
    reorder: true,
    min: 2,
    keywords: "combine join append",
    async run(files, _o, ctx) {
      const doc = await PDFDocument.create();
      for (const [i, f] of files.entries()) {
        ctx.progress(`Adding ${f.name}`, i / files.length);
        if (isPdf(f)) {
          const src = await loadLib(f);
          for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p);
        } else await imageToPdfPage(doc, await pdfReadyImage(f), "a4", 0);
      }
      return { files: [pdf(`${stem(files[0])}-merged.pdf`, await doc.save({ useObjectStreams: true }))] };
    },
  },
  {
    id: "split-pdf",
    title: "Split PDF",
    desc: "Split into single pages, every N pages, or custom ranges.",
    cat: "organize",
    icon: "✂",
    accept: PDF,
    keywords: "separate divide",
    options: [
      { key: "mode", label: "Split", type: "select", default: "each", choices: [["each", "Every page into its own PDF"], ["every", "Every N pages"], ["ranges", "Custom ranges (one PDF per range)"]] },
      { key: "n", label: "Pages per file", type: "number", default: 2, min: 1, show: (o) => o.mode === "every" },
      { key: "ranges", label: "Ranges", type: "text", default: "1-3, 4-6", placeholder: "e.g. 1-3, 5, 8-", show: (o) => o.mode === "ranges" },
    ],
    async run([f], o, ctx) {
      const src = await loadLib(f);
      const n = src.getPageCount();
      let groups: number[][];
      if (o.mode === "each") groups = Array.from({ length: n }, (_, i) => [i]);
      else if (o.mode === "every") {
        const k = Math.max(1, +o.n || 1);
        groups = [];
        for (let i = 0; i < n; i += k) groups.push(Array.from({ length: Math.min(k, n - i) }, (_, j) => i + j));
      } else groups = parseRanges(o.ranges, n);
      const files = [];
      for (const [i, g] of groups.entries()) {
        ctx.progress(`Part ${i + 1} of ${groups.length}`, i / groups.length);
        const part = await pickPages(src, g);
        const label = g.length === 1 ? `page-${g[0] + 1}` : `pages-${g[0] + 1}-${g[g.length - 1] + 1}`;
        files.push(pdf(`${stem(f)}-${label}.pdf`, part));
      }
      return { files };
    },
  },
  {
    id: "remove-pages",
    title: "Remove pages",
    desc: "Delete the pages you don't need.",
    cat: "organize",
    icon: "🗑",
    accept: PDF,
    keywords: "delete",
    options: [{ key: "pages", label: "Pages to remove", type: "text", default: "", placeholder: "e.g. 2, 5-7" }],
    async run([f], o) {
      const src = await loadLib(f);
      const drop = new Set(parseRanges(o.pages, src.getPageCount()).flat());
      const keep = src.getPageIndices().filter((i) => !drop.has(i));
      if (!keep.length) throw new Error("That would remove every page.");
      const doc = await pickPages(src, keep);
      return { files: [pdf(`${stem(f)}-edited.pdf`, doc)], note: `Removed ${drop.size} page(s).` };
    },
  },
  {
    id: "extract-pages",
    title: "Extract pages",
    desc: "Copy selected pages into a new PDF.",
    cat: "organize",
    icon: "⇱",
    accept: PDF,
    options: [{ key: "pages", label: "Pages to keep", type: "text", default: "1", placeholder: "e.g. 1-3, 7" }],
    async run([f], o) {
      const src = await loadLib(f);
      const bytes = await pickPages(src, parseRanges(o.pages, src.getPageCount()).flat());
      return { files: [pdf(`${stem(f)}-extract.pdf`, bytes)] };
    },
  },
  {
    id: "organize-pdf",
    title: "Organize PDF",
    desc: "Drag pages into order, rotate, delete and insert pages visually.",
    cat: "organize",
    icon: "▤",
    accept: PDF,
    editor: { kind: "pdf" },
    keywords: "reorder sort arrange insert",
  },
  {
    id: "rotate-pdf",
    title: "Rotate PDF",
    desc: "Rotate all, odd, even or chosen pages.",
    cat: "organize",
    icon: "⟳",
    accept: PDF,
    multiple: true,
    options: [
      { key: "angle", label: "Rotate", type: "select", default: "90", choices: [["90", "90° clockwise"], ["-90", "90° counter-clockwise"], ["180", "180°"]] },
      { key: "which", label: "Pages", type: "select", default: "all", choices: [["all", "All pages"], ["odd", "Odd pages"], ["even", "Even pages"], ["custom", "Custom…"]] },
      { key: "custom", label: "Which pages", type: "text", default: "1", placeholder: "e.g. 1, 3-4", show: (o) => o.which === "custom" },
    ],
    async run(files, o) {
      const res = [];
      for (const f of files) res.push(pdf(`${stem(f)}-rotated.pdf`, await rotateAll(await f.arrayBuffer(), +o.angle, o.which === "custom" ? o.custom : o.which)));
      return { files: res };
    },
  },

  // ---------------- Optimize ----------------
  {
    id: "compress-pdf",
    title: "Compress PDF",
    desc: "Make PDFs smaller while keeping the best quality possible.",
    cat: "optimize",
    icon: "⇲",
    accept: PDF,
    multiple: true,
    keywords: "reduce size shrink smaller",
    options: [
      {
        key: "level",
        label: "Compression",
        type: "select",
        default: "recommended",
        choices: [
          ["lossless", "Lossless – keeps text & quality, smaller structure"],
          ["recommended", "Recommended – good quality, much smaller"],
          ["extreme", "Extreme – smallest file, lower quality"],
        ],
      },
    ],
    async run(files, o, ctx) {
      const res = [];
      const notes = [];
      for (const f of files) {
        const bytes = await u8(f);
        ctx.progress(`Optimising ${f.name}`);
        let best = await lossless(bytes);
        if (o.level !== "lossless") {
          const [dpi, q] = o.level === "extreme" ? [85, 0.45] : [120, 0.65];
          const r = await rasterCompress(bytes, dpi, q, (d, t) => ctx.progress(`${f.name}: page ${d} of ${t}`, d / t));
          if (r.length < best.length) best = r;
        }
        if (best.length >= bytes.length) best = bytes;
        notes.push(`${f.name}: ${formatBytes(bytes.length)} → ${formatBytes(best.length)} (${Math.round((1 - best.length / bytes.length) * 100)}% smaller)`);
        res.push(pdf(`${stem(f)}-compressed.pdf`, best));
      }
      return {
        files: res,
        note: notes.join("\n") + (o.level !== "lossless" ? "\nRecommended/Extreme turn pages into images; text is no longer selectable. Use “OCR PDF” to make it searchable again." : ""),
      };
    },
  },
  {
    id: "repair-pdf",
    title: "Repair PDF",
    desc: "Fix damaged or corrupted PDFs that won't open.",
    cat: "optimize",
    icon: "🛠",
    accept: PDF,
    async run([f]) {
      const { repairPdf } = await import("../engines/qpdf");
      return { files: [pdf(`${stem(f)}-repaired.pdf`, await repairPdf(await u8(f)))] };
    },
  },
  {
    id: "ocr-pdf",
    title: "OCR PDF",
    desc: "Make scanned PDFs searchable and copyable (English).",
    cat: "optimize",
    icon: "🔍",
    accept: PDF + "," + IMAGES,
    multiple: true,
    keywords: "scan recognize text searchable",
    options: [{ key: "txt", label: "Also save the recognised text (.txt)", type: "checkbox", default: false }],
    async run(files, o, ctx) {
      const { addOcrPage, ocrCanvas } = await import("../engines/ocr");
      const res = [];
      for (const f of files) {
        const doc = await PDFDocument.create();
        const texts: string[] = [];
        if (isPdf(f)) {
          const js = await loadPdfJs(await u8(f));
          for (let i = 1; i <= js.numPages; i++) {
            ctx.progress(`${f.name}: reading page ${i} of ${js.numPages}`, (i - 1) / js.numPages);
            const page = await js.getPage(i);
            const vp = page.getViewport({ scale: 1 });
            const canvas = await renderPageToCanvas(js, i, 2.5);
            await addOcrPage(doc, canvas, vp.width, vp.height);
            if (o.txt) texts.push((await ocrCanvas(canvas)).text);
          }
        } else {
          ctx.progress(`Reading ${f.name}`);
          const c = await decodeImage(f);
          await addOcrPage(doc, c, c.width * 0.75, c.height * 0.75);
          if (o.txt) texts.push((await ocrCanvas(c)).text);
        }
        res.push(pdf(`${stem(f)}-ocr.pdf`, await doc.save({ useObjectStreams: true })));
        if (o.txt) res.push(txt(`${stem(f)}-ocr.txt`, texts.join("\n\n")));
      }
      return { files: res };
    },
  },

  // ---------------- Convert to PDF ----------------
  {
    id: "images-to-pdf",
    title: "JPG / images to PDF",
    desc: "JPG, PNG, HEIC, RAW, TIFF, WebP, PSD… into one PDF.",
    cat: "to-pdf",
    icon: "🖼",
    accept: IMAGES,
    multiple: true,
    reorder: true,
    camera: true,
    keywords: "jpg png heic photo picture",
    options: [
      { key: "size", label: "Page size", type: "select", default: "a4", choices: [["a4", "A4 (fit image on page)"], ["image", "Same as image"]] },
      { key: "margin", label: "Margin", type: "select", default: "0", choices: [["0", "None"], ["20", "Small"], ["40", "Large"]], show: (o) => o.size === "a4" },
      { key: "one", label: "Output", type: "select", default: "one", choices: [["one", "One PDF with all images"], ["each", "One PDF per image"]] },
    ],
    async run(files, o, ctx) {
      const res = [];
      let doc = await PDFDocument.create();
      for (const [i, f] of files.entries()) {
        ctx.progress(`Adding ${f.name}`, i / files.length);
        await imageToPdfPage(doc, await pdfReadyImage(f), o.size, +o.margin);
        if (o.one === "each") {
          res.push(pdf(`${stem(f)}.pdf`, await doc.save()));
          doc = await PDFDocument.create();
        }
      }
      if (o.one === "one") res.push(pdf(`${files.length === 1 ? stem(files[0]) : "images"}.pdf`, await doc.save()));
      return { files: res };
    },
  },
  {
    id: "scan-to-pdf",
    title: "Scan to PDF",
    desc: "Take photos of paper documents and turn them into a clean PDF.",
    cat: "to-pdf",
    icon: "📷",
    accept: "image/*",
    multiple: true,
    reorder: true,
    camera: true,
    keywords: "camera scanner document photo",
    options: [
      { key: "look", label: "Look", type: "select", default: "gray", choices: [["gray", "Document (grayscale, clean)"], ["bw", "Black & white"], ["color", "Colour (enhanced)"], ["none", "Original photo"]] },
      { key: "ocr", label: "Make text searchable (OCR)", type: "checkbox", default: false },
    ],
    async run(files, o, ctx) {
      const doc = await PDFDocument.create();
      const ocr = o.ocr ? await import("../engines/ocr") : null;
      for (const [i, f] of files.entries()) {
        ctx.progress(`Page ${i + 1} of ${files.length}`, i / files.length);
        let c = await decodeImage(f);
        if (Math.max(c.width, c.height) > 2600) {
          const { scaleCanvas } = await import("./helpers");
          const k = 2600 / Math.max(c.width, c.height);
          c = scaleCanvas(c, c.width * k, c.height * k);
        }
        c = enhanceScan(c, o.look);
        // fit to A4 at the photo's aspect ratio
        const landscape = c.width > c.height;
        const [pw, ph] = landscape ? [841.89, 595.28] : [595.28, 841.89];
        const k = Math.min(pw / c.width, ph / c.height);
        if (ocr) await ocr.addOcrPage(doc, c, c.width * k, c.height * k);
        else {
          const jpg = await encodeCanvas(c, "jpg", 0.8);
          const img = await doc.embedJpg(await u8(jpg));
          doc.addPage([c.width * k, c.height * k]).drawImage(img, { x: 0, y: 0, width: c.width * k, height: c.height * k });
        }
      }
      return { files: [pdf(`scan-${new Date().toISOString().slice(0, 10)}.pdf`, await doc.save({ useObjectStreams: true }))] };
    },
  },
  ...(
    [
      ["word-to-pdf", "Word to PDF", "DOCX, DOC, ODT and RTF documents to PDF.", "W", ".docx,.doc,.odt,.rtf", "doc docx office"],
      ["ppt-to-pdf", "PowerPoint to PDF", "PPTX slide decks to PDF.", "P", ".pptx", "slides presentation ppt"],
      ["excel-to-pdf", "Excel to PDF", "XLSX, XLS, ODS and CSV spreadsheets to PDF.", "X", ".xlsx,.xls,.xlsm,.ods,.csv,.tsv", "sheet spreadsheet"],
      ["html-to-pdf", "HTML to PDF", "Saved web pages (.html) to PDF.", "</>", ".html,.htm", "web page"],
      ["text-to-pdf", "Text & code to PDF", "TXT, Markdown and source code to PDF.", "T", ".txt,.md,.markdown,.json,.xml,.csv,.log,.js,.ts,.py,.java,.c,.cpp,.cs,.go,.rs,.php,.rb,.sh,.sql,.css,.yaml,.yml", "markdown code txt"],
    ] as const
  ).map(
    ([id, title, desc, icon, accept, keywords]): ToolDef => ({
      id,
      title,
      desc,
      cat: "to-pdf",
      icon,
      accept,
      multiple: true,
      keywords,
      async run(files, _o, ctx) {
        const res = [];
        for (const [i, f] of files.entries()) {
          ctx.progress(`Converting ${f.name}`, i / files.length);
          if (!DOC_TO_PDF_EXT.includes(extOf(f.name)) && id !== "text-to-pdf") throw new Error(`${f.name} isn't a supported file for ${title}.`);
          res.push(pdf(`${stem(f)}.pdf`, await documentToPdf(f, (m) => ctx.progress(`${f.name}: ${m}`))));
        }
        return { files: res };
      },
    }),
  ),

  // ---------------- Convert from PDF ----------------
  {
    id: "pdf-to-jpg",
    title: "PDF to JPG / PNG",
    desc: "Save every page (or chosen pages) as an image.",
    cat: "from-pdf",
    icon: "🖼",
    accept: PDF,
    keywords: "image picture png jpg export",
    options: [
      { key: "fmt", label: "Format", type: "select", default: "jpg", choices: [["jpg", "JPG"], ["png", "PNG"], ["webp", "WebP"]] },
      { key: "dpi", label: "Quality", type: "select", default: "150", choices: [["72", "Screen (72 dpi)"], ["150", "Normal (150 dpi)"], ["300", "High (300 dpi)"]] },
      { key: "pages", label: "Pages", type: "text", default: "", placeholder: "All pages (or e.g. 1-3)" },
    ],
    async run([f], o, ctx) {
      const js = await loadPdfJs(await u8(f));
      const pages = o.pages.trim() ? parseRanges(o.pages, js.numPages).flat() : Array.from({ length: js.numPages }, (_, i) => i);
      const res = [];
      for (const [k, i] of pages.entries()) {
        ctx.progress(`Page ${i + 1}`, k / pages.length);
        const c = await renderPageToCanvas(js, i + 1, +o.dpi / 72);
        res.push(out(`${stem(f)}-page-${i + 1}.${o.fmt}`, await encodeCanvas(c, o.fmt, 0.9)));
      }
      return { files: res };
    },
  },
  {
    id: "pdf-to-word",
    title: "PDF to Word",
    desc: "Turn a PDF into an editable DOCX document.",
    cat: "from-pdf",
    icon: "W",
    accept: PDF,
    keywords: "docx doc editable",
    options: [
      {
        key: "mode",
        label: "Mode",
        type: "select",
        default: "text",
        choices: [["text", "Editable text (headings & paragraphs)"], ["exact", "Exact look (each page as a picture)"]],
      },
    ],
    async run([f], o, ctx) {
      return { files: [out(`${stem(f)}.docx`, await pdfToDocx(await u8(f), o.mode, (m) => ctx.progress(m)))] };
    },
  },
  {
    id: "pdf-to-ppt",
    title: "PDF to PowerPoint",
    desc: "One slide per page (PPTX).",
    cat: "from-pdf",
    icon: "P",
    accept: PDF,
    keywords: "pptx slides",
    async run([f], _o, ctx) {
      return { files: [out(`${stem(f)}.pptx`, await pdfToPptx(await u8(f), (m) => ctx.progress(m)))] };
    },
  },
  {
    id: "pdf-to-excel",
    title: "PDF to Excel",
    desc: "Pull tables and text columns into a spreadsheet (XLSX).",
    cat: "from-pdf",
    icon: "X",
    accept: PDF,
    keywords: "xlsx table sheet",
    async run([f]) {
      return { files: [out(`${stem(f)}.xlsx`, await pdfToXlsx(await u8(f)))] };
    },
  },
  {
    id: "pdf-to-text",
    title: "PDF to text",
    desc: "Extract all text (use OCR PDF first for scans).",
    cat: "from-pdf",
    icon: "T",
    accept: PDF,
    multiple: true,
    keywords: "txt extract copy",
    async run(files) {
      const res = [];
      let first = "";
      for (const f of files) {
        const t = await pdfText(await u8(f));
        first ||= t;
        res.push(txt(`${stem(f)}.txt`, t));
      }
      return { files: res, view: { kind: "text", text: first.slice(0, 200_000) || "(No text found — this might be a scan. Try “OCR PDF”.)" } };
    },
  },

  // ---------------- Edit & sign ----------------
  { id: "edit-pdf", title: "Edit PDF", desc: "Add text, images, shapes, highlights, drawings and white-out.", cat: "edit", icon: "✎", accept: PDF, editor: { kind: "pdf" }, keywords: "annotate write text" },
  { id: "sign-pdf", title: "Sign PDF", desc: "Draw or type your signature and place it anywhere.", cat: "edit", icon: "✍", accept: PDF, editor: { kind: "pdf", tool: "signature" }, keywords: "signature esign" },
  {
    id: "watermark-pdf",
    title: "Add watermark",
    desc: "Stamp text or an image over your pages.",
    cat: "edit",
    icon: "≋",
    accept: PDF,
    multiple: true,
    keywords: "stamp confidential draft logo",
    options: [
      { key: "kind", label: "Watermark", type: "select", default: "text", choices: [["text", "Text"], ["image", "Image / logo"]] },
      { key: "text", label: "Text", type: "text", default: "CONFIDENTIAL", show: (o) => o.kind === "text" },
      { key: "image", label: "Image", type: "file", accept: "image/png,image/jpeg", show: (o) => o.kind === "image" },
      { key: "size", label: "Text size", type: "number", default: 48, min: 8, max: 200, show: (o) => o.kind === "text" },
      { key: "imageScale", label: "Image size (% of page width)", type: "range", default: 40, min: 5, max: 100, show: (o) => o.kind === "image", fmt: (v) => v + "%" },
      { key: "color", label: "Colour", type: "color", default: "#d0021b", show: (o) => o.kind === "text" },
      { key: "opacity", label: "Opacity", type: "range", default: 0.3, min: 0.05, max: 1, step: 0.05, fmt: (v) => Math.round(v * 100) + "%" },
      { key: "position", label: "Position", type: "select", default: "center", choices: [["center", "Centre"], ["tile", "Tiled (repeat)"], ["top", "Top"], ["bottom", "Bottom"]] },
      { key: "rotation", label: "Angle", type: "select", default: "45", choices: [["0", "0°"], ["45", "45°"], ["90", "90°"], ["-45", "-45°"]] },
    ],
    async run(files, o) {
      if (o.kind === "image" && !o.image) throw new Error("Choose an image for the watermark.");
      if (o.kind === "text" && !String(o.text).trim()) throw new Error("Type the watermark text.");
      const res = [];
      for (const f of files)
        res.push(
          pdf(
            `${stem(f)}-watermarked.pdf`,
            await watermark(await f.arrayBuffer(), {
              text: o.text,
              size: +o.size,
              color: o.color,
              opacity: +o.opacity,
              rotation: +o.rotation,
              position: o.position,
              image: o.kind === "image" ? o.image : undefined,
              imageScale: +o.imageScale / 100,
            }),
          ),
        );
      return { files: res };
    },
  },
  {
    id: "page-numbers",
    title: "Page numbers",
    desc: "Number your pages, with position and format you choose.",
    cat: "edit",
    icon: "#",
    accept: PDF,
    multiple: true,
    keywords: "numbering bates footer",
    options: [
      { key: "position", label: "Position", type: "select", default: "bottom-center", choices: [["bottom-center", "Bottom centre"], ["bottom-right", "Bottom right"], ["bottom-left", "Bottom left"], ["top-center", "Top centre"], ["top-right", "Top right"], ["top-left", "Top left"]] },
      { key: "format", label: "Format", type: "select", default: "{n}", choices: [["{n}", "1"], ["Page {n}", "Page 1"], ["Page {n} of {total}", "Page 1 of 10"], ["{n} / {total}", "1 / 10"]] },
      { key: "start", label: "First number", type: "number", default: 1, min: 0 },
      { key: "size", label: "Text size", type: "number", default: 11, min: 6, max: 40 },
      { key: "skipFirst", label: "Don't number the first page (cover)", type: "checkbox", default: false },
    ],
    async run(files, o) {
      const res = [];
      for (const f of files)
        res.push(pdf(`${stem(f)}-numbered.pdf`, await pageNumbers(await f.arrayBuffer(), { format: o.format, position: o.position, size: +o.size, start: +o.start, skipFirst: !!o.skipFirst, margin: 28 })));
      return { files: res };
    },
  },
  {
    id: "crop-pdf",
    title: "Crop PDF",
    desc: "Trim page margins (in millimetres).",
    cat: "edit",
    icon: "⌗",
    accept: PDF,
    options: [
      { key: "top", label: "Top (mm)", type: "number", default: 10, min: 0 },
      { key: "bottom", label: "Bottom (mm)", type: "number", default: 10, min: 0 },
      { key: "left", label: "Left (mm)", type: "number", default: 10, min: 0 },
      { key: "right", label: "Right (mm)", type: "number", default: 10, min: 0 },
    ],
    async run([f], o) {
      return { files: [pdf(`${stem(f)}-cropped.pdf`, await cropPdf(await f.arrayBuffer(), { top: +o.top, bottom: +o.bottom, left: +o.left, right: +o.right }))] };
    },
  },
  {
    id: "redact-pdf",
    title: "Redact PDF",
    desc: "Permanently black out words, emails or phone numbers.",
    cat: "edit",
    icon: "▇",
    accept: PDF,
    keywords: "blackout hide censor privacy",
    options: [
      { key: "words", label: "Words or phrases (comma separated)", type: "text", default: "", placeholder: "e.g. John Smith, 4111 1111" },
      { key: "emails", label: "All email addresses", type: "checkbox", default: false },
      { key: "phones", label: "All phone / long numbers", type: "checkbox", default: false },
      { key: "case", label: "Match upper/lower case exactly", type: "checkbox", default: false },
    ],
    async run([f], o, ctx) {
      const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const pats: RegExp[] = String(o.words)
        .split(",")
        .map((w: string) => w.trim())
        .filter(Boolean)
        .map((w: string) => new RegExp(esc(w), o.case ? "g" : "gi"));
      if (o.emails) pats.push(EMAIL_RE);
      if (o.phones) pats.push(PHONE_RE);
      if (!pats.length) throw new Error("Enter at least one word, or tick emails / phone numbers.");
      const bytes = await u8(f);
      ctx.progress("Searching…");
      const { boxes, count } = await findTextBoxes(bytes, pats);
      if (!count) throw new Error("Nothing matching was found in the text of this PDF. (Scanned pages have no text — use Edit PDF › White-out, then “Flatten”.)");
      const r = await rasterize(bytes, { dpi: 200, quality: 0.85, boxes, onlyPages: new Set(boxes.keys()) }, (d, t) => ctx.progress(`Page ${d} of ${t}`, d / t));
      return {
        files: [pdf(`${stem(f)}-redacted.pdf`, r)],
        note: `Blacked out ${count} match(es) on ${boxes.size} page(s). Those pages were flattened to images, so the hidden text is truly gone.`,
      };
    },
  },
  {
    id: "flatten-pdf",
    title: "Flatten PDF",
    desc: "Lock form fields & annotations into the page.",
    cat: "edit",
    icon: "▭",
    accept: PDF,
    options: [{ key: "mode", label: "Mode", type: "select", default: "forms", choices: [["forms", "Flatten form fields (keeps text)"], ["all", "Flatten everything into images"]] }],
    async run([f], o, ctx) {
      const b = await u8(f);
      const r = o.mode === "forms" ? await flattenForms(b.buffer as ArrayBuffer) : await rasterize(b, { dpi: 200, quality: 0.85 }, (d, t) => ctx.progress(`Page ${d} of ${t}`, d / t));
      return { files: [pdf(`${stem(f)}-flat.pdf`, r)] };
    },
  },
  {
    id: "grayscale-pdf",
    title: "Grayscale PDF",
    desc: "Convert colour pages to black & white for printing.",
    cat: "edit",
    icon: "◐",
    accept: PDF,
    async run([f], _o, ctx) {
      return { files: [pdf(`${stem(f)}-gray.pdf`, await rasterize(await u8(f), { dpi: 150, quality: 0.8, grayscale: true }, (d, t) => ctx.progress(`Page ${d} of ${t}`, d / t)))] };
    },
  },
  {
    id: "pdf-metadata",
    title: "Edit PDF properties",
    desc: "Change title, author, subject and keywords.",
    cat: "edit",
    icon: "ℹ",
    accept: PDF,
    keywords: "metadata title author",
    options: [
      { key: "title", label: "Title", type: "text", default: "" },
      { key: "author", label: "Author", type: "text", default: "" },
      { key: "subject", label: "Subject", type: "text", default: "" },
      { key: "keywords", label: "Keywords", type: "text", default: "" },
    ],
    async run([f], o) {
      return { files: [pdf(f.name, await setMetadata(await f.arrayBuffer(), o as any))] };
    },
  },

  // ---------------- Security ----------------
  {
    id: "protect-pdf",
    title: "Protect PDF",
    desc: "Encrypt with a password (AES-256).",
    cat: "security",
    icon: "🔒",
    accept: PDF,
    keywords: "password encrypt lock secure",
    options: [
      { key: "pw", label: "Password", type: "password", default: "" },
      { key: "pw2", label: "Repeat password", type: "password", default: "" },
      { key: "print", label: "Allow printing", type: "checkbox", default: true },
      { key: "copy", label: "Allow copying & editing", type: "checkbox", default: false },
    ],
    async run([f], o) {
      if (!o.pw) throw new Error("Enter a password.");
      if (o.pw !== o.pw2) throw new Error("The passwords don't match.");
      const { protectPdf } = await import("../engines/qpdf");
      return { files: [pdf(`${stem(f)}-protected.pdf`, await protectPdf(await u8(f), o.pw, o.pw + "#owner", !!o.print, !!o.copy))] };
    },
  },
  {
    id: "unlock-pdf",
    title: "Unlock PDF",
    desc: "Remove the password from a PDF you're allowed to open.",
    cat: "security",
    icon: "🔓",
    accept: PDF,
    keywords: "remove password decrypt",
    options: [{ key: "pw", label: "Current password (leave empty if it only has restrictions)", type: "password", default: "" }],
    async run([f], o) {
      const { unlockPdf } = await import("../engines/qpdf");
      return { files: [pdf(`${stem(f)}-unlocked.pdf`, await unlockPdf(await u8(f), o.pw))] };
    },
  },
  {
    id: "compare-pdf",
    title: "Compare documents",
    desc: "Show text differences between two PDFs or Word files.",
    cat: "security",
    icon: "⇄",
    accept: PDF + ",.docx,.txt,.md",
    multiple: true,
    min: 2,
    keywords: "diff difference versions",
    async run(files) {
      if (files.length !== 2) throw new Error("Choose exactly two files to compare.");
      const text = async (f: File) => (isPdf(f) ? pdfText(await u8(f)) : extOf(f.name) === "docx" ? docxToText(f) : f.text());
      const [a, b] = await Promise.all(files.map(text));
      const norm = (s: string) => s.split(/\n/).map((l) => l.trim()).filter(Boolean);
      const rows = diffLines(norm(a), norm(b));
      const changes = rows.filter((r) => r.kind !== "same").length;
      const report = rows.map((r) => (r.kind === "same" ? "  " + r.a : r.kind === "del" ? "- " + r.a : "+ " + r.b)).join("\n");
      return {
        files: [txt(`compare-${stem(files[0])}-vs-${stem(files[1])}.txt`, report)],
        view: { kind: "diff", rows, names: [files[0].name, files[1].name] },
        note: changes ? `${changes} changed line(s).` : "No text differences found.",
      };
    },
  },
];
