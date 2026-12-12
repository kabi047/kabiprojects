import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { compatibleEditors, detectEditor, EDITOR_LABELS, EditorKind } from "./fileTypes";
import { formatBytes } from "./utils";
import PdfEditor from "./editors/PdfEditor";
import ImageEditor from "./editors/ImageEditor";
import DocEditor from "./editors/DocEditor";
import SheetEditor from "./editors/SheetEditor";
import TextEditor from "./editors/TextEditor";
import MediaViewer from "./editors/MediaViewer";
import HexViewer from "./editors/HexViewer";
import SlidesViewer from "./editors/SlidesViewer";
import ZipViewer from "./editors/ZipViewer";
import EpubViewer from "./editors/EpubViewer";
import ToolRunner from "./tools/ToolRunner";
import { CATEGORIES, TOOLS, searchTools, toolAccepts, toolById, type ToolDef } from "./tools";
import { DialogHost } from "./dialogs";
import { onSaved, platform, revealInFolder } from "./platform";
import { initNativeShell } from "./nativeShell";

type Tab =
  | { id: number; type: "file"; file: File; editor: EditorKind; startTool?: string }
  | { id: number; type: "tool"; toolId: string; files: File[] };

let nextId = 1;

export default function App() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const tabsRef = useRef(tabs);
  const activeRef = useRef(active);
  tabsRef.current = tabs;
  activeRef.current = active;

  const openFiles = useCallback((files: File[], editor?: EditorKind, startTool?: string) => {
    if (!files.length) return;
    const newTabs: Tab[] = files.map((file) => ({ id: nextId++, type: "file", file, editor: editor ?? detectEditor(file), startTool }));
    setTabs((t) => [...t, ...newTabs]);
    setActive(newTabs[newTabs.length - 1].id);
  }, []);

  const openTool = useCallback(
    async (tool: ToolDef, files: File[] = []) => {
      if (tool.editor) {
        const picked = files.length ? files : await pick(tool.accept, false);
        if (picked.length) openFiles(picked.slice(0, 1), tool.editor.kind, tool.editor.tool);
        return;
      }
      const id = nextId++;
      setTabs((t) => [...t, { id, type: "tool", toolId: tool.id, files }]);
      setActive(id);
    },
    [openFiles],
  );

  const closeTab = useCallback((id: number) => {
    setTabs((t) => {
      const idx = t.findIndex((x) => x.id === id);
      const rest = t.filter((x) => x.id !== id);
      if (activeRef.current === id) setActive(rest.length ? rest[Math.max(0, idx - 1)].id : null);
      return rest;
    });
  }, []);

  // Startup marker: release builds don't print it; CI checks for it in debug logs.
  useEffect(() => {
    console.info(`ANYFILE_READY tools=${document.querySelectorAll(".tool-card").length}`);
  }, []);

  // OS integration: "Open with", Android back button, desktop file arguments.
  useEffect(
    () =>
      initNativeShell({
        openFiles: (f) => openFiles(f),
        back: () => {
          if (document.querySelector(".dialog-layer, .modal-backdrop")) {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            return true;
          }
          if (activeRef.current !== null) {
            setActive(null);
            return true;
          }
          return false;
        },
      }),
    [openFiles],
  );

  // Paste an image or file from the clipboard to open it.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, [contenteditable=true], .cm-editor")) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) openFiles(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [openFiles]);

  const switchEditor = (id: number, editor: EditorKind) => setTabs((t) => t.map((x) => (x.id === id && x.type === "file" ? { ...x, editor } : x)));

  const newBlank = (name: string, content: BlobPart, type: string) => openFiles([new File([content], name, { type })]);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    openFiles(Array.from(e.dataTransfer.files));
  };

  const tabTitle = (t: Tab) => (t.type === "file" ? t.file.name : toolById(t.toolId)?.title ?? "Tool");

  return (
    <div
      className={"app" + (dragging ? " dragging" : "")}
      onDragOver={(e) => {
        e.preventDefault();
        if (e.dataTransfer.types.includes("Files")) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <header className="topbar">
        <button className={"brand" + (active === null ? " on" : "")} onClick={() => setActive(null)} title="Home – all tools">
          <img src="./icon.svg" alt="" width={24} height={24} />
          <span className="brand-name">AnyFile Studio</span>
        </button>
        <nav className="tabs" role="tablist">
          {tabs.map((t) => (
            <div key={t.id} className={"tab" + (t.id === active ? " active" : "")} role="tab" aria-selected={t.id === active}>
              <button className="tab-label" onClick={() => setActive(t.id)} title={tabTitle(t)}>
                {t.type === "tool" && <span className="tab-kind">⚙</span>}
                {tabTitle(t)}
              </button>
              <button className="tab-close" onClick={() => closeTab(t.id)} aria-label={`Close ${tabTitle(t)}`}>
                ×
              </button>
            </div>
          ))}
        </nav>
        <button className="btn primary" onClick={async () => openFiles(await pick("*/*", true))}>
          Open
        </button>
      </header>

      <main className="workspace">
        {active === null && <Home onFiles={openFiles} onTool={openTool} newBlank={newBlank} />}
        {tabs.map((t) => (
          <section key={t.id} className="pane" hidden={t.id !== active}>
            {t.type === "tool" ? (
              <ToolRunner tool={toolById(t.toolId)!} initialFiles={t.files} onOpen={(f) => openFiles(f)} />
            ) : (
              <>
                <div className="filebar">
                  <strong className="filename" title={t.file.name}>
                    {t.file.name}
                  </strong>
                  <span className="muted small">{formatBytes(t.file.size)}</span>
                  <ToolsForFile file={t.file} onTool={openTool} />
                  <label className="openwith">
                    <span className="hide-sm">Open with </span>
                    <select value={t.editor} onChange={(e) => switchEditor(t.id, e.target.value as EditorKind)} aria-label="Open with">
                      {compatibleEditors(t.file).map((k) => (
                        <option key={k} value={k}>
                          {EDITOR_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <EditorBoundary key={t.editor}>
                  <EditorFor file={t.file} editor={t.editor} startTool={t.startTool} onOpen={(f) => openFiles(f)} />
                </EditorBoundary>
              </>
            )}
          </section>
        ))}
      </main>

      {dragging && <div className="drop-overlay">Drop files to open them</div>}
      <DialogHost />
      <Toasts />
    </div>
  );
}

function pick(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    if (accept !== "*/*") input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

function EditorFor({ file, editor, startTool, onOpen }: { file: File; editor: EditorKind; startTool?: string; onOpen: (f: File[]) => void }) {
  switch (editor) {
    case "pdf":
      return <PdfEditor file={file} startTool={startTool} />;
    case "image":
      return <ImageEditor file={file} />;
    case "document":
      return <DocEditor file={file} />;
    case "sheet":
      return <SheetEditor file={file} />;
    case "slides":
      return <SlidesViewer file={file} />;
    case "text":
      return <TextEditor file={file} />;
    case "media":
      return <MediaViewer file={file} />;
    case "zip":
      return <ZipViewer file={file} onOpen={onOpen} />;
    case "epub":
      return <EpubViewer file={file} />;
    default:
      return <HexViewer file={file} />;
  }
}

class EditorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: any) {
    return { error: e?.message ?? String(e) };
  }
  render() {
    if (this.state.error)
      return (
        <div className="loading">
          <p className="bad">This file couldn't be shown: {this.state.error}</p>
          <p className="muted">Try another viewer from “Open with”, or the Hex viewer.</p>
        </div>
      );
    return this.props.children;
  }
}

/** "Tools ▾" menu listing every tool that accepts the open file. */
function ToolsForFile({ file, onTool }: { file: File; onTool: (t: ToolDef, f: File[]) => void }) {
  const list = useMemo(() => TOOLS.filter((t) => !t.editor && t.accept !== "*/*" && toolAccepts(t, file)), [file]);
  if (!list.length) return null;
  return (
    <details className="menu tools-menu">
      <summary className="btn small">Tools ▾</summary>
      <div className="menu-items">
        {list.map((t) => (
          <button
            key={t.id}
            onClick={(e) => {
              (e.currentTarget.closest("details") as HTMLDetailsElement).open = false;
              onTool(t, [file]);
            }}
          >
            <span className="mi-icon">{t.icon}</span> {t.title}
          </button>
        ))}
      </div>
    </details>
  );
}

function Toasts() {
  const [items, setItems] = useState<{ id: number; text: string; path?: string; share?: () => void }[]>([]);
  useEffect(() => {
    const off = onSaved((m) => {
      const id = nextId++;
      setItems((xs) => [...xs.slice(-2), { id, ...m }]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 6000);
    });
    return () => void off();
  }, []);
  if (!items.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.text}</span>
          {t.path && platform === "electron" && (
            <button className="btn small" onClick={() => revealInFolder(t.path!)}>
              Show in folder
            </button>
          )}
          {t.share && (
            <button className="btn small" onClick={() => t.share!()}>
              Share
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function Home({
  onFiles,
  onTool,
  newBlank,
}: {
  onFiles: (files: File[]) => void;
  onTool: (t: ToolDef, f?: File[]) => void;
  newBlank: (name: string, content: BlobPart, type: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string>("all");
  const found = useMemo(() => searchTools(q).filter((t) => cat === "all" || t.cat === cat), [q, cat]);

  return (
    <div className="home">
      <div className="hero">
        <h1>Every file tool you need — 100% offline</h1>
        <p className="muted">
          Open, edit and convert PDFs, Word, Excel, PowerPoint, images, RAW photos, video, audio, eBooks, archives and code.
          <br />
          No account. No uploads. Your files never leave this device.
        </p>
        <button className="dropzone" onClick={() => fileInput.current?.click()}>
          <span className="dz-big">Open any file</span>
          <span className="muted">{platform === "web" || platform === "electron" ? "Click to choose · drop files here · or paste" : "Tap to choose files"}</span>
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
        <div className="create-row">
          <span className="muted small">Create new:</span>
          <button className="chip" onClick={() => newBlank("Untitled document.html", "<h1>Untitled document</h1><p></p>", "text/html")}>
            📝 Document
          </button>
          <button className="chip" onClick={() => newBlank("Untitled spreadsheet.csv", ",,,\n,,,\n,,,\n", "text/csv")}>
            ▦ Spreadsheet
          </button>
          <button className="chip" onClick={() => newBlank("Untitled.txt", "", "text/plain")}>
            📄 Text / code
          </button>
        </div>
      </div>

      <div className="tool-search">
        <input type="search" placeholder={`Search ${TOOLS.length} tools — e.g. “compress”, “heic”, “merge”, “mp3”`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tools" />
      </div>
      <div className="cat-chips" role="tablist">
        <button className={"chip" + (cat === "all" ? " on" : "")} onClick={() => setCat("all")}>
          All
        </button>
        {CATEGORIES.map((c) => (
          <button key={c.id} className={"chip" + (cat === c.id ? " on" : "")} onClick={() => setCat(c.id)} style={{ "--cat": c.color } as React.CSSProperties}>
            {c.title}
          </button>
        ))}
      </div>

      {CATEGORIES.filter((c) => found.some((t) => t.cat === c.id)).map((c) => (
        <section key={c.id} className="tool-section">
          <h2 style={{ color: c.color }}>{c.title}</h2>
          <div className="tool-grid">
            {found
              .filter((t) => t.cat === c.id)
              .map((t) => (
                <button key={t.id} className="tool-card" onClick={() => onTool(t)} style={{ "--cat": c.color } as React.CSSProperties}>
                  <span className="tool-icon">{t.icon}</span>
                  <span className="tool-title">{t.title}</span>
                  <span className="muted small">{t.desc}</span>
                </button>
              ))}
          </div>
        </section>
      ))}
      {!found.length && <p className="muted center">No tool matches “{q}”. Try opening the file — every format has a viewer.</p>}

      <footer className="home-foot muted small">
        🔒 Private by design: AnyFile Studio has no servers, no accounts, no analytics. All processing happens on your device.
      </footer>
    </div>
  );
}

