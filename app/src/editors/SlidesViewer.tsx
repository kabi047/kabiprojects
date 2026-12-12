import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { loadPptx, type Deck } from "../engines/pptx";
import { pptxToPdf, pptxToImages } from "../engines/convert";
import { baseName } from "../utils";
import { saveFile, saveFiles } from "../platform";

export default function SlidesViewer({ file }: { file: File }) {
  const [deck, setDeck] = useState<Deck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [i, setI] = useState(0);
  const [scale, setScale] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState(true);
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    file.arrayBuffer().then(loadPptx).then(setDeck, (e) => setError(e.message));
  }, [file]);

  useLayoutEffect(() => {
    if (!deck || !stage.current) return;
    const fit = () => {
      const r = stage.current!.getBoundingClientRect();
      setScale(Math.min((r.width - 24) / deck.width, (r.height - 24) / deck.height));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stage.current);
    return () => ro.disconnect();
  }, [deck]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!stage.current?.offsetParent || (e.target as HTMLElement).closest("input,textarea,select")) return;
      if (["ArrowRight", "PageDown", " "].includes(e.key)) setI((x) => Math.min((deck?.slides.length ?? 1) - 1, x + 1));
      if (["ArrowLeft", "PageUp"].includes(e.key)) setI((x) => Math.max(0, x - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deck]);

  const present = () => stage.current?.requestFullscreen?.().catch(() => {});

  const exportPdf = async () => {
    setBusy("Making PDF…");
    try {
      const bytes = await pptxToPdf(file, (d, t) => setBusy(`Slide ${d} of ${t}…`));
      await saveFile(new Blob([bytes], { type: "application/pdf" }), `${baseName(file.name)}.pdf`);
    } finally {
      setBusy(null);
    }
  };
  const exportImages = async () => {
    setBusy("Rendering slides…");
    try {
      const blobs = await pptxToImages(file, "image/png", (d, t) => setBusy(`Slide ${d} of ${t}…`));
      await saveFiles(blobs.map((b, k) => ({ name: `${baseName(file.name)}-slide-${k + 1}.png`, blob: b })));
    } finally {
      setBusy(null);
    }
  };

  if (error) return <div className="loading bad">{error}</div>;
  if (!deck) return <div className="loading">Opening presentation…</div>;
  const slide = deck.slides[i];
  const thumbScale = 150 / deck.width;

  return (
    <div className="editor slides-viewer">
      <div className="toolbar">
        <div className="group">
          <button className="btn" disabled={i === 0} onClick={() => setI(i - 1)}>‹ Prev</button>
          <span className="muted">Slide {i + 1} / {deck.slides.length}</span>
          <button className="btn" disabled={i >= deck.slides.length - 1} onClick={() => setI(i + 1)}>Next ›</button>
        </div>
        <div className="group">
          <button className="btn primary" onClick={present}>▶ Present</button>
          <button className={"btn" + (notes ? " on" : "")} onClick={() => setNotes(!notes)}>Notes</button>
        </div>
        <div className="group">
          <span className="group-label">Export</span>
          <button className="btn" disabled={!!busy} onClick={exportPdf}>PDF</button>
          <button className="btn" disabled={!!busy} onClick={exportImages}>Images</button>
          {busy && <span className="muted small">{busy}</span>}
        </div>
      </div>
      <div className="slides-body">
        <div className="slide-thumbs">
          {deck.slides.map((s, k) => (
            <button key={k} className={"slide-thumb" + (k === i ? " on" : "")} onClick={() => setI(k)} aria-label={`Slide ${k + 1}`}>
              <div style={{ width: deck.width * thumbScale, height: deck.height * thumbScale, overflow: "hidden" }}>
                <div style={{ transform: `scale(${thumbScale})`, transformOrigin: "0 0" }} dangerouslySetInnerHTML={{ __html: s.html }} />
              </div>
              <span className="small muted">{k + 1}</span>
            </button>
          ))}
        </div>
        <div className="slide-main">
          <div className="slide-stage" ref={stage} onClick={(e) => document.fullscreenElement && setI((x) => Math.min(deck.slides.length - 1, x + (e.clientX > window.innerWidth / 3 ? 1 : -1)))}>
            <div style={{ width: deck.width * scale, height: deck.height * scale, boxShadow: "var(--shadow)" }}>
              <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0" }} dangerouslySetInnerHTML={{ __html: slide.html }} />
            </div>
          </div>
          {notes && slide.notes && <div className="slide-notes">{slide.notes}</div>}
        </div>
      </div>
    </div>
  );
}
