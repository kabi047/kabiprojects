import { useEffect, useRef, useState } from "react";
import { marked } from "marked";
import JSZip from "jszip";
import { htmlToDocx, htmlToMarkdown } from "../docxExport";
import { baseName, downloadBlob, escapeHtml, extOf, printHtml } from "../utils";

/** Convert whatever document we were given into editable HTML. */
async function loadAsHtml(file: File): Promise<{ html: string; note?: string }> {
  const ext = extOf(file.name);
  if (ext === "docx") {
    const mammoth: any = (await import("mammoth")).default ?? (await import("mammoth"));
    const res = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
    const lost = res.messages.filter((m: any) => m.type === "warning").length;
    return { html: res.value, note: lost ? "Some advanced Word formatting (e.g. text boxes, exact fonts) isn't shown." : undefined };
  }
  if (ext === "md" || ext === "markdown") return { html: await marked.parse(await file.text()) };
  if (ext === "html" || ext === "htm") {
    const doc = new DOMParser().parseFromString(await file.text(), "text/html");
    doc.querySelectorAll("script, style, link, meta").forEach((n) => n.remove());
    return { html: doc.body.innerHTML };
  }
  if (ext === "odt") {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const xml = await zip.file("content.xml")?.async("string");
    if (!xml) throw new Error("Not a valid OpenDocument file");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const out: string[] = [];
    doc.querySelectorAll("h, p, list-item").forEach((n) => {
      if (n.localName === "list-item") return;
      const text = escapeHtml(n.textContent ?? "");
      if (n.localName === "h") out.push(`<h${n.getAttribute("text:outline-level") ?? 2}>${text}</h${n.getAttribute("text:outline-level") ?? 2}>`);
      else out.push(`<p>${text || "<br>"}</p>`);
    });
    return { html: out.join(""), note: "OpenDocument opened as plain paragraphs (formatting simplified)." };
  }
  if (ext === "rtf") {
    return { html: textToHtml(rtfToText(await file.text())), note: "RTF opened as plain text (formatting simplified)." };
  }
  if (ext === "doc") {
    // Old binary Word: pull out readable text runs.
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = extractLegacyText(bytes);
    return { html: textToHtml(text), note: "Old .doc format: only the text could be recovered. Save as .docx to keep it." };
  }
  return { html: textToHtml(await file.text()) };
}

function textToHtml(text: string) {
  return text
    .split(/\r?\n/)
    .map((l) => `<p>${l ? escapeHtml(l) : "<br>"}</p>`)
    .join("");
}

function rtfToText(rtf: string) {
  return rtf
    .replace(/\\par[d]?/g, "\n")
    .replace(/\{\\\*[^{}]*\}/g, "")
    .replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(n < 0 ? +n + 65536 : +n))
    .replace(/\\[a-z]+-?\d* ?/gi, "")
    .replace(/[{}]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractLegacyText(bytes: Uint8Array) {
  // Word 97-2003 stores text as UTF-16LE or 8-bit; take long printable runs of either.
  const runs: string[] = [];
  let cur = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const c = bytes[i] | (bytes[i + 1] << 8);
    if ((c >= 32 && c < 0xd800) || c === 13 || c === 10 || c === 9) cur += c === 13 ? "\n" : String.fromCharCode(c);
    else {
      if (cur.replace(/\s/g, "").length > 20) runs.push(cur);
      cur = "";
    }
  }
  if (cur.replace(/\s/g, "").length > 20) runs.push(cur);
  return runs.join("\n").trim() || "(No readable text found)";
}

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
    else if (kind === "pdf") printHtml(name, el.innerHTML);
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

  const insertTable = () => {
    const rows = Math.max(1, Math.min(50, +(prompt("Rows?", "3") ?? 0)));
    const cols = Math.max(1, Math.min(20, +(prompt("Columns?", "3") ?? 0)));
    if (!rows || !cols) return;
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
          <button className="btn" onClick={() => { const u = prompt("Link address:"); if (u) exec("createLink", u); }}>Link</button>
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
