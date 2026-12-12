import { useEffect, useRef, useState } from "react";

type Book = { title: string; author: string; chapters: { href: string; html: string }[]; urls: string[] };

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "");
function resolve(base: string, rel: string) {
  const parts = (dirOf(base) + rel).split("/");
  const out: string[] = [];
  for (const p of parts) p === ".." ? out.pop() : p !== "." && out.push(p);
  return out.join("/");
}

async function loadEpub(file: File): Promise<Book> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const xml = (s: string) => new DOMParser().parseFromString(s, "application/xml");
  const container = xml((await zip.file("META-INF/container.xml")?.async("string")) ?? "");
  const opfPath = container.querySelector("rootfile")?.getAttribute("full-path");
  if (!opfPath) throw new Error("This doesn't look like an EPUB book.");
  const opf = xml(await zip.file(opfPath)!.async("string"));
  const manifest = new Map<string, { href: string; type: string }>();
  opf.querySelectorAll("manifest > item").forEach((it) => manifest.set(it.getAttribute("id")!, { href: resolve(opfPath, decodeURIComponent(it.getAttribute("href")!)), type: it.getAttribute("media-type") ?? "" }));
  const urls: string[] = [];
  const blobUrl = new Map<string, string>();
  for (const { href, type } of manifest.values()) {
    if (/image|font|css/.test(type) && zip.file(href)) {
      let blob = await zip.file(href)!.async("blob");
      if (type.includes("css")) blob = new Blob([await blob.text()], { type: "text/css" });
      else blob = new Blob([blob], { type });
      const u = URL.createObjectURL(blob);
      urls.push(u);
      blobUrl.set(href, u);
    }
  }
  const chapters = [];
  for (const ref of Array.from(opf.querySelectorAll("spine > itemref"))) {
    const item = manifest.get(ref.getAttribute("idref")!);
    if (!item || !zip.file(item.href)) continue;
    const doc = new DOMParser().parseFromString(await zip.file(item.href)!.async("string"), "text/html");
    doc.querySelectorAll("script").forEach((s) => s.remove());
    doc.querySelectorAll("[src],[href],image").forEach((el) => {
      for (const attr of ["src", "href", "xlink:href"]) {
        const v = el.getAttribute(attr);
        if (!v || /^(https?:|data:|#|mailto:)/.test(v)) continue;
        const u = blobUrl.get(resolve(item.href, decodeURIComponent(v.split("#")[0])));
        if (u) el.setAttribute(attr, u);
      }
    });
    const css = Array.from(doc.querySelectorAll('link[rel="stylesheet"]')).map((l) => `<link rel="stylesheet" href="${l.getAttribute("href")}">`).join("");
    const style = Array.from(doc.querySelectorAll("style")).map((s) => s.outerHTML).join("");
    chapters.push({ href: item.href, html: css + style + doc.body.innerHTML });
  }
  const meta = (n: string) => opf.getElementsByTagNameNS("*", n)[0]?.textContent?.trim() ?? "";
  return { title: meta("title") || file.name, author: meta("creator"), chapters, urls };
}

export default function EpubViewer({ file }: { file: File }) {
  const [book, setBook] = useState<Book | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [i, setI] = useState(0);
  const [size, setSize] = useState(18);
  const [theme, setTheme] = useState<"light" | "sepia" | "dark">("light");
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let b: Book | null = null;
    loadEpub(file).then((x) => setBook((b = x)), (e) => setError(e.message));
    return () => b?.urls.forEach(URL.revokeObjectURL);
  }, [file]);

  const colors = { light: ["#ffffff", "#1b1b1b"], sepia: ["#f4ecd8", "#3b2f1e"], dark: ["#121212", "#d6d6d6"] }[theme];
  const doc = book
    ? `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>
      html{background:${colors[0]};color:${colors[1]}} body{max-width:42em;margin:0 auto;padding:2em 1.2em 4em;font:${size}px/1.65 Georgia,"Noto Serif",serif}
      img,svg{max-width:100%;height:auto} a{color:inherit}</style></head><body>${book.chapters[i]?.html ?? ""}</body></html>`
    : "";

  useEffect(() => frame.current?.contentWindow?.scrollTo(0, 0), [i]);

  if (error) return <div className="loading bad">{error}</div>;
  if (!book) return <div className="loading">Opening book…</div>;
  return (
    <div className="editor epub-viewer">
      <div className="toolbar">
        <div className="group">
          <strong>{book.title}</strong>
          {book.author && <span className="muted">— {book.author}</span>}
        </div>
        <div className="group">
          <button className="btn" disabled={i === 0} onClick={() => setI(i - 1)}>‹ Prev</button>
          <select value={i} onChange={(e) => setI(+e.target.value)} aria-label="Chapter">
            {book.chapters.map((c, k) => (
              <option key={k} value={k}>
                Section {k + 1}
              </option>
            ))}
          </select>
          <button className="btn" disabled={i >= book.chapters.length - 1} onClick={() => setI(i + 1)}>Next ›</button>
        </div>
        <div className="group">
          <button className="btn" onClick={() => setSize((s) => Math.max(12, s - 2))} aria-label="Smaller text">A−</button>
          <button className="btn" onClick={() => setSize((s) => Math.min(32, s + 2))} aria-label="Bigger text">A+</button>
          <select value={theme} onChange={(e) => setTheme(e.target.value as any)} aria-label="Theme">
            <option value="light">Light</option>
            <option value="sepia">Sepia</option>
            <option value="dark">Dark</option>
          </select>
        </div>
      </div>
      <iframe ref={frame} className="epub-frame" title={book.title} sandbox="allow-same-origin allow-popups" srcDoc={doc} />
    </div>
  );
}
