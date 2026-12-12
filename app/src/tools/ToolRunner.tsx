import { useEffect, useMemo, useRef, useState } from "react";
import { CATEGORIES, type Opt, type Opts, type ToolDef, type ToolResult } from "./types";
import { toolAccepts } from "./index";
import { formatBytes } from "../utils";
import { saveFile, saveFiles, platform } from "../platform";
import { confirmBox } from "../dialogs";

type Props = {
  tool: ToolDef;
  initialFiles?: File[];
  onOpen: (files: File[]) => void;
};

const defaults = (opts: Opt[] = []) => Object.fromEntries(opts.map((o) => [o.key, "default" in o ? o.default : null]));

export default function ToolRunner({ tool, initialFiles = [], onOpen }: Props) {
  const [files, setFiles] = useState<File[]>(initialFiles);
  const [opts, setOpts] = useState<Opts>(() => defaults(tool.options));
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ msg: string; ratio?: number } | null>(null);
  const [result, setResult] = useState<ToolResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const cat = CATEGORIES.find((c) => c.id === tool.cat)!;
  const min = tool.min ?? 1;

  const add = (list: File[]) => {
    if (!list.length) return;
    const ok = list.filter((f) => toolAccepts(tool, f));
    const rejected = list.length - ok.length;
    setError(rejected ? `${rejected} file(s) skipped — ${tool.title} doesn't take that type.` : null);
    setResult(null);
    setFiles((cur) => (tool.multiple ? [...cur, ...ok] : ok.slice(0, 1)));
  };

  const move = (i: number, d: number) =>
    setFiles((cur) => {
      const n = [...cur];
      const j = i + d;
      if (j < 0 || j >= n.length) return cur;
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });

  const run = async () => {
    if (!tool.run) return;
    setRunning(true);
    setError(null);
    setResult(null);
    setProgress({ msg: "Starting…" });
    try {
      const r = await tool.run(files, opts, { progress: (msg, ratio) => setProgress({ msg, ratio }) });
      setResult(r);
    } catch (e: any) {
      console.error(e);
      setError(e?.message ?? String(e));
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const total = useMemo(() => files.reduce((s, f) => s + f.size, 0), [files]);
  const ready = files.length >= min && !running;

  useEffect(() => {
    // pasted files go to the visible tool
    const onPaste = (e: ClipboardEvent) => {
      const list = Array.from(e.clipboardData?.files ?? []);
      if (list.length && !(e.target as HTMLElement).closest("input,textarea,[contenteditable=true]")) {
        e.stopImmediatePropagation();
        add(list);
      }
    };
    window.addEventListener("paste", onPaste, true);
    return () => window.removeEventListener("paste", onPaste, true);
  });

  const saveAll = async () => {
    if (!result) return;
    if (result.files.length === 1) return saveFile(result.files[0].blob, result.files[0].name);
    await saveFiles(result.files);
  };

  const saveZip = async () => {
    if (!result) return;
    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();
    for (const f of result.files) zip.file(f.name, f.blob);
    await saveFile(await zip.generateAsync({ type: "blob" }), `${tool.id}-results.zip`);
  };

  const reset = async () => {
    if (result && !(await confirmBox("Start over? Results you haven't saved will be lost.", "Start over"))) return;
    setFiles([]);
    setResult(null);
    setError(null);
  };

  return (
    <div
      className={"tool-runner" + (over ? " over" : "")}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        add(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="tool-head" style={{ "--cat": cat.color } as React.CSSProperties}>
        <span className="tool-icon big">{tool.icon}</span>
        <div>
          <h1>{tool.title}</h1>
          <p className="muted">{tool.desc}</p>
        </div>
      </div>

      <div className="tool-body">
        <div className="tool-files">
          {files.length === 0 ? (
            <button className="dropzone" onClick={() => input.current?.click()}>
              <span className="dz-big">Select {tool.multiple ? "files" : "a file"}</span>
              <span className="muted">or drop {tool.multiple ? "them" : "it"} here</span>
            </button>
          ) : (
            <ul className="file-list">
              {files.map((f, i) => (
                <li key={i + f.name + f.size}>
                  <FileThumb file={f} />
                  <span className="fl-name" title={f.name}>
                    {f.name}
                  </span>
                  <span className="muted small">{formatBytes(f.size)}</span>
                  {tool.reorder && files.length > 1 && (
                    <>
                      <button className="icon-btn" disabled={i === 0 || running} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                      <button className="icon-btn" disabled={i === files.length - 1 || running} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
                    </>
                  )}
                  <button className="icon-btn" disabled={running} onClick={() => setFiles((c) => c.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="row">
            {(tool.multiple || files.length === 0) && files.length > 0 && (
              <button className="btn" onClick={() => input.current?.click()} disabled={running}>
                + Add more
              </button>
            )}
            {files.length > 0 && !tool.multiple && (
              <button className="btn" onClick={() => input.current?.click()} disabled={running}>
                Choose another file
              </button>
            )}
            {tool.camera && (
              <button className="btn" onClick={() => camera.current?.click()} disabled={running}>
                📷 {platform === "web" ? "Camera" : "Take photo"}
              </button>
            )}
            {files.length > 0 && <span className="muted small">{files.length} file(s) · {formatBytes(total)}</span>}
          </div>
          <input ref={input} type="file" hidden multiple={!!tool.multiple} accept={tool.accept === "*/*" ? undefined : tool.accept} onChange={(e) => (add(Array.from(e.target.files ?? [])), (e.target.value = ""))} />
          <input ref={camera} type="file" hidden accept="image/*" capture="environment" onChange={(e) => (add(Array.from(e.target.files ?? [])), (e.target.value = ""))} />
        </div>

        <aside className="tool-options">
          {(tool.options ?? []).filter((o) => !o.show || o.show(opts)).map((o) => (
            <OptionField key={o.key} opt={o} value={opts[o.key]} onChange={(v) => setOpts((s) => ({ ...s, [o.key]: v }))} />
          ))}
          <button className="btn primary run-btn" disabled={!ready} onClick={run}>
            {running ? "Working…" : files.length < min ? (min > 1 ? `Add at least ${min} files` : "Add a file to start") : tool.title}
          </button>
          {progress && (
            <div className="progress" role="status">
              <div className="bar">
                <div style={{ width: progress.ratio !== undefined ? `${Math.round(progress.ratio * 100)}%` : undefined }} className={progress.ratio === undefined ? "indeterminate" : ""} />
              </div>
              <span className="muted small">{progress.msg}</span>
            </div>
          )}
          {error && <p className="error-box">{error}</p>}
          <p className="muted small privacy-note">🔒 Processed on this device. Nothing is uploaded.</p>
        </aside>
      </div>

      {result && (
        <section className="results">
          <div className="results-head">
            <h2>✓ Done</h2>
            <div className="row">
              <button className="btn primary" onClick={saveAll}>
                {result.files.length > 1 ? `Save all ${result.files.length}` : "Save"}
              </button>
              {result.files.length > 1 && (
                <button className="btn" onClick={saveZip}>
                  Save as ZIP
                </button>
              )}
              <button className="btn" onClick={reset}>
                Start over
              </button>
            </div>
          </div>
          {result.note && <p className="note">{result.note}</p>}
          <ul className="file-list">
            {result.files.map((f, i) => (
              <li key={i}>
                <FileThumb file={f.blob} />
                <span className="fl-name" title={f.name}>
                  {f.name}
                </span>
                <span className="muted small">{formatBytes(f.blob.size)}</span>
                <button className="btn small" onClick={() => onOpen([new File([f.blob], f.name, { type: f.blob.type })])}>
                  Open
                </button>
                <button className="btn small" onClick={() => saveFile(f.blob, f.name)}>
                  Save
                </button>
              </li>
            ))}
          </ul>
          {result.view?.kind === "text" && <pre className="result-text">{result.view.text}</pre>}
          {result.view?.kind === "table" && (
            <div className="result-table">
              <table>
                <thead>
                  <tr>{result.view.rows[0].map((h) => <th key={h}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {result.view.rows.slice(1).map((r, i) => (
                    <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {result.view?.kind === "diff" && (
            <div className="diff">
              <div className="diff-head">
                <span className="del">− {result.view.names[0]}</span>
                <span className="add">+ {result.view.names[1]}</span>
              </div>
              {result.view.rows.slice(0, 5000).map((r, i) => (
                <div key={i} className={"diff-row " + r.kind}>
                  <span className="diff-mark">{r.kind === "add" ? "+" : r.kind === "del" ? "−" : " "}</span>
                  <span>{r.kind === "add" ? r.b : r.a}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function FileThumb({ file }: { file: Blob }) {
  const [url, setUrl] = useState<string | null>(null);
  const isImg = /^image\/(png|jpe?g|webp|gif|bmp|svg)/.test(file.type);
  useEffect(() => {
    if (!isImg || file.size > 25e6) return;
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file, isImg]);
  const name = (file as File).name ?? "";
  const ext = (name.split(".").pop() || file.type.split("/")[1] || "").slice(0, 4).toUpperCase();
  return url ? <img className="fthumb" src={url} alt="" /> : <span className="fthumb ext">{ext}</span>;
}

function OptionField({ opt, value, onChange }: { opt: Opt; value: any; onChange: (v: any) => void }) {
  const id = "opt-" + opt.key;
  switch (opt.type) {
    case "select":
      return (
        <label className="field" htmlFor={id}>
          <span>{opt.label}</span>
          <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
            {opt.choices.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      );
    case "checkbox":
      return (
        <label className="field check">
          <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
          <span>{opt.label}</span>
        </label>
      );
    case "range":
      return (
        <label className="field" htmlFor={id}>
          <span>
            {opt.label} <b>{opt.fmt ? opt.fmt(+value) : value}</b>
          </span>
          <input id={id} type="range" min={opt.min} max={opt.max} step={opt.step ?? 1} value={value} onChange={(e) => onChange(+e.target.value)} />
        </label>
      );
    case "number":
      return (
        <label className="field" htmlFor={id}>
          <span>{opt.label}</span>
          <input id={id} type="number" min={opt.min} max={opt.max} step={opt.step} value={value} onChange={(e) => onChange(e.target.value === "" ? "" : +e.target.value)} />
        </label>
      );
    case "color":
      return (
        <label className="field" htmlFor={id}>
          <span>{opt.label}</span>
          <input id={id} type="color" value={value} onChange={(e) => onChange(e.target.value)} />
        </label>
      );
    case "file":
      return (
        <label className="field" htmlFor={id}>
          <span>{opt.label}</span>
          <input id={id} type="file" accept={opt.accept} onChange={(e) => onChange(e.target.files?.[0] ?? null)} />
        </label>
      );
    default:
      return (
        <label className="field" htmlFor={id}>
          <span>{opt.label}</span>
          <input id={id} type={opt.type} value={value} placeholder={(opt as any).placeholder} autoComplete={opt.type === "password" ? "new-password" : "off"} onChange={(e) => onChange(e.target.value)} />
        </label>
      );
  }
}
