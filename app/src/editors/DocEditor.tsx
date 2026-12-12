import { useEffect, useRef, useState } from "react";
import { loadAsHtml } from "../engines/docLoad";
import { htmlToDocx, htmlToMarkdown } from "../docxExport";
import { baseName, downloadBlob, escapeHtml, extOf, printHtml } from "../utils";
import { ask } from "../dialogs";

const saveSelection = () => { const s = window.getSelection(); return s && s.rangeCount ? s.getRangeAt(0).cloneRange() : null; };
const restoreSelection = (r: Range | null) => { if (!r) return; const s = window.getSelection()!; s.removeAllRanges(); s.addRange(r); };

const exec = (cmd: string, value?: string) => document.execCommand(cmd, false, value);

export default function DocEditor({ file }: { file: File }) {
  const editor = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | undefined>();
  const [loaded, setLoaded] = useState(false);
  const [words, setWords] = useState(0);

  useEffect(() => {
    loadAsHtml(file)
      .then(({ html, note }) => {
        editor.current!.innerHTML = html || "<p><br></p>";
        setNote(note);
        setLoaded(true);
        countWords();
      })
      .catch((e) => setError("Couldn't open this document: " + (e?.message ?? e)));
  }, [file]);

  const countWords = () => {
    const t = editor.current?.innerText ?? "";
    setWords(t.trim() ? t.trim().split(/\s+/).length : 0);
  };

  const name = baseName(file.name);
  const save = async (kind: "docx" | "pdf" | "html" | "md" | "txt") => {
    const el = editor.current!;
    if (kind === "docx") downloadBlob(await htmlToDocx(el), `${name}.docx`);
    else if (kind === "pdf") await printHtml(name, el.innerHTML);
    else if (kind === "html")
      downloadBlob(
        new Blob([`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(name)}</title></head><body>${el.innerHTML}</body></html>`], { type: "text/html" }),
        `${name}.html`,
      );
    else if (kind === "md") downloadBlob(new Blob([htmlToMarkdown(el)], { type: "text/markdown" }), `${name}.md`);
    else downloadBlob(new Blob([el.innerText], { type: "text/plain" }), `${name}.txt`);
  };

  const insertImage = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        editor.current!.focus();
        exec("insertHTML", `<img src="${r.result}" style="max-width:100%">`);
      };
      r.readAsDataURL(f);
    };
    input.click();
  };

  const insertTable = async () => {
    const sel = saveSelection();
    const r = await ask("Rows?", "3");
    if (r == null) return;
    const c = await ask("Columns?", "3");
    if (c == null) return;
    const rows = Math.max(1, Math.min(50, +r || 1));
    const cols = Math.max(1, Math.min(20, +c || 1));
    restoreSelection(sel);
    const row = "<tr>" + "<td><br></td>".repeat(cols) + "</tr>";
    exec("insertHTML", `<table style="border-collapse:collapse;width:100%">${row.repeat(rows)}</table><p><br></p>`);
  };

  if (error) return <div className="error">{error}</div>;

  return (
    <div className="editor doc-editor">
      <div className="toolbar" onMouseDown={(e) => (e.target as HTMLElement).tagName === "BUTTON" && e.preventDefault()}>
        <div className="group">
          <button className="btn" onClick={() => exec("undo")} title="Undo">↶</button>
          <button className="btn" onClick={() => exec("redo")} title="Redo">↷</button>
        </div>
        <div className="group">
          <select onChange={(e) => { exec("formatBlock", e.target.value); e.target.value = ""; }} defaultValue="">
            <option value="" disabled>Style</option>
            <option value="P">Normal text</option>
            <option value="H1">Heading 1</option>
            <option value="H2">Heading 2</option>
            <option value="H3">Heading 3</option>
            <option value="BLOCKQUOTE">Quote</option>
            <option value="PRE">Code</option>
          </select>
          <button className="btn" onClick={() => exec("bold")}><b>B</b></button>
          <button className="btn" onClick={() => exec("italic")}><i>I</i></button>
          <button className="btn" onClick={() => exec("underline")}><u>U</u></button>
          <button className="btn" onClick={() => exec("strikeThrough")}><s>S</s></button>
          <label title="Text colour" className="color-pick">A<input type="color" onChange={(e) => exec("foreColor", e.target.value)} /></label>
          <label title="Highlight" className="color-pick hl">H<input type="color" defaultValue="#fff59d" onChange={(e) => exec("hiliteColor", e.target.value)} /></label>
          <button className="btn" onClick={() => exec("removeFormat")} title="Clear formatting">⌫ fmt</button>
        </div>
        <div className="group">
          <button className="btn" onClick={() => exec("insertUnorderedList")}>• List</button>
          <button className="btn" onClick={() => exec("insertOrderedList")}>1. List</button>
          <button className="btn" onClick={() => exec("justifyLeft")} title="Align left">⯇</button>
          <button className="btn" onClick={() => exec("justifyCenter")} title="Centre">≡</button>
          <button className="btn" onClick={() => exec("justifyRight")} title="Align right">⯈</button>
        </div>
        <div className="group">
          <button className="btn" onMouseDown={(e) => e.preventDefault()} onClick={async () => { const sel = saveSelection(); const u = await ask("Link address:", "https://"); restoreSelection(sel); if (u) exec("createLink", u); }}>Link</button>
          <button className="btn" onClick={insertImage}>Image</button>
          <button className="btn" onClick={insertTable}>Table</button>
          <button className="btn" onClick={() => exec("insertHorizontalRule")}>―</button>
        </div>
        <div className="group">
          <span className="group-label">Save as</span>
          <button className="btn primary" onClick={() => save("docx")}>Word</button>
          <button className="btn" onClick={() => save("pdf")}>PDF</button>
          <details className="menu">
            <summary className="btn">More ▾</summary>
            <div className="menu-items">
              <button onClick={() => save("html")}>Web page (.html)</button>
              <button onClick={() => save("md")}>Markdown (.md)</button>
              <button onClick={() => save("txt")}>Plain text (.txt)</button>
            </div>
          </details>
        </div>
      </div>
      {note && <div className="note">{note}</div>}
      <div className="doc-scroll">
        <div
          ref={editor}
          className="doc-page"
          contentEditable
          suppressContentEditableWarning
          spellCheck
          onInput={countWords}
          hidden={!loaded}
        />
        {!loaded && <div className="loading">Opening document…</div>}
      </div>
      <div className="statusbar muted small">{words} words</div>
    </div>
  );
}
