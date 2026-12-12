import { useEffect, useMemo, useRef, useState } from "react";
import { marked } from "marked";
import { EditorView, basicSetup } from "codemirror";
import { Compartment, EditorState } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { oneDarkHighlightStyle } from "./cmTheme";
import { syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { baseName, extOf, escapeHtml } from "../utils";
import { saveFile } from "../platform";
import { ask } from "../dialogs";
import { htmlToPdf } from "../renderPdf";

const LANG_NAMES: Record<string, string> = { env: "Properties files", conf: "Properties files", cfg: "Properties files", log: "" };

export default function TextEditor({ file }: { file: File }) {
  const [text, setText] = useState<string | null>(null);
  const [wrap, setWrap] = useState(true);
  const [fontSize, setFontSize] = useState(14);
  const [message, setMessage] = useState<string | null>(null);
  const [langName, setLangName] = useState("Plain text");
  const ext = extOf(file.name);
  const isMd = ext === "md" || ext === "markdown";
  const isJson = ext === "json" || file.type.includes("json");
  const [preview, setPreview] = useState(isMd);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const comps = useRef({ wrap: new Compartment(), lang: new Compartment(), font: new Compartment() });

  useEffect(() => {
    let cancelled = false;
    file.text().then((t) => {
      if (cancelled || !host.current) return;
      setText(t);
      const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      const v = new EditorView({
        parent: host.current,
        state: EditorState.create({
          doc: t,
          extensions: [
            basicSetup,
            keymap.of([indentWithTab, { key: "Mod-s", preventDefault: true, run: () => (save(), true) }]),
            syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle, { fallback: true }),
            comps.current.wrap.of(EditorView.lineWrapping),
            comps.current.lang.of([]),
            comps.current.font.of(EditorView.theme({ "&": { fontSize: "14px" } })),
            EditorView.updateListener.of((u) => u.docChanged && setText(u.state.doc.toString())),
          ],
        }),
      });
      view.current = v;
      const name = LANG_NAMES[ext] ?? null;
      const desc = name === "" ? null : name ? languages.find((l) => l.name === name) : LanguageDescription.matchFilename(languages, file.name);
      if (desc) {
        setLangName(desc.name);
        desc.load().then((support) => v.dispatch({ effects: comps.current.lang.reconfigure(support) }));
      }
    });
    return () => {
      cancelled = true;
      view.current?.destroy();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  useEffect(() => {
    view.current?.dispatch({ effects: comps.current.wrap.reconfigure(wrap ? EditorView.lineWrapping : []) });
  }, [wrap]);
  useEffect(() => {
    view.current?.dispatch({ effects: comps.current.font.reconfigure(EditorView.theme({ "&": { fontSize: fontSize + "px" } })) });
  }, [fontSize]);

  const stats = useMemo(() => {
    const t = text ?? "";
    return { lines: t ? t.split("\n").length : 0, words: t.trim() ? t.trim().split(/\s+/).length : 0, chars: t.length };
  }, [text]);

  const html = useMemo(() => (isMd && preview && text != null ? (marked.parse(text) as string) : ""), [isMd, preview, text]);

  const flash = (m: string) => {
    setMessage(m);
    setTimeout(() => setMessage(null), 2500);
  };

  const current = () => view.current?.state.doc.toString() ?? text ?? "";

  const replaceAllText = (next: string) => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: next } });
  };

  const formatJson = (indent: number | undefined) => {
    try {
      replaceAllText(JSON.stringify(JSON.parse(current()), null, indent));
      flash(indent ? "Formatted" : "Minified");
    } catch (e: any) {
      flash("Invalid JSON: " + e.message);
    }
  };

  /** Apply to the selection, or the whole text when nothing is selected. */
  const transform = (fn: (s: string) => string) => {
    const v = view.current;
    if (!v) return;
    const sel = v.state.selection.main;
    if (sel.empty) replaceAllText(fn(current()));
    else v.dispatch({ changes: { from: sel.from, to: sel.to, insert: fn(v.state.sliceDoc(sel.from, sel.to)) } });
    v.focus();
  };

  const save = async (asExt?: string) => {
    const name = asExt ? `${baseName(file.name)}.${asExt}` : file.name;
    let content = current();
    let type = file.type || "text/plain";
    if (asExt === "html" && isMd) {
      content = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(baseName(file.name))}</title></head><body>${marked.parse(content)}</body></html>`;
      type = "text/html";
    }
    await saveFile(new Blob([content], { type }), name);
  };

  const savePdf = async () => {
    const body = isMd ? (marked.parse(current()) as string) : `<pre>${escapeHtml(current())}</pre>`;
    const bytes = await htmlToPdf(body, { css: "pre{white-space:pre-wrap;font-size:12px}" });
    await saveFile(new Blob([bytes], { type: "application/pdf" }), `${baseName(file.name)}.pdf`);
  };

  return (
    <div className="editor text-editor">
      <div className="toolbar">
        <div className="group">
          <button className="btn" onClick={() => view.current && openSearchPanel(view.current)}>Find & replace</button>
          <button className={"btn" + (wrap ? " on" : "")} onClick={() => setWrap(!wrap)}>Wrap</button>
          <button className="btn" onClick={() => setFontSize((s) => Math.max(10, s - 1))} aria-label="Smaller text">A−</button>
          <button className="btn" onClick={() => setFontSize((s) => Math.min(28, s + 1))} aria-label="Bigger text">A+</button>
        </div>
        <div className="group">
          <span className="group-label">Text</span>
          <button className="btn" onClick={() => transform((s) => s.toUpperCase())}>UPPER</button>
          <button className="btn" onClick={() => transform((s) => s.toLowerCase())}>lower</button>
          <button className="btn" onClick={() => transform((s) => s.split("\n").map((l) => l.trimEnd()).join("\n"))}>Trim spaces</button>
          <button className="btn" onClick={() => transform((s) => s.split("\n").sort((a, b) => a.localeCompare(b)).join("\n"))}>Sort lines</button>
          <button className="btn" onClick={() => transform((s) => Array.from(new Set(s.split("\n"))).join("\n"))}>Remove duplicates</button>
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
              <button onClick={savePdf}>PDF (.pdf)</button>
              <button
                onClick={async () => {
                  const e = await ask("File extension (e.g. py, json, csv):", ext || "txt");
                  if (e) save(e.replace(/^\./, ""));
                }}
              >
                Other…
              </button>
            </div>
          </details>
        </div>
      </div>
      <div className={"text-body" + (isMd && preview ? " split" : "")}>
        <div ref={host} className="cm-host" />
        {isMd && preview && <div className="md-preview" dangerouslySetInnerHTML={{ __html: html }} />}
      </div>
      <div className="statusbar muted small">
        {text == null ? "Opening…" : `${langName} · ${stats.lines} lines · ${stats.words} words · ${stats.chars} characters`}
        {message && <span className="flash"> · {message}</span>}
      </div>
    </div>
  );
}
