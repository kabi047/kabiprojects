import { useEffect, useMemo, useRef, useState } from "react";
import { marked } from "marked";
import { baseName, downloadBlob, extOf, printHtml, escapeHtml } from "../utils";

export default function TextEditor({ file }: { file: File }) {
  const [text, setText] = useState<string | null>(null);
  const [wrap, setWrap] = useState(true);
  const [fontSize, setFontSize] = useState(14);
  const [findOpen, setFindOpen] = useState(false);
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const ext = extOf(file.name);
  const isMd = ext === "md" || ext === "markdown";
  const isJson = ext === "json" || file.type.includes("json");
  const [preview, setPreview] = useState(isMd);
  const area = useRef<HTMLTextAreaElement>(null);
  const findInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    file.text().then(setText);
  }, [file]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "f" || e.key === "h") && area.current?.offsetParent) {
        e.preventDefault();
        setFindOpen(true);
        setTimeout(() => findInput.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const stats = useMemo(() => {
    const t = text ?? "";
    return { lines: t ? t.split("\n").length : 0, words: t.trim() ? t.trim().split(/\s+/).length : 0, chars: t.length };
  }, [text]);

  const html = useMemo(() => (isMd && preview && text != null ? (marked.parse(text) as string) : ""), [isMd, preview, text]);

  const flash = (m: string) => {
    setMessage(m);
    setTimeout(() => setMessage(null), 2500);
  };

  const regex = () => new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), matchCase ? "g" : "gi");

  const findNext = () => {
    if (!find || text == null) return;
    const ta = area.current!;
    const hay = matchCase ? text : text.toLowerCase();
    const needle = matchCase ? find : find.toLowerCase();
    let i = hay.indexOf(needle, ta.selectionEnd);
    if (i < 0) i = hay.indexOf(needle);
    if (i < 0) return flash("Not found");
    ta.focus();
    ta.setSelectionRange(i, i + find.length);
    const line = text.slice(0, i).split("\n").length;
    ta.scrollTop = Math.max(0, (line - 5) * fontSize * 1.5);
  };

  const replaceAll = () => {
    if (!find || text == null) return;
    const n = (text.match(regex()) ?? []).length;
    setText(text.replace(regex(), () => replace));
    flash(`Replaced ${n} occurrence${n === 1 ? "" : "s"}`);
  };

  const formatJson = (indent: number | undefined) => {
    try {
      setText(JSON.stringify(JSON.parse(text ?? ""), null, indent));
      flash(indent ? "Formatted" : "Minified");
    } catch (e: any) {
      flash("Invalid JSON: " + e.message);
    }
  };

  const transform = (fn: (s: string) => string) => {
    const ta = area.current!;
    const { selectionStart: a, selectionEnd: b } = ta;
    if (a === b) setText(fn(text ?? ""));
    else setText(text!.slice(0, a) + fn(text!.slice(a, b)) + text!.slice(b));
  };

  const save = (asExt?: string) => {
    const name = asExt ? `${baseName(file.name)}.${asExt}` : file.name;
    let content = text ?? "";
    let type = file.type || "text/plain";
    if (asExt === "html" && isMd) {
      content = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(baseName(file.name))}</title></head><body>${marked.parse(content)}</body></html>`;
      type = "text/html";
    }
    downloadBlob(new Blob([content], { type }), name);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const ta = e.currentTarget;
      const { selectionStart: a, selectionEnd: b } = ta;
      const next = text!.slice(0, a) + "  " + text!.slice(b);
      setText(next);
      requestAnimationFrame(() => ta.setSelectionRange(a + 2, a + 2));
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "s") {
      e.preventDefault();
      save();
    }
  };

  if (text == null) return <div className="loading">Opening…</div>;

  return (
    <div className="editor text-editor">
      <div className="toolbar">
        <div className="group">
          <button className={"btn" + (findOpen ? " on" : "")} onClick={() => setFindOpen(!findOpen)}>Find & replace</button>
          <button className={"btn" + (wrap ? " on" : "")} onClick={() => setWrap(!wrap)}>Wrap</button>
          <button className="btn" onClick={() => setFontSize((s) => Math.max(10, s - 1))}>A−</button>
          <button className="btn" onClick={() => setFontSize((s) => Math.min(28, s + 1))}>A+</button>
        </div>
        <div className="group">
          <span className="group-label">Text</span>
          <button className="btn" onClick={() => transform((s) => s.toUpperCase())}>UPPER</button>
          <button className="btn" onClick={() => transform((s) => s.toLowerCase())}>lower</button>
          <button className="btn" onClick={() => transform((s) => s.split("\n").map((l) => l.trimEnd()).join("\n"))}>Trim spaces</button>
          <button className="btn" onClick={() => transform((s) => s.split("\n").sort((a, b) => a.localeCompare(b)).join("\n"))}>Sort lines</button>
        </div>
        {isJson && (
          <div className="group">
            <span className="group-label">JSON</span>
            <button className="btn" onClick={() => formatJson(2)}>Format</button>
            <button className="btn" onClick={() => formatJson(undefined)}>Minify</button>
          </div>
        )}
        {isMd && (
          <div className="group">
            <button className={"btn" + (preview ? " on" : "")} onClick={() => setPreview(!preview)}>Preview</button>
          </div>
        )}
        <div className="group">
          <span className="group-label">Save</span>
          <button className="btn primary" onClick={() => save()}>Save</button>
          <details className="menu">
            <summary className="btn">Save as ▾</summary>
            <div className="menu-items">
              <button onClick={() => save("txt")}>Plain text (.txt)</button>
              <button onClick={() => save("md")}>Markdown (.md)</button>
              <button onClick={() => save("html")}>{isMd ? "Web page from Markdown (.html)" : "HTML (.html)"}</button>
              <button onClick={() => printHtml(file.name, isMd ? (marked.parse(text) as string) : `<pre style="white-space:pre-wrap">${escapeHtml(text)}</pre>`)}>Print / PDF</button>
              <button onClick={() => { const e = prompt("File extension (e.g. py, json, csv):", ext || "txt"); if (e) save(e.replace(/^\./, "")); }}>Other…</button>
            </div>
          </details>
        </div>
      </div>
      {findOpen && (
        <div className="findbar">
          <input ref={findInput} placeholder="Find" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === "Enter" && findNext()} />
          <input placeholder="Replace with" value={replace} onChange={(e) => setReplace(e.target.value)} />
          <label className="small"><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> Match case</label>
          <button className="btn" onClick={findNext}>Next</button>
          <button className="btn" onClick={replaceAll}>Replace all</button>
          {find && <span className="muted small">{(text.match(regex()) ?? []).length} matches</span>}
        </div>
      )}
      <div className={"text-body" + (isMd && preview ? " split" : "")}>
        <textarea
          ref={area}
          className="code"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          spellCheck={isMd || ext === "txt"}
          wrap={wrap ? "soft" : "off"}
          style={{ fontSize, whiteSpace: wrap ? "pre-wrap" : "pre" }}
        />
        {isMd && preview && <div className="md-preview" dangerouslySetInnerHTML={{ __html: html }} />}
      </div>
      <div className="statusbar muted small">
        {stats.lines} lines · {stats.words} words · {stats.chars} characters
        {message && <span className="flash"> · {message}</span>}
      </div>
    </div>
  );
}
