import { useEffect, useMemo, useState } from "react";
import type JSZipType from "jszip";
import { formatBytes } from "../utils";
import { saveFile, saveFiles } from "../platform";

type Entry = { path: string; size: number; date: Date; obj: JSZipType.JSZipObject };

export default function ZipViewer({ file, onOpen }: { file: File; onOpen: (files: File[]) => void }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const JSZip = (await import("jszip")).default;
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      setEntries(
        Object.values(zip.files)
          .filter((e) => !e.dir)
          .map((e) => ({ path: e.name, size: (e as any)._data?.uncompressedSize ?? 0, date: e.date, obj: e }))
          .sort((a, b) => a.path.localeCompare(b.path)),
      );
    })().catch((e) => setError("This archive can't be read: " + e.message));
  }, [file]);

  const shown = useMemo(() => (entries ?? []).filter((e) => e.path.toLowerCase().includes(filter.toLowerCase())), [entries, filter]);
  const toFile = async (e: Entry) => new File([await e.obj.async("blob")], e.path.split("/").pop()!, { type: "" });

  const extractAll = async () => {
    setBusy(true);
    try {
      const list = [];
      for (const e of shown) list.push({ name: e.path.replace(/\.\.\//g, ""), blob: await e.obj.async("blob") });
      await saveFiles(list);
    } finally {
      setBusy(false);
    }
  };

  if (error) return <div className="loading bad">{error}</div>;
  if (!entries) return <div className="loading">Reading archive…</div>;
  const total = entries.reduce((s, e) => s + e.size, 0);

  return (
    <div className="editor zip-viewer">
      <div className="toolbar">
        <div className="group">
          <input className="search" placeholder="Filter files" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <span className="muted small">
            {entries.length} files · {formatBytes(total)} unpacked
          </span>
        </div>
        <div className="group">
          <button className="btn primary" disabled={busy} onClick={extractAll}>
            {busy ? "Extracting…" : filter ? `Extract ${shown.length} shown` : "Extract all"}
          </button>
        </div>
      </div>
      <div className="zip-list">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Size</th>
              <th>Modified</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, 3000).map((e) => (
              <tr key={e.path}>
                <td className="zip-path">{e.path}</td>
                <td className="muted">{formatBytes(e.size)}</td>
                <td className="muted small">{e.date?.toLocaleDateString?.()}</td>
                <td className="row end">
                  <button className="btn small" onClick={async () => onOpen([await toFile(e)])}>Open</button>
                  <button className="btn small" onClick={async () => saveFile(await e.obj.async("blob"), e.path.split("/").pop()!)}>Save</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length > 3000 && <p className="muted">Showing the first 3000 — use the filter to find others.</p>}
      </div>
    </div>
  );
}
