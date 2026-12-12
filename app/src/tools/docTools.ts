import type { ToolDef } from "./types";
import { out, stem, txt, u8 } from "./helpers";
import { extOf, formatBytes } from "../utils";
import { docxToHtml, markdownToHtml, pptxToImages, sheetToHtml } from "../engines/convert";
import { htmlToDocx, htmlToMarkdown } from "../docxExport";
import { loadDocumentHtml } from "../engines/docLoad";

const SHEETS = ".xlsx,.xls,.xlsm,.ods,.csv,.tsv,.numbers";

function htmlRoot(html: string) {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
}

const page = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:820px;margin:2rem auto;padding:0 1rem}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}pre{background:#f4f4f4;padding:1em;overflow:auto}</style></head><body>${body}</body></html>`;

export const DOC_TOOLS: ToolDef[] = [
  { id: "edit-word", title: "Word editor", desc: "Open and edit DOCX, ODT, RTF, HTML and Markdown documents.", cat: "docs", icon: "W", accept: ".docx,.doc,.odt,.rtf,.html,.htm,.md", editor: { kind: "document" }, keywords: "write edit docx" },
  {
    id: "word-convert",
    title: "Convert Word documents",
    desc: "DOCX / ODT / RTF to plain text, HTML or Markdown.",
    cat: "docs",
    icon: "⇄",
    accept: ".docx,.doc,.odt,.rtf",
    multiple: true,
    keywords: "docx txt markdown html",
    options: [{ key: "fmt", label: "Convert to", type: "select", default: "txt", choices: [["txt", "Plain text (.txt)"], ["html", "Web page (.html)"], ["md", "Markdown (.md)"]] }],
    async run(files, o) {
      const res = [];
      for (const f of files) {
        const html = extOf(f.name) === "docx" ? await docxToHtml(f) : await loadDocumentHtml(f);
        const root = htmlRoot(html);
        if (o.fmt === "txt") res.push(txt(`${stem(f)}.txt`, root.innerText || root.textContent || ""));
        else if (o.fmt === "md") res.push(txt(`${stem(f)}.md`, htmlToMarkdown(root), "text/markdown"));
        else res.push(txt(`${stem(f)}.html`, page(stem(f), html), "text/html"));
      }
      return { files: res };
    },
  },
  {
    id: "to-word",
    title: "Text / Markdown / HTML to Word",
    desc: "Create a DOCX from text, Markdown or a web page.",
    cat: "docs",
    icon: "W",
    accept: ".txt,.md,.markdown,.html,.htm,.rtf,.odt",
    multiple: true,
    keywords: "docx create",
    async run(files) {
      const res = [];
      for (const f of files) {
        const ext = extOf(f.name);
        const html = ext === "md" || ext === "markdown" ? await markdownToHtml(await f.text()) : await loadDocumentHtml(f);
        const root = htmlRoot(html);
        document.body.appendChild(root);
        root.style.cssText = "position:fixed;left:-20000px";
        try {
          res.push(out(`${stem(f)}.docx`, await htmlToDocx(root)));
        } finally {
          root.remove();
        }
      }
      return { files: res };
    },
  },
  {
    id: "ppt-to-images",
    title: "PowerPoint to images",
    desc: "Save every slide as a JPG or PNG.",
    cat: "docs",
    icon: "P",
    accept: ".pptx",
    keywords: "slides pptx jpg png",
    options: [{ key: "fmt", label: "Format", type: "select", default: "jpg", choices: [["jpg", "JPG"], ["png", "PNG"]] }],
    async run([f], o, ctx) {
      const blobs = await pptxToImages(f, o.fmt === "png" ? "image/png" : "image/jpeg", (d, t) => ctx.progress(`Slide ${d} of ${t}`, d / t));
      return { files: blobs.map((b, i) => out(`${stem(f)}-slide-${i + 1}.${o.fmt}`, b)) };
    },
  },
  {
    id: "ppt-viewer",
    title: "PowerPoint viewer",
    desc: "Present PPTX slides full-screen, with speaker notes.",
    cat: "docs",
    icon: "▶",
    accept: ".pptx",
    editor: { kind: "slides" },
    keywords: "present slideshow pptx",
  },
  { id: "edit-sheet", title: "Spreadsheet editor", desc: "Open and edit Excel, ODS and CSV files with formulas.", cat: "docs", icon: "▦", accept: SHEETS, editor: { kind: "sheet" }, keywords: "excel xlsx csv" },
  {
    id: "sheet-convert",
    title: "Convert spreadsheets",
    desc: "Excel ⇄ CSV ⇄ JSON ⇄ ODS ⇄ HTML.",
    cat: "docs",
    icon: "⇄",
    accept: SHEETS + ",.json",
    multiple: true,
    keywords: "excel xlsx csv json ods",
    options: [{ key: "fmt", label: "Convert to", type: "select", default: "xlsx", choices: [["xlsx", "Excel (.xlsx)"], ["csv", "CSV (one file per sheet)"], ["json", "JSON"], ["ods", "OpenDocument (.ods)"], ["html", "Web page (.html)"]] }],
    async run(files, o) {
      const XLSX = await import("xlsx");
      const res = [];
      for (const f of files) {
        let wb;
        if (extOf(f.name) === "json") {
          let data = JSON.parse(await f.text());
          if (!Array.isArray(data)) data = Array.isArray(Object.values(data)[0]) ? Object.values(data)[0] : [data];
          wb = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Sheet1");
        } else wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
        if (o.fmt === "csv") {
          for (const n of wb.SheetNames)
            res.push(txt(`${stem(f)}${wb.SheetNames.length > 1 ? "-" + n : ""}.csv`, "﻿" + XLSX.utils.sheet_to_csv(wb.Sheets[n]), "text/csv"));
        } else if (o.fmt === "json") {
          const obj = Object.fromEntries(wb.SheetNames.map((n) => [n, XLSX.utils.sheet_to_json(wb.Sheets[n])]));
          res.push(txt(`${stem(f)}.json`, JSON.stringify(wb.SheetNames.length === 1 ? obj[wb.SheetNames[0]] : obj, null, 2), "application/json"));
        } else if (o.fmt === "html") {
          res.push(txt(`${stem(f)}.html`, page(stem(f), await sheetToHtml(f)), "text/html"));
        } else {
          const data = XLSX.write(wb, { type: "array", bookType: o.fmt });
          res.push(out(`${stem(f)}.${o.fmt}`, new Blob([data])));
        }
      }
      return { files: res };
    },
  },
  {
    id: "markdown-convert",
    title: "Markdown to HTML",
    desc: "Turn .md notes into a styled web page.",
    cat: "docs",
    icon: "M↓",
    accept: ".md,.markdown,.txt",
    multiple: true,
    async run(files) {
      const res = [];
      for (const f of files) res.push(txt(`${stem(f)}.html`, page(stem(f), await markdownToHtml(await f.text())), "text/html"));
      return { files: res };
    },
  },
  {
    id: "html-to-markdown",
    title: "HTML to Markdown",
    desc: "Clean up saved web pages into Markdown text.",
    cat: "docs",
    icon: "↓M",
    accept: ".html,.htm",
    multiple: true,
    async run(files) {
      const res = [];
      for (const f of files) res.push(txt(`${stem(f)}.md`, htmlToMarkdown(htmlRoot(await loadDocumentHtml(f))), "text/markdown"));
      return { files: res };
    },
  },
  { id: "edit-code", title: "Code & text editor", desc: "Syntax highlighting for 100+ languages, find & replace, JSON tools.", cat: "docs", icon: "{ }", accept: "*/*", editor: { kind: "text" }, keywords: "code programming json xml notepad" },
  { id: "ebook-reader", title: "eBook reader", desc: "Read EPUB books.", cat: "docs", icon: "📖", accept: ".epub", editor: { kind: "epub" }, keywords: "epub book read" },
];

// ---------------- Archives & files ----------------
async function hashHex(algo: string, data: ArrayBuffer) {
  const d = await crypto.subtle.digest(algo, data);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

export const FILE_TOOLS: ToolDef[] = [
  {
    id: "create-zip",
    title: "Create ZIP",
    desc: "Pack any files into one compressed .zip.",
    cat: "files",
    icon: "🗜",
    accept: "*/*",
    multiple: true,
    keywords: "archive compress pack",
    options: [
      { key: "name", label: "ZIP name", type: "text", default: "archive" },
      { key: "level", label: "Compression", type: "select", default: "6", choices: [["0", "Store only (fastest)"], ["6", "Normal"], ["9", "Maximum"]] },
    ],
    async run(files, o, ctx) {
      const JSZip = (await import("jszip")).default;
      const zip = new JSZip();
      const used = new Set<string>();
      for (const f of files) {
        let n = f.name, k = 2;
        while (used.has(n)) n = `${stem(f)} (${k++}).${extOf(f.name)}`;
        used.add(n);
        zip.file(n, f);
      }
      const blob = await zip.generateAsync(
        { type: "blob", compression: +o.level ? "DEFLATE" : "STORE", compressionOptions: { level: +o.level || 1 } },
        (m) => ctx.progress("Compressing", m.percent / 100),
      );
      return { files: [out(`${o.name || "archive"}.zip`, blob)] };
    },
  },
  { id: "open-zip", title: "Open ZIP", desc: "Browse a .zip and open or extract the files inside.", cat: "files", icon: "📂", accept: ".zip,.cbz,.epub,.docx,.xlsx,.pptx,.apk,.jar", editor: { kind: "zip" }, keywords: "unzip extract archive" },
  {
    id: "extract-zip",
    title: "Extract ZIP",
    desc: "Unpack every file from a ZIP archive.",
    cat: "files",
    icon: "⇱",
    accept: ".zip,.cbz,.jar",
    keywords: "unzip decompress",
    async run([f], _o, ctx) {
      const JSZip = (await import("jszip")).default;
      const zip = await JSZip.loadAsync(await f.arrayBuffer());
      const entries = Object.values(zip.files).filter((e) => !e.dir);
      const res = [];
      for (const [i, e] of entries.entries()) {
        ctx.progress(e.name, i / entries.length);
        res.push(out(e.name.replace(/^\/+/, "").replace(/\.\.\//g, ""), await e.async("blob")));
      }
      if (!res.length) throw new Error("This archive is empty.");
      return { files: res };
    },
  },
  {
    id: "file-info",
    title: "File info & checksum",
    desc: "Size, type and SHA-1 / SHA-256 / SHA-512 hashes to verify downloads.",
    cat: "files",
    icon: "ⓘ",
    accept: "*/*",
    multiple: true,
    keywords: "hash sha256 md5 verify integrity",
    async run(files, _o, ctx) {
      const rows = [["File", "Size", "Type", "Modified", "SHA-256", "SHA-1", "SHA-512"]];
      for (const f of files) {
        ctx.progress(`Hashing ${f.name}`);
        const buf = await f.arrayBuffer();
        rows.push([f.name, formatBytes(f.size), f.type || extOf(f.name) || "unknown", new Date(f.lastModified).toLocaleString(), await hashHex("SHA-256", buf), await hashHex("SHA-1", buf), await hashHex("SHA-512", buf)]);
      }
      const report = rows.slice(1).map((r) => rows[0].map((h, i) => `${h}: ${r[i]}`).join("\n")).join("\n\n");
      return { files: [txt("checksums.txt", report)], view: { kind: "table", rows } };
    },
  },
  {
    id: "base64",
    title: "Base64 encode / decode",
    desc: "Turn any file into Base64 text, or back.",
    cat: "files",
    icon: "64",
    accept: "*/*",
    keywords: "encode decode data uri",
    options: [{ key: "mode", label: "Mode", type: "select", default: "encode", choices: [["encode", "File → Base64 text"], ["decode", "Base64 text file → file"]] }],
    async run([f], o) {
      if (o.mode === "encode") {
        const b = await u8(f);
        let s = "";
        for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
        const b64 = btoa(s);
        return { files: [txt(`${f.name}.b64.txt`, b64)], view: { kind: "text", text: b64.length > 100_000 ? b64.slice(0, 100_000) + "…" : b64 } };
      }
      const text = (await f.text()).replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
      const bin = atob(text);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return { files: [out(f.name.replace(/\.b64(\.txt)?$|\.txt$/, "") || "decoded.bin", new Blob([bytes]))] };
    },
  },
];
