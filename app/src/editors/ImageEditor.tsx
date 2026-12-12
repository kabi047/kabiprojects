import { useEffect, useRef, useState } from "react";
import { PDFDocument } from "pdf-lib";
import { baseName, canvasToBlob, downloadBlob, formatBytes } from "../utils";
import { decodeImage } from "../engines/imageDecode";
import { ask } from "../dialogs";
import { appendImagesAsPages } from "../pdfTools";

type Mode = "none" | "crop" | "draw" | "text";
type Filters = { brightness: number; contrast: number; saturate: number; grayscale: number; sepia: number; blur: number };
const NO_FILTERS: Filters = { brightness: 100, contrast: 100, saturate: 100, grayscale: 0, sepia: 0, blur: 0 };
const filterCss = (f: Filters) =>
  `brightness(${f.brightness}%) contrast(${f.contrast}%) saturate(${f.saturate}%) grayscale(${f.grayscale}%) sepia(${f.sepia}%) blur(${f.blur}px)`;

function cloneCanvas(src: HTMLCanvasElement, w = src.width, h = src.height) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.drawImage(src, 0, 0, w, h);
  return c;
}

export default function ImageEditor({ file }: { file: File }) {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [history, setHistory] = useState<HTMLCanvasElement[]>([]);
  const [future, setFuture] = useState<HTMLCanvasElement[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("none");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [crop, setCrop] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [color, setColor] = useState("#e11d48");
  const [brush, setBrush] = useState(6);
  const [textSize, setTextSize] = useState(48);
  const [resizeW, setResizeW] = useState(0);
  const [resizeH, setResizeH] = useState(0);
  const [lockAspect, setLockAspect] = useState(true);
  const [format, setFormat] = useState<"image/png" | "image/jpeg" | "image/webp">("image/jpeg");
  const [quality, setQuality] = useState(0.8);
  const [estimate, setEstimate] = useState<number | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  const drawing = useRef<{ x: number; y: number } | null>(null);
  const drawTarget = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    decodeImage(file)
      .then((src) => {
        // copy so edits never touch a decoder-owned canvas
        const c = document.createElement("canvas");
        c.width = src.width || 1024;
        c.height = src.height || 768;
        c.getContext("2d")!.drawImage(src, 0, 0);
        setCanvas(c);
        const ext = file.name.toLowerCase();
        setFormat(ext.endsWith(".png") || ext.endsWith(".gif") || ext.endsWith(".svg") ? "image/png" : ext.endsWith(".webp") ? "image/webp" : "image/jpeg");
      })
      .catch((e) => setError(e.message || "This image can't be opened."));
  }, [file]);

  // Show the working canvas.
  useEffect(() => {
    if (!canvas || !holder.current) return;
    canvas.className = "img-canvas";
    holder.current.replaceChildren(canvas);
    setResizeW(canvas.width);
    setResizeH(canvas.height);
  }, [canvas]);

  // Live filter preview.
  useEffect(() => {
    if (canvas) canvas.style.filter = filterCss(filters);
  }, [canvas, filters]);

  // Estimated output size.
  useEffect(() => {
    if (!canvas) return;
    let alive = true;
    const t = setTimeout(async () => {
      const b = await canvasToBlob(flatten(canvas, format), format, quality);
      if (alive) setEstimate(b.size);
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [canvas, format, quality, history.length]);

  const commit = (next: HTMLCanvasElement) => {
    setHistory((h) => [...h.slice(-19), canvas!]);
    setFuture([]);
    setCanvas(next);
  };
  const undo = () => {
    if (!history.length) return;
    setFuture((f) => [canvas!, ...f]);
    setCanvas(history[history.length - 1]);
    setHistory((h) => h.slice(0, -1));
  };
  const redo = () => {
    if (!future.length) return;
    setHistory((h) => [...h, canvas!]);
    setCanvas(future[0]);
    setFuture((f) => f.slice(1));
  };

  const rotate = (deg: 90 | -90) => {
    const c = document.createElement("canvas");
    c.width = canvas!.height;
    c.height = canvas!.width;
    const ctx = c.getContext("2d")!;
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((deg * Math.PI) / 180);
    ctx.drawImage(canvas!, -canvas!.width / 2, -canvas!.height / 2);
    commit(c);
  };
  const flip = (h: boolean) => {
    const c = document.createElement("canvas");
    c.width = canvas!.width;
    c.height = canvas!.height;
    const ctx = c.getContext("2d")!;
    ctx.translate(h ? c.width : 0, h ? 0 : c.height);
    ctx.scale(h ? -1 : 1, h ? 1 : -1);
    ctx.drawImage(canvas!, 0, 0);
    commit(c);
  };
  const applyFilters = () => {
    const c = document.createElement("canvas");
    c.width = canvas!.width;
    c.height = canvas!.height;
    const ctx = c.getContext("2d")!;
    ctx.filter = filterCss(filters);
    ctx.drawImage(canvas!, 0, 0);
    setFilters(NO_FILTERS);
    commit(c);
  };
  const applyResize = () => {
    if (resizeW < 1 || resizeH < 1) return;
    // Step down in halves for better quality on big reductions.
    let cur = canvas!;
    while (cur.width / 2 > resizeW && cur.height / 2 > resizeH) cur = cloneCanvas(cur, Math.round(cur.width / 2), Math.round(cur.height / 2));
    const c = document.createElement("canvas");
    c.width = resizeW;
    c.height = resizeH;
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cur, 0, 0, resizeW, resizeH);
    commit(c);
  };
  const applyCrop = () => {
    if (!crop || crop.w < 2 || crop.h < 2) return;
    const c = document.createElement("canvas");
    c.width = Math.round(crop.w);
    c.height = Math.round(crop.h);
    c.getContext("2d")!.drawImage(canvas!, crop.x, crop.y, crop.w, crop.h, 0, 0, c.width, c.height);
    setCrop(null);
    setMode("none");
    commit(c);
  };

  /** Pointer position in image pixels. */
  const toImg = (e: React.PointerEvent) => {
    const r = (holder.current!.firstElementChild ?? canvas!).getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * canvas!.width,
      y: ((e.clientY - r.top) / r.height) * canvas!.height,
    };
  };

  const onDown = async (e: React.PointerEvent) => {
    if (!canvas || mode === "none") return;
    const p = toImg(e);
    if (mode !== "text") (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (mode === "crop") {
      drawing.current = p;
      setCrop({ x: p.x, y: p.y, w: 0, h: 0 });
    } else if (mode === "draw") {
      const c = cloneCanvas(canvas);
      commit(c);
      drawTarget.current = c;
      drawing.current = p;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, brush / 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (mode === "text") {
      const text = await ask("Text to add:");
      if (!text) return;
      const c = cloneCanvas(canvas);
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = color;
      ctx.font = `bold ${textSize}px system-ui, "Noto Sans", sans-serif`;
      ctx.textBaseline = "top";
      text.split("\n").forEach((l, i) => ctx.fillText(l, p.x, p.y + i * textSize * 1.2));
      commit(c);
    }
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drawing.current || !canvas) return;
    const p = toImg(e);
    if (mode === "crop") {
      const s = drawing.current;
      setCrop({
        x: Math.max(0, Math.min(s.x, p.x)),
        y: Math.max(0, Math.min(s.y, p.y)),
        w: Math.min(canvas.width, Math.max(s.x, p.x)) - Math.max(0, Math.min(s.x, p.x)),
        h: Math.min(canvas.height, Math.max(s.y, p.y)) - Math.max(0, Math.min(s.y, p.y)),
      });
    } else if (mode === "draw" && drawTarget.current) {
      const ctx = drawTarget.current.getContext("2d")!;
      ctx.strokeStyle = color;
      ctx.lineWidth = brush;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(drawing.current.x, drawing.current.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      drawing.current = p;
    }
  };
  const onUp = () => (drawing.current = null);

  const exportImage = async () => {
    const blob = await canvasToBlob(flatten(withFilters(canvas!, filters), format), format, quality);
    const ext = format === "image/png" ? "png" : format === "image/webp" ? "webp" : "jpg";
    downloadBlob(blob, `${baseName(file.name)}-edited.${ext}`);
  };
  const exportPdf = async () => {
    const blob = await canvasToBlob(flatten(withFilters(canvas!, filters), "image/jpeg"), "image/jpeg", 0.9);
    const doc = await PDFDocument.create();
    await appendImagesAsPages(doc, [new File([blob], "page.jpg", { type: "image/jpeg" })]);
    downloadBlob(new Blob([await doc.save()], { type: "application/pdf" }), `${baseName(file.name)}.pdf`);
  };

  if (error) return <div className="error">{error}</div>;
  if (!canvas) return <div className="loading">Loading image…</div>;

  const pct = (v: number, total: number) => `${(v / total) * 100}%`;

  return (
    <div className="editor image-editor">
      <div className="toolbar">
        <div className="group">
          <button className="btn" onClick={undo} disabled={!history.length}>Undo</button>
          <button className="btn" onClick={redo} disabled={!future.length}>Redo</button>
        </div>
        <div className="group">
          <span className="group-label">Transform</span>
          <button className="btn" onClick={() => rotate(-90)} title="Rotate left">⟲</button>
          <button className="btn" onClick={() => rotate(90)} title="Rotate right">⟳</button>
          <button className="btn" onClick={() => flip(true)}>Flip ↔</button>
          <button className="btn" onClick={() => flip(false)}>Flip ↕</button>
        </div>
        <div className="group">
          <span className="group-label">Tools</span>
          <button className={"btn" + (mode === "crop" ? " on" : "")} onClick={() => { setMode(mode === "crop" ? "none" : "crop"); setCrop(null); }}>Crop</button>
          {mode === "crop" && <button className="btn primary" onClick={applyCrop} disabled={!crop}>Apply crop</button>}
          <button className={"btn" + (mode === "draw" ? " on" : "")} onClick={() => setMode(mode === "draw" ? "none" : "draw")}>Draw</button>
          <button className={"btn" + (mode === "text" ? " on" : "")} onClick={() => setMode(mode === "text" ? "none" : "text")}>Text</button>
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} title="Colour" />
          {mode === "draw" && (
            <label>Brush <input type="range" min={1} max={60} value={brush} onChange={(e) => setBrush(+e.target.value)} /></label>
          )}
          {mode === "text" && (
            <label>Size <input type="number" min={8} max={400} value={textSize} onChange={(e) => setTextSize(+e.target.value || 24)} style={{ width: 60 }} /></label>
          )}
        </div>
      </div>

      <div className="image-body">
        <div className="image-stage">
          <div className={"canvas-wrap mode-" + mode} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}>
            <div ref={holder} />
            {crop && (
              <div
                className="crop-rect"
                style={{
                  left: pct(crop.x, canvas.width),
                  top: pct(crop.y, canvas.height),
                  width: pct(crop.w, canvas.width),
                  height: pct(crop.h, canvas.height),
                }}
              />
            )}
          </div>
          <p className="muted small">
            {canvas.width} × {canvas.height} px
            {mode === "crop" && " · drag on the image to choose the area to keep"}
            {mode === "text" && " · click where the text should go"}
          </p>
        </div>

        <aside className="side-panel">
          <section>
            <h4>Resize</h4>
            <div className="row">
              <input type="number" value={resizeW} min={1} onChange={(e) => {
                const w = +e.target.value;
                setResizeW(w);
                if (lockAspect) setResizeH(Math.round((w * canvas.height) / canvas.width));
              }} />
              ×
              <input type="number" value={resizeH} min={1} onChange={(e) => {
                const h = +e.target.value;
                setResizeH(h);
                if (lockAspect) setResizeW(Math.round((h * canvas.width) / canvas.height));
              }} />
            </div>
            <label className="small"><input type="checkbox" checked={lockAspect} onChange={(e) => setLockAspect(e.target.checked)} /> Keep proportions</label>
            <div className="row">
              {[25, 50, 75].map((p) => (
                <button key={p} className="btn small" onClick={() => { setResizeW(Math.round((canvas.width * p) / 100)); setResizeH(Math.round((canvas.height * p) / 100)); }}>{p}%</button>
              ))}
              <button className="btn primary small" onClick={applyResize}>Apply</button>
            </div>
          </section>

          <section>
            <h4>Adjust</h4>
            {(
              [
                ["brightness", "Brightness", 0, 200],
                ["contrast", "Contrast", 0, 200],
                ["saturate", "Saturation", 0, 300],
                ["grayscale", "Black & white", 0, 100],
                ["sepia", "Sepia", 0, 100],
                ["blur", "Blur", 0, 20],
              ] as [keyof Filters, string, number, number][]
            ).map(([k, label, min, max]) => (
              <label key={k} className="slider">
                <span>{label}</span>
                <input type="range" min={min} max={max} value={filters[k]} onChange={(e) => setFilters({ ...filters, [k]: +e.target.value })} />
              </label>
            ))}
            <div className="row">
              <button className="btn small" onClick={() => setFilters(NO_FILTERS)}>Reset</button>
              <button className="btn primary small" onClick={applyFilters}>Apply</button>
            </div>
          </section>

          <section>
            <h4>Save / convert / compress</h4>
            <div className="row">
              <select value={format} onChange={(e) => setFormat(e.target.value as any)}>
                <option value="image/jpeg">JPG</option>
                <option value="image/png">PNG</option>
                <option value="image/webp">WebP</option>
              </select>
              {format !== "image/png" && (
                <label className="slider grow">
                  <span>Quality {Math.round(quality * 100)}%</span>
                  <input type="range" min={0.1} max={1} step={0.05} value={quality} onChange={(e) => setQuality(+e.target.value)} />
                </label>
              )}
            </div>
            <p className="muted small">
              Original {formatBytes(file.size)} → about <b>{estimate != null ? formatBytes(estimate) : "…"}</b>
            </p>
            <div className="row">
              <button className="btn primary" onClick={exportImage}>Download image</button>
              <button className="btn" onClick={exportPdf}>Save as PDF</button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

function withFilters(c: HTMLCanvasElement, f: Filters) {
  if (filterCss(f) === filterCss(NO_FILTERS)) return c;
  const out = document.createElement("canvas");
  out.width = c.width;
  out.height = c.height;
  const ctx = out.getContext("2d")!;
  ctx.filter = filterCss(f);
  ctx.drawImage(c, 0, 0);
  return out;
}

/** JPEG has no transparency — paint a white background so it doesn't turn black. */
function flatten(c: HTMLCanvasElement, format: string) {
  if (format !== "image/jpeg") return c;
  const out = document.createElement("canvas");
  out.width = c.width;
  out.height = c.height;
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(c, 0, 0);
  return out;
}
