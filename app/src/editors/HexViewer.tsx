import { useEffect, useState } from "react";

const ROW = 16;
const MAX_ROWS = 4096; // 64 KB shown at a time

export default function HexViewer({ file }: { file: File }) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [offset, setOffset] = useState(0);
  const chunk = ROW * MAX_ROWS;

  useEffect(() => {
    file
      .slice(offset, offset + chunk)
      .arrayBuffer()
      .then((b) => setBytes(new Uint8Array(b)));
  }, [file, offset, chunk]);

  if (!bytes) return <div className="loading">Reading…</div>;

  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += ROW) {
    const row = bytes.subarray(i, i + ROW);
    const hex = Array.from(row, (b) => b.toString(16).padStart(2, "0")).join(" ").padEnd(ROW * 3 - 1);
    const ascii = Array.from(row, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("");
    lines.push(`${(offset + i).toString(16).padStart(8, "0")}  ${hex}  ${ascii}`);
  }

  return (
    <div className="editor hex-viewer">
      <div className="toolbar">
        <div className="group">
          <span className="muted small">
            This file type has no visual editor. Showing raw bytes. Use “Open with → Text” if it's actually text.
          </span>
        </div>
        {file.size > chunk && (
          <div className="group">
            <button className="btn" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - chunk))}>◀ Prev</button>
            <span className="muted small">
              {(offset / 1024).toFixed(0)}–{(Math.min(file.size, offset + chunk) / 1024).toFixed(0)} KB of {(file.size / 1024).toFixed(0)} KB
            </span>
            <button className="btn" disabled={offset + chunk >= file.size} onClick={() => setOffset(offset + chunk)}>Next ▶</button>
          </div>
        )}
      </div>
      <pre className="hex">{lines.join("\n")}</pre>
    </div>
  );
}
