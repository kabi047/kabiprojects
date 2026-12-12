import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PDFDocument, PDFPage, StandardFonts, degrees, rgb, PDFFont } from "pdf-lib";
import { appendImagesAsPages, embedImage, loadPdfJs, rasterCompress, renderPageToCanvas } from "../pdfTools";
import { baseName, canvasToBlob, downloadBlob, formatBytes } from "../utils";
import SignaturePad from "./SignaturePad";
import { notify } from "../dialogs";

type Annot =
  | { id: number; kind: "text"; x: number; y: number; text: string; size: number; color: string }
  | { id: number; kind: "rect"; x: number; y: number; w: number; h: number; color: string; opacity: number }
  | { id: number; kind: "image"; x: number; y: number; w: number; h: number; blob: Blob; url: string }
  | { id: number; kind: "ink"; strokes: Stroke[] };
type Stroke = { color: string; width: number; pts: [number, number][] };

type Src = { lib: PDFDocument; js: any };
type PageRef = {
  key: string;
  src: number;
  index: number;
  baseRot: number; // rotation stored in the file
  rot: number; // extra rotation the user applied
  w: number; // unrotated crop box size in points
  h: number;
  x0: number;
  y0: number;
  annots: Annot[];
};
type Tool = "select" | "text" | "whiteout" | "highlight" | "box" | "ink";

let uid = 1;
const effRot = (p: PageRef) => (((p.baseRot + p.rot) % 360) + 360) % 360;
const dispSize = (p: PageRef) => (effRot(p) % 180 ? { w: p.h, h: p.w } : { w: p.w, h: p.h });

/** Map a point given in display fractions (origin top-left) to PDF user space. */
function toPdf(p: PageRef, fx: number, fy: number) {
  const r = effRot(p);
  const { w: W, h: H } = p;
  let x: number, y: number;
  if (r === 0) [x, y] = [fx * W, H - fy * H];
  else if (r === 90) [x, y] = [fy * W, fx * H];
  else if (r === 180) [x, y] = [W - fx * W, fy * H];
  else [x, y] = [W - fy * W, H - fx * H];
  return { x: x + p.x0, y: y + p.y0 };
}

function hexToRgb(hex: string) {
  const n = parseInt(hex.replace("#", ""), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

export default function PdfEditor({ file, startTool }: { file: File; startTool?: string }) {
  const [sources, setSources] = useState<Src[]>([]);
  const [pages, setPages] = useState<PageRef[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState("#d00000");
  const [fontSize, setFontSize] = useState(16);
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sigOpen, setSigOpen] = useState(startTool === "signature");
  const [compressOpen, setCompressOpen] = useState(false);
  const [activeAnnot, setActiveAnnot] = useState<number | null>(null);
  const sourcesRef = useRef<Src[]>([]);
  sourcesRef.current = sources;

  const addSource = useCallback(async (bytes: Uint8Array) => {
    const lib = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const js = await loadPdfJs(bytes);
    const srcIndex = sourcesRef.current.length;
    const src = { lib, js };
    sourcesRef.current = [...sourcesRef.current, src];
    setSources(sourcesRef.current);
    const refs: PageRef[] = lib.getPages().map((pg, i) => {
      const box = pg.getCropBox();
      return {
        key: `${srcIndex}:${i}:${uid++}`,
        src: srcIndex,
        index: i,
        baseRot: ((pg.getRotation().angle % 360) + 360) % 360,
        rot: 0,
        w: box.width,
        h: box.height,
        x0: box.x,
        y0: box.y,
        annots: [],
      };
    });
    return refs;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const refs = await addSource(new Uint8Array(await file.arrayBuffer()));
        if (cancelled) return;
        setPages(refs);
        setCurrent(refs[0]?.key ?? null);
      } catch (e: any) {
        setError("Couldn't open this PDF: " + (e?.message ?? e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file, addSource]);

  const currentPage = pages.find((p) => p.key === current) ?? null;
  const targetKeys = selected.size ? [...selected] : current ? [current] : [];

  const updatePage = (key: string, fn: (p: PageRef) => PageRef) =>
    setPages((ps) => ps.map((p) => (p.key === key ? fn(p) : p)));

  const updateAnnot = (key: string, id: number, patch: Partial<Annot>) =>
    updatePage(key, (p) => ({ ...p, annots: p.annots.map((a) => (a.id === id ? ({ ...a, ...patch } as Annot) : a)) }));

  const removeAnnot = (key: string, id: number) =>
    updatePage(key, (p) => ({ ...p, annots: p.annots.filter((a) => a.id !== id) }));

  // ---------- page operations ----------
  const rotate = (delta: number) =>
    setPages((ps) => ps.map((p) => (targetKeys.includes(p.key) ? { ...p, rot: (p.rot + delta + 360) % 360 } : p)));

  const deletePages = () => {
    if (!targetKeys.length) return;
    if (pages.length - targetKeys.length < 1) return notify("A PDF needs at least one page.");
    const idx = pages.findIndex((p) => p.key === targetKeys[0]);
    const rest = pages.filter((p) => !targetKeys.includes(p.key));
    setPages(rest);
    setSelected(new Set());
    setCurrent(rest[Math.min(idx, rest.length - 1)].key);
  };

  const movePage = (key: string, dir: -1 | 1) =>
    setPages((ps) => {
      const i = ps.findIndex((p) => p.key === key);
      const j = i + dir;
      if (j < 0 || j >= ps.length) return ps;
      const copy = [...ps];
      [copy[i], copy[j]] = [copy[j], copy[i]];
      return copy;
    });

  const dragKey = useRef<string | null>(null);
  const dropOn = (key: string) => {
    const from = dragKey.current;
    dragKey.current = null;
    if (!from || from === key) return;
    setPages((ps) => {
      const moving = ps.find((p) => p.key === from)!;
      const rest = ps.filter((p) => p.key !== from);
      const to = rest.findIndex((p) => p.key === key);
      rest.splice(to, 0, moving);
      return rest;
    });
  };

  const insertAfterCurrent = (refs: PageRef[]) =>
    setPages((ps) => {
      const i = current ? ps.findIndex((p) => p.key === current) : ps.length - 1;
      const copy = [...ps];
      copy.splice(i + 1, 0, ...refs);
      return copy;
    });

  const addFiles = async (files: File[]) => {
    setBusy("Adding pages…");
    try {
      const images = files.filter((f) => f.type.startsWith("image/"));
      const pdfs = files.filter((f) => !f.type.startsWith("image/"));
      const all: PageRef[] = [];
      for (const pdf of pdfs) all.push(...(await addSource(new Uint8Array(await pdf.arrayBuffer()))));
      if (images.length) {
        const d = await PDFDocument.create();
        await appendImagesAsPages(d, images);
        all.push(...(await addSource(await d.save())));
      }
      insertAfterCurrent(all);
    } catch (e: any) {
      notify("Couldn't add: " + (e?.message ?? e));
    } finally {
      setBusy(null);
    }
  };

  const addBlankPage = async () => {
    const d = await PDFDocument.create();
    const size = currentPage ? [currentPage.w, currentPage.h] : [595.28, 841.89];
    d.addPage(size as [number, number]);
    insertAfterCurrent(await addSource(await d.save()));
  };

  const pickFiles = (accept: string) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = true;
    input.onchange = () => addFiles(Array.from(input.files ?? []));
    input.click();
  };

  // ---------- annotations ----------
  const addImageAnnot = (blob: Blob, ratio: number) => {
    if (!currentPage) return;
    const ds = dispSize(currentPage);
    const w = 0.35;
    const h = (w * ds.w) / ratio / ds.h;
    const a: Annot = { id: uid++, kind: "image", x: 0.3, y: 0.4, w, h, blob, url: URL.createObjectURL(blob) };
    updatePage(currentPage.key, (p) => ({ ...p, annots: [...p.annots, a] }));
    setActiveAnnot(a.id);
    setTool("select");
  };

  const addImageFromBlob = (blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      addImageAnnot(blob, img.naturalWidth / img.naturalHeight);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => notify("That image can't be read.");
    img.src = url;
  };

  // ---------- export ----------
  const build = async (keys?: string[]): Promise<Uint8Array> => {
    const out = await PDFDocument.create();
    let font: PDFFont | null = null;
    const list = keys ? pages.filter((p) => keys.includes(p.key)) : pages;
    for (const p of list) {
      const src = sourcesRef.current[p.src];
      const [copied] = await out.copyPages(src.lib, [p.index]);
      const page = out.addPage(copied);
      const r = effRot(p);
      page.setRotation(degrees(r));
      for (const a of p.annots) {
        if (!font) font = await out.embedFont(StandardFonts.Helvetica);
        await drawAnnot(out, page, p, a, font);
      }
    }
    return out.save({ useObjectStreams: true });
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e: any) {
      notify(e?.message ?? String(e));
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    run("Saving PDF…", async () => {
      const bytes = await build();
      downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${baseName(file.name)}-edited.pdf`);
    });

  const extract = () =>
    run("Extracting pages…", async () => {
      const keys = targetKeys;
      const bytes = await build(keys);
      downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${baseName(file.name)}-pages.pdf`);
    });

  const splitAll = () =>
    run("Splitting…", async () => {
      for (let i = 0; i < pages.length; i++) {
        const bytes = await build([pages[i].key]);
        downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${baseName(file.name)}-page-${i + 1}.pdf`);
        await new Promise((r) => setTimeout(r, 250));
      }
    });

  const exportImages = (type: "image/png" | "image/jpeg") =>
    run("Rendering pages…", async () => {
      const bytes = await build(targetKeys.length ? targetKeys : undefined);
      const js = await loadPdfJs(bytes);
      for (let i = 1; i <= js.numPages; i++) {
        const canvas = await renderPageToCanvas(js, i, 2);
        const blob = await canvasToBlob(canvas, type, 0.92);
        downloadBlob(blob, `${baseName(file.name)}-page-${i}.${type === "image/png" ? "png" : "jpg"}`);
        await new Promise((r) => setTimeout(r, 250));
      }
    });

  const extractText = () =>
    run("Extracting text…", async () => {
      const chunks: string[] = [];
      for (const p of pages) {
        const page = await sourcesRef.current[p.src].js.getPage(p.index + 1);
        const tc = await page.getTextContent();
        let line = "";
        const lines: string[] = [];
        for (const it of tc.items as any[]) {
          line += it.str;
          if (it.hasEOL) {
            lines.push(line);
            line = "";
          }
        }
        if (line) lines.push(line);
        chunks.push(lines.join("\n"));
      }
      const text = chunks.join("\n\n\f\n\n");
      if (!text.trim()) notify("No text layer found — this PDF is probably a scan (images only).");
      downloadBlob(new Blob([text], { type: "text/plain" }), `${baseName(file.name)}.txt`);
    });

  // Delete key removes the active annotation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (activeAnnot == null || !currentPage) return;
      const t = e.target as HTMLElement;
      if (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA") return;
      if (e.key === "Delete" || e.key === "Backspace") {
        removeAnnot(currentPage.key, activeAnnot);
        setActiveAnnot(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (error) return <div className="error">{error}</div>;
  if (!pages.length) return <div className="loading">Loading PDF…</div>;

  return (
    <div className="editor pdf-editor">
      <div className="toolbar">
        <div className="group">
          <span className="group-label">Pages</span>
          <button className="btn" onClick={() => rotate(-90)} title="Rotate left">⟲</button>
          <button className="btn" onClick={() => rotate(90)} title="Rotate right">⟳</button>
          <button className="btn danger" onClick={deletePages}>Delete</button>
          <button className="btn" onClick={() => pickFiles("application/pdf,.pdf,image/*")}>Add PDF / images</button>
          <button className="btn" onClick={addBlankPage}>Blank page</button>
        </div>
        <div className="group">
          <span className="group-label">Edit</span>
          {(
            [
              ["select", "Select"],
              ["text", "Text"],
              ["whiteout", "Whiteout"],
              ["highlight", "Highlight"],
              ["box", "Box"],
              ["ink", "Draw"],
            ] as [Tool, string][]
          ).map(([t, label]) => (
            <button key={t} className={"btn" + (tool === t ? " on" : "")} onClick={() => setTool(t)}>
              {label}
            </button>
          ))}
          <button className="btn" onClick={() => {
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "image/*";
            input.onchange = () => input.files?.[0] && addImageFromBlob(input.files[0]);
            input.click();
          }}>Image</button>
          <button className="btn" onClick={() => setSigOpen(true)}>Signature</button>
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} title="Colour" />
          <label title="Text size">
            <input type="number" min={6} max={96} value={fontSize} onChange={(e) => setFontSize(+e.target.value || 12)} style={{ width: 52 }} />
            pt
          </label>
        </div>
        <div className="group">
          <span className="group-label">Save</span>
          <button className="btn primary" onClick={save}>Save PDF</button>
          <button className="btn" onClick={() => setCompressOpen(true)}>Compress</button>
          <details className="menu">
            <summary className="btn">More ▾</summary>
            <div className="menu-items">
              <button onClick={extract}>Extract selected pages (.pdf)</button>
              <button onClick={splitAll}>Split into single pages</button>
              <button onClick={() => exportImages("image/png")}>Pages → PNG images</button>
              <button onClick={() => exportImages("image/jpeg")}>Pages → JPG images</button>
              <button onClick={extractText}>Extract text (.txt)</button>
            </div>
          </details>
        </div>
        <div className="group">
          <button className="btn" onClick={() => setZoom((z) => Math.max(0.25, z - 0.25))}>−</button>
          <span className="muted">{Math.round(zoom * 100)}%</span>
          <button className="btn" onClick={() => setZoom((z) => Math.min(4, z + 0.25))}>+</button>
        </div>
      </div>

      <div className="pdf-body">
        <aside className="thumbs">
          {pages.map((p, i) => (
            <div
              key={p.key}
              className={"thumb" + (p.key === current ? " current" : "") + (selected.has(p.key) ? " selected" : "")}
              draggable
              onDragStart={() => (dragKey.current = p.key)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                dropOn(p.key);
              }}
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  const s = new Set(selected);
                  s.has(p.key) ? s.delete(p.key) : s.add(p.key);
                  setSelected(s);
                } else if (e.shiftKey && current) {
                  const a = pages.findIndex((x) => x.key === current);
                  const [lo, hi] = a < i ? [a, i] : [i, a];
                  setSelected(new Set(pages.slice(lo, hi + 1).map((x) => x.key)));
                } else {
                  setSelected(new Set());
                }
                setCurrent(p.key);
                setActiveAnnot(null);
              }}
            >
              <Thumbnail src={sources[p.src]} page={p} />
              <div className="thumb-meta">
                <span>{i + 1}</span>
                <span className="thumb-move">
                  <button onClick={(e) => (e.stopPropagation(), movePage(p.key, -1))} title="Move up">↑</button>
                  <button onClick={(e) => (e.stopPropagation(), movePage(p.key, 1))} title="Move down">↓</button>
                </span>
              </div>
            </div>
          ))}
          <p className="muted small">Drag to reorder. Ctrl/Shift-click to select several.</p>
        </aside>

        <div className="page-stage">
          {currentPage && sources[currentPage.src] && (
            <PageView
              src={sources[currentPage.src]}
              page={currentPage}
              zoom={zoom}
              tool={tool}
              color={color}
              fontSize={fontSize}
              activeAnnot={activeAnnot}
              setActiveAnnot={setActiveAnnot}
              onAdd={(a) => {
                updatePage(currentPage.key, (p) => ({ ...p, annots: [...p.annots, a] }));
                setActiveAnnot(a.id);
                if (a.kind !== "ink") setTool("select");
              }}
              onInk={(s) =>
                updatePage(currentPage.key, (p) => {
                  const ink = p.annots.find((a) => a.kind === "ink") as Extract<Annot, { kind: "ink" }> | undefined;
                  if (ink) return { ...p, annots: p.annots.map((a) => (a === ink ? { ...ink, strokes: [...ink.strokes, s] } : a)) };
                  return { ...p, annots: [...p.annots, { id: uid++, kind: "ink", strokes: [s] }] };
                })
              }
              onChange={(id, patch) => updateAnnot(currentPage.key, id, patch)}
              onRemove={(id) => removeAnnot(currentPage.key, id)}
            />
          )}
        </div>
      </div>

      {sigOpen && (
        <SignaturePad
          onCancel={() => setSigOpen(false)}
          onDone={(png) => {
            setSigOpen(false);
            addImageFromBlob(png);
          }}
        />
      )}
      {compressOpen && (
        <CompressDialog
          name={file.name}
          originalSize={file.size}
          build={build}
          onClose={() => setCompressOpen(false)}
        />
      )}
      {busy && <div className="busy-overlay">{busy}</div>}
    </div>
  );
}

// ---------- drawing annotations into the PDF ----------
async function drawAnnot(doc: PDFDocument, page: PDFPage, p: PageRef, a: Annot, font: PDFFont) {
  const r = effRot(p);
  const ds = dispSize(p);
  if (a.kind === "text") {
    if (!a.text.trim()) return;
    let encodable = true;
    try {
      font.encodeText(a.text.replace(/\n/g, ""));
    } catch {
      encodable = false;
    }
    if (encodable) {
      const ascent = font.heightAtSize(a.size, { descender: false });
      const pt = toPdf(p, a.x, a.y + ascent / ds.h);
      page.drawText(a.text, {
        x: pt.x,
        y: pt.y,
        size: a.size,
        font,
        color: hexToRgb(a.color),
        lineHeight: a.size * 1.2,
        rotate: degrees(r),
      });
    } else {
      // Scripts Helvetica can't encode (Tamil, Hindi, Chinese, emoji…) are drawn as a crisp image.
      const { blob, w, h } = await textToPng(a.text, a.size, a.color);
      const img = await embedImage(doc, blob);
      const pt = toPdf(p, a.x, a.y + h / ds.h);
      page.drawImage(img, { x: pt.x, y: pt.y, width: w, height: h, rotate: degrees(r) });
    }
  } else if (a.kind === "rect") {
    const pt = toPdf(p, a.x, a.y + a.h);
    page.drawRectangle({
      x: pt.x,
      y: pt.y,
      width: a.w * ds.w,
      height: a.h * ds.h,
      color: hexToRgb(a.color),
      opacity: a.opacity,
      rotate: degrees(r),
    });
  } else if (a.kind === "image") {
    const img = await embedImage(doc, a.blob);
    const pt = toPdf(p, a.x, a.y + a.h);
    page.drawImage(img, { x: pt.x, y: pt.y, width: a.w * ds.w, height: a.h * ds.h, rotate: degrees(r) });
  } else if (a.kind === "ink") {
    const scale = 3;
    const c = document.createElement("canvas");
    c.width = Math.ceil(ds.w * scale);
    c.height = Math.ceil(ds.h * scale);
    const ctx = c.getContext("2d")!;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of a.strokes) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width * scale;
      ctx.beginPath();
      s.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * c.width, y * c.height) : ctx.moveTo(x * c.width, y * c.height)));
      ctx.stroke();
    }
    const img = await embedImage(doc, await canvasToBlob(c, "image/png"));
    const pt = toPdf(p, 0, 1);
    page.drawImage(img, { x: pt.x, y: pt.y, width: ds.w, height: ds.h, rotate: degrees(r) });
  }
}

async function textToPng(text: string, size: number, color: string) {
  const scale = 4;
  const lines = text.split("\n");
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d")!;
  const font = `${size * scale}px system-ui, "Noto Sans", sans-serif`;
  ctx.font = font;
  const width = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));
  c.width = Math.ceil(width);
  c.height = Math.ceil(lines.length * size * 1.2 * scale);
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = "top";
  lines.forEach((l, i) => ctx.fillText(l, 0, i * size * 1.2 * scale + size * 0.1 * scale));
  return { blob: await canvasToBlob(c, "image/png"), w: c.width / scale, h: c.height / scale };
}

// ---------- thumbnails ----------
const thumbCache = new WeakMap<object, Map<number, string>>();

function Thumbnail({ src, page }: { src: Src | undefined; page: PageRef }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!src) return;
    let cache = thumbCache.get(src.js);
    if (!cache) thumbCache.set(src.js, (cache = new Map()));
    const hit = cache.get(page.index);
    if (hit) return setUrl(hit);
    let alive = true;
    (async () => {
      const pg = await src.js.getPage(page.index + 1);
      const vp0 = pg.getViewport({ scale: 1 });
      const canvas = await renderPageToCanvas(src.js, page.index + 1, 140 / vp0.width);
      const u = canvas.toDataURL("image/jpeg", 0.7);
      cache!.set(page.index, u);
      if (alive) setUrl(u);
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [src, page.index]);
  return (
    <div className="thumb-img">
      {url ? <img src={url} alt="" style={{ transform: `rotate(${page.rot}deg)` }} /> : <span className="muted">…</span>}
    </div>
  );
}

// ---------- the main page view with editable overlay ----------
function PageView(props: {
  src: Src;
  page: PageRef;
  zoom: number;
  tool: Tool;
  color: string;
  fontSize: number;
  activeAnnot: number | null;
  setActiveAnnot: (id: number | null) => void;
  onAdd: (a: Annot) => void;
  onInk: (s: Stroke) => void;
  onChange: (id: number, patch: Partial<Annot>) => void;
  onRemove: (id: number) => void;
}) {
  const { src, page, zoom, tool, color, fontSize } = props;
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasHolder = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const [fitWidth, setFitWidth] = useState(800);
  const ds = dispSize(page);
  const scale = (Math.min(fitWidth, 1000) / ds.w) * zoom; // px per point
  const pxW = ds.w * scale;
  const pxH = ds.h * scale;
  const [draft, setDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [inkDraft, setInkDraft] = useState<[number, number][] | null>(null);

  useEffect(() => {
    const el = stageRef.current!.parentElement!;
    const ro = new ResizeObserver(() => setFitWidth(Math.max(200, el.clientWidth - 48)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let alive = true;
    const dpr = window.devicePixelRatio || 1;
    renderPageToCanvas(src.js, page.index + 1, scale * dpr, page.rot).then((c) => {
      if (!alive || !canvasHolder.current) return;
      c.style.width = `${pxW}px`;
      c.style.height = `${pxH}px`;
      canvasHolder.current.replaceChildren(c);
    });
    return () => {
      alive = false;
    };
  }, [src, page.index, page.rot, scale, pxW, pxH]);

  const frac = (e: React.PointerEvent | PointerEvent): [number, number] => {
    const r = overlay.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.target !== overlay.current && !(e.target as HTMLElement).classList.contains("ink-svg")) return;
    const [x, y] = frac(e);
    if (tool === "select") return props.setActiveAnnot(null);
    if (tool === "text") {
      // Stop the browser's default mousedown focus handling, which would immediately
      // blur (and so discard) the new, still-empty text box.
      e.preventDefault();
      props.onAdd({ id: uid++, kind: "text", x, y, text: "", size: fontSize, color });
      return;
    }
    (e.target as Element).setPointerCapture(e.pointerId);
    if (tool === "ink") setInkDraft([[x, y]]);
    else setDraft({ x, y, w: 0, h: 0 });
  };
  const onMove = (e: React.PointerEvent) => {
    if (draft) {
      const [x, y] = frac(e);
      setDraft({ ...draft, w: x - draft.x, h: y - draft.y });
    } else if (inkDraft) {
      setInkDraft([...inkDraft, frac(e)]);
    }
  };
  const onUp = () => {
    if (draft) {
      const x = Math.min(draft.x, draft.x + draft.w);
      const y = Math.min(draft.y, draft.y + draft.h);
      const w = Math.abs(draft.w);
      const h = Math.abs(draft.h);
      setDraft(null);
      if (w < 0.005 || h < 0.005) return;
      const style =
        tool === "whiteout"
          ? { color: "#ffffff", opacity: 1 }
          : tool === "highlight"
            ? { color: "#ffe600", opacity: 0.4 }
            : { color, opacity: 1 };
      props.onAdd({ id: uid++, kind: "rect", x, y, w, h, ...style });
    }
    if (inkDraft) {
      if (inkDraft.length > 1) props.onInk({ color, width: 2, pts: inkDraft });
      setInkDraft(null);
    }
  };

  /** Drag (move or resize) an annotation by pointer. */
  const startDrag = (e: React.PointerEvent, a: Annot, mode: "move" | "resize") => {
    if (tool !== "select" && mode === "move" && a.kind !== "text") return;
    e.stopPropagation();
    e.preventDefault();
    props.setActiveAnnot(a.id);
    const [sx, sy] = frac(e);
    const orig = { ...a } as any;
    const move = (ev: PointerEvent) => {
      const [x, y] = frac(ev);
      if (mode === "move") props.onChange(a.id, { x: orig.x + x - sx, y: orig.y + y - sy } as any);
      else props.onChange(a.id, { w: Math.max(0.01, orig.w + x - sx), h: Math.max(0.01, orig.h + y - sy) } as any);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const ink = page.annots.find((a) => a.kind === "ink") as Extract<Annot, { kind: "ink" }> | undefined;

  return (
    <div ref={stageRef} className="page-wrap" style={{ width: pxW, height: pxH }}>
      <div ref={canvasHolder} className="page-canvas" />
      <div
        ref={overlay}
        className={"overlay tool-" + tool}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
      >
        <svg className="ink-svg" viewBox={`0 0 ${ds.w} ${ds.h}`} preserveAspectRatio="none" style={{ pointerEvents: tool === "ink" ? "auto" : "none" }}>
          {[...(ink?.strokes ?? []), ...(inkDraft ? [{ color, width: 2, pts: inkDraft }] : [])].map((s, i) => (
            <polyline
              key={i}
              points={s.pts.map(([x, y]) => `${x * ds.w},${y * ds.h}`).join(" ")}
              fill="none"
              stroke={s.color}
              strokeWidth={s.width}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </svg>
        {ink && (
          <button className="clear-ink" onClick={() => props.onRemove(ink.id)} title="Remove all drawing on this page">
            Clear drawing
          </button>
        )}
        {page.annots.map((a) => {
          if (a.kind === "ink") return null;
          const active = props.activeAnnot === a.id;
          if (a.kind === "text")
            return (
              <div
                key={a.id}
                className={"annot text-annot" + (active ? " active" : "")}
                style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%`, fontSize: a.size * scale, color: a.color }}
              >
                <span className="drag-handle" onPointerDown={(e) => startDrag(e, a, "move")} title="Drag to move">
                  ⠿
                </span>
                <TextBox
                  value={a.text}
                  autoFocus={active && !a.text}
                  onFocus={() => props.setActiveAnnot(a.id)}
                  onCommit={(text) => (text.trim() ? props.onChange(a.id, { text }) : props.onRemove(a.id))}
                />
                {active && (
                  <span className="annot-tools">
                    <button onClick={() => props.onChange(a.id, { size: a.size + 2 })}>A+</button>
                    <button onClick={() => props.onChange(a.id, { size: Math.max(6, a.size - 2) })}>A−</button>
                    <button onClick={() => props.onChange(a.id, { color })} title="Apply current colour">●</button>
                    <button onClick={() => props.onRemove(a.id)}>✕</button>
                  </span>
                )}
              </div>
            );
          const box = { left: `${a.x * 100}%`, top: `${a.y * 100}%`, width: `${a.w * 100}%`, height: `${a.h * 100}%` };
          return (
            <div
              key={a.id}
              className={"annot box-annot" + (active ? " active" : "")}
              style={{
                ...box,
                background: a.kind === "rect" ? a.color : undefined,
                opacity: a.kind === "rect" ? a.opacity : 1,
                mixBlendMode: a.kind === "rect" && a.opacity < 1 ? "multiply" : undefined,
              }}
              onPointerDown={(e) => startDrag(e, a, "move")}
            >
              {a.kind === "image" && <img src={a.url} alt="" draggable={false} />}
              {active && (
                <>
                  <span className="resize-handle" onPointerDown={(e) => startDrag(e, a, "resize")} />
                  <button className="annot-del" onPointerDown={(e) => e.stopPropagation()} onClick={() => props.onRemove(a.id)}>
                    ✕
                  </button>
                </>
              )}
            </div>
          );
        })}
        {draft && (
          <div
            className="draft-rect"
            style={{
              left: `${Math.min(draft.x, draft.x + draft.w) * 100}%`,
              top: `${Math.min(draft.y, draft.y + draft.h) * 100}%`,
              width: `${Math.abs(draft.w) * 100}%`,
              height: `${Math.abs(draft.h) * 100}%`,
            }}
          />
        )}
      </div>
    </div>
  );
}

function TextBox({
  value,
  autoFocus,
  onCommit,
  onFocus,
}: {
  value: string;
  autoFocus: boolean;
  onCommit: (v: string) => void;
  onFocus: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current && ref.current.innerText !== value) ref.current.innerText = value;
  }, [value]);
  useLayoutEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  return (
    <div
      ref={ref}
      className="text-edit"
      contentEditable
      suppressContentEditableWarning
      data-placeholder="Type here"
      onFocus={onFocus}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={() => onCommit(ref.current!.innerText.replace(/\n$/, ""))}
    />
  );
}

// ---------- compression ----------
function CompressDialog({
  name,
  originalSize,
  build,
  onClose,
}: {
  name: string;
  originalSize: number;
  build: () => Promise<Uint8Array>;
  onClose: () => void;
}) {
  const [level, setLevel] = useState<"light" | "medium" | "strong">("medium");
  const [progress, setProgress] = useState<string | null>(null);
  const [result, setResult] = useState<Uint8Array | null>(null);
  const settings = useMemo(
    () => ({ light: null, medium: { dpi: 120, q: 0.65 }, strong: { dpi: 85, q: 0.45 } })[level],
    [level],
  );

  const go = async () => {
    setResult(null);
    setProgress("Preparing…");
    try {
      const base = await build();
      const out = settings
        ? await rasterCompress(base, settings.dpi, settings.q, (d, t) => setProgress(`Compressing page ${d} of ${t}…`))
        : base;
      setResult(out);
    } catch (e: any) {
      notify(e?.message ?? e);
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Compress PDF</h3>
        <label className="radio">
          <input type="radio" checked={level === "light"} onChange={() => setLevel("light")} />
          <span>
            <b>Light</b> — clean up and re-pack. Keeps selectable text. Small savings.
          </span>
        </label>
        <label className="radio">
          <input type="radio" checked={level === "medium"} onChange={() => setLevel("medium")} />
          <span>
            <b>Recommended</b> — 120 dpi pages. Big savings for scans and photos; text becomes an image.
          </span>
        </label>
        <label className="radio">
          <input type="radio" checked={level === "strong"} onChange={() => setLevel("strong")} />
          <span>
            <b>Smallest</b> — 85 dpi, lower quality. Good for email attachments.
          </span>
        </label>
        <p className="muted">Original: {formatBytes(originalSize)}</p>
        {result && (
          <p>
            Result: <b>{formatBytes(result.length)}</b>{" "}
            <span className="muted">({Math.round((1 - result.length / originalSize) * 100)}% smaller)</span>
          </p>
        )}
        {progress && <p className="muted">{progress}</p>}
        <div className="row">
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            Close
          </button>
          <button className="btn" onClick={go} disabled={!!progress}>
            Compress
          </button>
          <button
            className="btn primary"
            disabled={!result}
            onClick={() => downloadBlob(new Blob([result!], { type: "application/pdf" }), `${baseName(name)}-compressed.pdf`)}
          >
            Download
          </button>
        </div>
      </div>
    </div>
  );
}
