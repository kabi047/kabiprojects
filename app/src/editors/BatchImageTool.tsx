import { useState } from "react";
import { baseName, canvasToBlob, downloadBlob, formatBytes, loadImage } from "../utils";

type Item = { file: File; out?: Blob; error?: string };

export default function BatchImageTool() {
  const [items, setItems] = useState<Item[]>([]);
  const [format, setFormat] = useState<"image/jpeg" | "image/png" | "image/webp">("image/jpeg");
  const [quality, setQuality] = useState(0.75);
  const [maxSide, setMaxSide] = useState(1920);
  const [running, setRunning] = useState(false);

  const add = (files: FileList | null) =>
    setItems((xs) => [...xs, ...Array.from(files ?? []).filter((f) => f.type.startsWith("image/")).map((file) => ({ file }))]);

  const process = async () => {
    setRunning(true);
    const out: Item[] = [];
    for (const it of items) {
      const url = URL.createObjectURL(it.file);
      try {
        const img = await loadImage(url);
        let w = img.naturalWidth, h = img.naturalHeight;
        if (maxSide > 0 && Math.max(w, h) > maxSide) {
          const s = maxSide / Math.max(w, h);
          w = Math.round(w * s);
          h = Math.round(h * s);
        }
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d")!;
        if (format === "image/jpeg") {
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, w, h);
        }
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, w, h);
        out.push({ file: it.file, out: await canvasToBlob(c, format, quality) });
      } catch (e: any) {
        out.push({ file: it.file, error: e.message });
      } finally {
        URL.revokeObjectURL(url);
      }
      setItems([...out, ...items.slice(out.length)]);
    }
    setRunning(false);
  };

  const ext = format === "image/png" ? "png" : format === "image/webp" ? "webp" : "jpg";
  const downloadAll = async () => {
    for (const it of items) {
      if (!it.out) continue;
      downloadBlob(it.out, `${baseName(it.file.name)}.${ext}`);
      await new Promise((r) => setTimeout(r, 250));
    }
  };
  const before = items.reduce((s, i) => s + i.file.size, 0);
  const after = items.reduce((s, i) => s + (i.out?.size ?? 0), 0);

  return (
    <div className="editor batch-tool">
      <div className="toolbar">
        <div className="group">
          <label className="btn primary">
            Add images
            <input type="file" accept="image/*" multiple hidden onChange={(e) => add(e.target.files)} />
          </label>
          <button className="btn" onClick={() => setItems([])} disabled={!items.length}>Clear</button>
        </div>
        <div className="group">
          <span className="group-label">Convert to</span>
          <select value={format} onChange={(e) => setFormat(e.target.value as any)}>
            <option value="image/jpeg">JPG</option>
            <option value="image/png">PNG</option>
            <option value="image/webp">WebP</option>
          </select>
          {format !== "image/png" && (
            <label>
              Quality {Math.round(quality * 100)}%
              <input type="range" min={0.1} max={1} step={0.05} value={quality} onChange={(e) => setQuality(+e.target.value)} />
            </label>
          )}
          <label>
            Max size
            <select value={maxSide} onChange={(e) => setMaxSide(+e.target.value)}>
              <option value={0}>Keep original</option>
              <option value={3840}>3840 px (4K)</option>
              <option value={1920}>1920 px (Full HD)</option>
              <option value={1280}>1280 px</option>
              <option value={800}>800 px</option>
            </select>
          </label>
        </div>
        <div className="group">
          <button className="btn primary" onClick={process} disabled={!items.length || running}>{running ? "Working…" : "Process"}</button>
          <button className="btn" onClick={downloadAll} disabled={!items.some((i) => i.out)}>Download all</button>
        </div>
      </div>
      <div className="batch-list">
        {!items.length && <p className="muted">Add images to compress, resize or convert them all at once.</p>}
        {items.map((it, i) => (
          <div key={i} className="batch-row">
            <span className="grow">{it.file.name}</span>
            <span className="muted">{formatBytes(it.file.size)}</span>
            {it.out && (
              <>
                <span>→ {formatBytes(it.out.size)}</span>
                <span className={it.out.size < it.file.size ? "good" : "bad"}>
                  {Math.round((1 - it.out.size / it.file.size) * 100)}%
                </span>
                <button className="btn small" onClick={() => downloadBlob(it.out!, `${baseName(it.file.name)}.${ext}`)}>Download</button>
              </>
            )}
            {it.error && <span className="bad">{it.error}</span>}
          </div>
        ))}
        {after > 0 && (
          <p>
            Total: {formatBytes(before)} → <b>{formatBytes(after)}</b>
          </p>
        )}
      </div>
    </div>
  );
}
