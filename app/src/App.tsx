import { useCallback, useEffect, useRef, useState } from "react";
import { compatibleEditors, detectEditor, EDITOR_LABELS, EditorKind } from "./fileTypes";
import { formatBytes } from "./utils";
import { imagesToPdf, mergePdfs } from "./pdfTools";
import PdfEditor from "./editors/PdfEditor";
import ImageEditor from "./editors/ImageEditor";
import DocEditor from "./editors/DocEditor";
import SheetEditor from "./editors/SheetEditor";
import TextEditor from "./editors/TextEditor";
import MediaViewer from "./editors/MediaViewer";
import HexViewer from "./editors/HexViewer";
import BatchImageTool from "./editors/BatchImageTool";

type Tab =
  | { id: number; type: "file"; file: File; editor: EditorKind }
  | { id: number; type: "batch-images"; title: string };

let nextId = 1;

export default function App() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const openFiles = useCallback((files: File[]) => {
    if (!files.length) return;
    const newTabs: Tab[] = files.map((file) => ({ id: nextId++, type: "file", file, editor: detectEditor(file) }));
    setTabs((t) => [...t, ...newTabs]);
    setActive(newTabs[newTabs.length - 1].id);
  }, []);

  // Files opened from the OS ("Open with AnyFile Studio") when installed as an app.
  useEffect(() => {
    const lq = (window as any).launchQueue;
    if (!lq) return;
    lq.setConsumer(async (params: any) => {
      const files: File[] = [];
      for (const h of params.files ?? []) files.push(await h.getFile());
      openFiles(files);
    });
  }, [openFiles]);

  // Paste an image or file from the clipboard to open it.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, [contenteditable=true]")) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) openFiles(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [openFiles]);

  const closeTab = (id: number) => {
    setTabs((t) => {
      const idx = t.findIndex((x) => x.id === id);
      const rest = t.filter((x) => x.id !== id);
      if (active === id) setActive(rest.length ? rest[Math.max(0, idx - 1)].id : null);
      return rest;
    });
  };

  const switchEditor = (id: number, editor: EditorKind) =>
    setTabs((t) => t.map((x) => (x.id === id && x.type === "file" ? { ...x, editor } : x)));

  const pick = (accept: string, multiple: boolean): Promise<File[]> =>
    new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = accept;
      input.multiple = multiple;
      input.onchange = () => resolve(Array.from(input.files ?? []));
      input.click();
    });

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e: any) {
      alert(e?.message ?? String(e));
    } finally {
      setBusy(null);
    }
  };

  const newBlank = (name: string, content: BlobPart, type: string) =>
    openFiles([new File([content], name, { type })]);

  const actions = {
    open: async () => openFiles(await pick("*/*", true)),
    newText: () => newBlank("Untitled.txt", "", "text/plain"),
    newDoc: () => newBlank("Untitled document.html", "<h1>Untitled document</h1><p></p>", "text/html"),
    newSheet: () => newBlank("Untitled spreadsheet.csv", ",,,\n,,,\n,,,\n", "text/csv"),
    imagesToPdf: async () => {
      const imgs = await pick("image/*", true);
      if (imgs.length)
        await run("Building PDF…", async () => {
          const bytes = await imagesToPdf(imgs);
          openFiles([new File([bytes], "Images.pdf", { type: "application/pdf" })]);
        });
    },
    mergePdfs: async () => {
      const pdfs = await pick("application/pdf,.pdf", true);
      if (pdfs.length)
        await run("Merging PDFs…", async () => {
          const bytes = await mergePdfs(pdfs);
          openFiles([new File([bytes], "Merged.pdf", { type: "application/pdf" })]);
        });
    },
    batchImages: () => {
      const id = nextId++;
      setTabs((t) => [...t, { id, type: "batch-images", title: "Compress / convert images" }]);
      setActive(id);
    },
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    openFiles(Array.from(e.dataTransfer.files));
  };

  return (
    <div
      className={"app" + (dragging ? " dragging" : "")}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <header className="topbar">
        <button className="brand" onClick={() => setActive(null)} title="Home">
          <img src="./icon.svg" alt="" width={22} height={22} />
          <span>AnyFile Studio</span>
        </button>
        <nav className="tabs" role="tablist">
          {tabs.map((t) => (
            <div key={t.id} className={"tab" + (t.id === active ? " active" : "")} role="tab">
              <button className="tab-label" onClick={() => setActive(t.id)} title={t.type === "file" ? t.file.name : t.title}>
                {t.type === "file" ? t.file.name : t.title}
              </button>
              <button className="tab-close" onClick={() => closeTab(t.id)} aria-label="Close tab">
                ×
              </button>
            </div>
          ))}
        </nav>
        <button className="btn primary" onClick={actions.open}>
          Open files
        </button>
        <span className={"status-dot" + (online ? "" : " offline")} title={online ? "Online — the app still works offline" : "Offline — everything still works"}>
          {online ? "Online" : "Offline"}
        </span>
      </header>

      <main className="workspace">
        {active === null && <Home actions={actions} onFiles={openFiles} />}
        {tabs.map((t) => (
          <section key={t.id} className="pane" hidden={t.id !== active}>
            {t.type === "batch-images" ? (
              <BatchImageTool />
            ) : (
              <>
                <div className="filebar">
                  <strong className="filename">{t.file.name}</strong>
                  <span className="muted">{formatBytes(t.file.size)}</span>
                  <label className="openwith">
                    Open with{" "}
                    <select value={t.editor} onChange={(e) => switchEditor(t.id, e.target.value as EditorKind)}>
                      {compatibleEditors(t.file).map((k) => (
                        <option key={k} value={k}>
                          {EDITOR_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <EditorFor key={t.editor} file={t.file} editor={t.editor} />
              </>
            )}
          </section>
        ))}
      </main>

      {dragging && <div className="drop-overlay">Drop files to open them</div>}
      {busy && <div className="busy-overlay">{busy}</div>}
    </div>
  );
}

function EditorFor({ file, editor }: { file: File; editor: EditorKind }) {
  switch (editor) {
    case "pdf":
      return <PdfEditor file={file} />;
    case "image":
      return <ImageEditor file={file} />;
    case "document":
      return <DocEditor file={file} />;
    case "sheet":
      return <SheetEditor file={file} />;
    case "text":
      return <TextEditor file={file} />;
    case "media":
      return <MediaViewer file={file} />;
    default:
      return <HexViewer file={file} />;
  }
}

function Home({
  actions,
  onFiles,
}: {
  actions: Record<string, () => void | Promise<void>>;
  onFiles: (files: File[]) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <div className="home">
      <div className="hero">
        <h1>Open, edit and convert any file — offline</h1>
        <p className="muted">
          PDFs, images, Word documents, spreadsheets, text and code. Your files never leave this device.
        </p>
        <button className="dropzone" onClick={() => fileInput.current?.click()}>
          <span className="dz-big">Drop files here</span>
          <span className="muted">or click to choose · or paste with Ctrl+V</span>
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            onFiles(files);
          }}
        />
      </div>

      <h2>Create new</h2>
      <div className="cards">
        <Card title="Text file" desc="Plain text, notes, code, Markdown" onClick={actions.newText} />
        <Card title="Document" desc="Rich text, save as Word, PDF or HTML" onClick={actions.newDoc} />
        <Card title="Spreadsheet" desc="Grid editor, save as Excel or CSV" onClick={actions.newSheet} />
      </div>

      <h2>Quick tools</h2>
      <div className="cards">
        <Card title="Images → PDF" desc="Combine photos or scans into one PDF" onClick={actions.imagesToPdf} />
        <Card title="Merge PDFs" desc="Join several PDFs, then reorder pages" onClick={actions.mergePdfs} />
        <Card title="Compress / convert images" desc="Batch resize, shrink, JPG ⇄ PNG ⇄ WebP" onClick={actions.batchImages} />
      </div>

      <h2>What each file type can do</h2>
      <ul className="capabilities">
        <li><b>PDF</b> — view, reorder, rotate, delete & extract pages, add text / images / signatures, merge, split, compress, export pages as images</li>
        <li><b>Images</b> — crop, resize, rotate, flip, filters, draw, add text, convert & compress (PNG, JPG, WebP)</li>
        <li><b>Word (.docx), HTML, Markdown</b> — rich-text editing, save as .docx, PDF, HTML, Markdown or text</li>
        <li><b>Spreadsheets (.xlsx, .xls, .ods, .csv)</b> — edit cells, add rows/columns, multiple sheets, save as Excel, CSV, ODS, HTML</li>
        <li><b>Text & code</b> — edit with find & replace, Markdown preview, JSON formatting</li>
        <li><b>Audio & video</b> — play, change speed, grab video frames as images</li>
        <li><b>Anything else</b> — inspect bytes in the hex viewer, or open it as text</li>
      </ul>
    </div>
  );
}

function Card({ title, desc, onClick }: { title: string; desc: string; onClick: () => void | Promise<void> }) {
  return (
    <button className="card" onClick={() => onClick()}>
      <span className="card-title">{title}</span>
      <span className="muted">{desc}</span>
    </button>
  );
}
