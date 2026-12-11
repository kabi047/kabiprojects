import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  Paragraph,
  ParagraphChild,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";

type Fmt = { bold?: boolean; italics?: boolean; underline?: boolean; strike?: boolean; color?: string; size?: number; highlight?: string };

const HEADINGS: Record<string, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
  H1: HeadingLevel.HEADING_1,
  H2: HeadingLevel.HEADING_2,
  H3: HeadingLevel.HEADING_3,
  H4: HeadingLevel.HEADING_4,
  H5: HeadingLevel.HEADING_5,
  H6: HeadingLevel.HEADING_6,
};
const BLOCK = new Set(["P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "LI", "TABLE", "BLOCKQUOTE", "PRE", "HR", "SECTION", "ARTICLE", "HEADER", "FOOTER"]);

function cssColorToHex(c: string): string | undefined {
  if (!c) return;
  if (c.startsWith("#")) return c.slice(1).padEnd(6, "0").slice(0, 6);
  const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (m) return [m[1], m[2], m[3]].map((n) => (+n).toString(16).padStart(2, "0")).join("");
}

function fmtFor(el: HTMLElement, parent: Fmt): Fmt {
  const f = { ...parent };
  const t = el.tagName;
  if (t === "B" || t === "STRONG") f.bold = true;
  if (t === "I" || t === "EM") f.italics = true;
  if (t === "U" || t === "A") f.underline = true;
  if (t === "S" || t === "STRIKE" || t === "DEL") f.strike = true;
  if (t === "A") f.color = f.color ?? "1155CC";
  if (t === "FONT" && el.getAttribute("color")) f.color = cssColorToHex(el.getAttribute("color")!);
  const s = el.style;
  if (s.fontWeight === "bold" || +s.fontWeight >= 600) f.bold = true;
  if (s.fontStyle === "italic") f.italics = true;
  if (s.textDecoration.includes("underline")) f.underline = true;
  if (s.textDecoration.includes("line-through")) f.strike = true;
  if (s.color) f.color = cssColorToHex(s.color);
  if (s.backgroundColor) f.highlight = cssColorToHex(s.backgroundColor);
  if (s.fontSize.endsWith("px")) f.size = Math.round(parseFloat(s.fontSize) * 0.75 * 2);
  if (s.fontSize.endsWith("pt")) f.size = Math.round(parseFloat(s.fontSize) * 2);
  return f;
}

function textRun(text: string, f: Fmt, brk = false) {
  return new TextRun({
    text,
    bold: f.bold,
    italics: f.italics,
    underline: f.underline ? {} : undefined,
    strike: f.strike,
    color: f.color,
    size: f.size,
    shading: f.highlight ? { fill: f.highlight, type: "clear" as any, color: "auto" } : undefined,
    break: brk ? 1 : undefined,
  });
}

async function imageRun(img: HTMLImageElement): Promise<ImageRun | null> {
  try {
    const res = await fetch(img.src);
    const blob = await res.blob();
    let type: "png" | "jpg" | "gif" | "bmp" = blob.type.includes("jpeg") || blob.type.includes("jpg") ? "jpg" : blob.type.includes("gif") ? "gif" : blob.type.includes("bmp") ? "bmp" : "png";
    let data = new Uint8Array(await blob.arrayBuffer());
    if (!/png|jpe?g|gif|bmp/.test(blob.type)) {
      // e.g. WebP / SVG: convert through a canvas.
      const c = document.createElement("canvas");
      c.width = img.naturalWidth || 400;
      c.height = img.naturalHeight || 300;
      c.getContext("2d")!.drawImage(img, 0, 0);
      data = new Uint8Array(await (await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png"))).arrayBuffer());
      type = "png";
    }
    let w = img.width || img.naturalWidth || 400;
    let h = img.height || img.naturalHeight || 300;
    const max = 600;
    if (w > max) {
      h = (h * max) / w;
      w = max;
    }
    return new ImageRun({ type, data, transformation: { width: Math.round(w), height: Math.round(h) } } as any);
  } catch {
    return null;
  }
}

async function inlineChildren(node: Node, f: Fmt, out: ParagraphChild[]) {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = (child.textContent ?? "").replace(/\s+/g, " ");
      if (text) out.push(textRun(text, f));
    } else if (child instanceof HTMLElement) {
      if (child.tagName === "BR") out.push(textRun("", f, true));
      else if (child.tagName === "IMG") {
        const r = await imageRun(child as HTMLImageElement);
        if (r) out.push(r);
      } else if (child.tagName === "A" && (child as HTMLAnchorElement).href) {
        const inner: ParagraphChild[] = [];
        await inlineChildren(child, fmtFor(child, f), inner);
        out.push(new ExternalHyperlink({ link: (child as HTMLAnchorElement).href, children: inner as any }));
      } else if (!BLOCK.has(child.tagName)) await inlineChildren(child, fmtFor(child, f), out);
      else await inlineChildren(child, f, out); // nested block inside inline context: flatten
    }
  }
}

function alignment(el: HTMLElement) {
  const a = el.style.textAlign || el.getAttribute("align") || "";
  return a === "center" ? AlignmentType.CENTER : a === "right" ? AlignmentType.RIGHT : a === "justify" ? AlignmentType.JUSTIFIED : undefined;
}

export async function htmlToDocx(root: HTMLElement): Promise<Blob> {
  let listInstance = 0;
  const blocks: (Paragraph | Table)[] = [];

  const para = async (el: Node, opts: Record<string, unknown> = {}, f: Fmt = {}) => {
    const children: ParagraphChild[] = [];
    await inlineChildren(el, f, children);
    return new Paragraph({ children, ...opts });
  };

  const walk = async (node: Node, sink: (Paragraph | Table)[], level = 0): Promise<void> => {
    let inline: Node[] = [];
    const flush = async () => {
      if (!inline.length) return;
      const wrap = document.createElement("span");
      inline.forEach((n) => wrap.appendChild(n.cloneNode(true)));
      if (wrap.textContent?.trim() || wrap.querySelector("img")) sink.push(await para(wrap));
      inline = [];
    };
    for (const child of Array.from(node.childNodes)) {
      if (!(child instanceof HTMLElement) || !BLOCK.has(child.tagName)) {
        inline.push(child);
        continue;
      }
      await flush();
      const t = child.tagName;
      if (HEADINGS[t]) sink.push(await para(child, { heading: HEADINGS[t], alignment: alignment(child) }));
      else if (t === "UL" || t === "OL") {
        const instance = ++listInstance;
        for (const li of Array.from(child.children)) {
          if (li.tagName !== "LI") continue;
          const own = document.createElement("span");
          const nested: HTMLElement[] = [];
          Array.from(li.childNodes).forEach((n) =>
            n instanceof HTMLElement && (n.tagName === "UL" || n.tagName === "OL") ? nested.push(n) : own.appendChild(n.cloneNode(true)),
          );
          sink.push(
            await para(own, t === "UL" ? { bullet: { level } } : { numbering: { reference: "numbered", level, instance } }),
          );
          for (const n of nested) {
            const wrap = document.createElement("div");
            wrap.appendChild(n.cloneNode(true));
            await walk(wrap, sink, level + 1);
          }
        }
      } else if (t === "TABLE") {
        const rows: TableRow[] = [];
        for (const tr of Array.from(child.querySelectorAll("tr"))) {
          const cells: TableCell[] = [];
          for (const td of Array.from(tr.children)) {
            const inner: (Paragraph | Table)[] = [];
            await walk(td, inner);
            if (!inner.length) inner.push(new Paragraph(""));
            cells.push(new TableCell({ children: inner, columnSpan: +(td.getAttribute("colspan") ?? 1) || 1 }));
          }
          if (cells.length) rows.push(new TableRow({ children: cells }));
        }
        if (rows.length) sink.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }));
      } else if (t === "HR") sink.push(new Paragraph({ thematicBreak: true }));
      else if (t === "PRE") {
        const lines = (child.textContent ?? "").split("\n");
        sink.push(new Paragraph({ children: lines.map((l, i) => new TextRun({ text: l, font: "Consolas", break: i ? 1 : undefined })) }));
      } else if (t === "BLOCKQUOTE") sink.push(await para(child, { indent: { left: 720 } }, { italics: true }));
      else if (child.querySelector(Array.from(BLOCK).join(","))) await walk(child, sink, level);
      else sink.push(await para(child, { alignment: alignment(child) }));
    }
    await flush();
  };

  await walk(root, blocks);
  if (!blocks.length) blocks.push(new Paragraph(""));

  const doc = new Document({
    numbering: {
      config: [
        {
          reference: "numbered",
          levels: [0, 1, 2, 3].map((level) => ({
            level,
            format: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN, LevelFormat.DECIMAL][level],
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [{ children: blocks }],
  });
  return Packer.toBlob(doc);
}

/** Small HTML → Markdown converter for the common elements. */
export function htmlToMarkdown(root: HTMLElement): string {
  const inline = (n: Node): string => {
    if (n.nodeType === Node.TEXT_NODE) return (n.textContent ?? "").replace(/\s+/g, " ");
    if (!(n instanceof HTMLElement)) return "";
    const inner = Array.from(n.childNodes).map(inline).join("");
    switch (n.tagName) {
      case "B":
      case "STRONG":
        return inner.trim() ? `**${inner}**` : inner;
      case "I":
      case "EM":
        return inner.trim() ? `*${inner}*` : inner;
      case "S":
      case "DEL":
      case "STRIKE":
        return `~~${inner}~~`;
      case "CODE":
        return "`" + inner + "`";
      case "A":
        return `[${inner}](${(n as HTMLAnchorElement).getAttribute("href") ?? ""})`;
      case "IMG":
        return `![${(n as HTMLImageElement).alt ?? ""}](${(n as HTMLImageElement).src.startsWith("data:") ? "embedded-image" : (n as HTMLImageElement).src})`;
      case "BR":
        return "  \n";
      default:
        return inner;
    }
  };
  const block = (n: Node, depth = 0): string => {
    if (!(n instanceof HTMLElement)) return inline(n).trim() ? inline(n).trim() + "\n\n" : "";
    const t = n.tagName;
    if (/^H[1-6]$/.test(t)) return "#".repeat(+t[1]) + " " + inline(n).trim() + "\n\n";
    if (t === "UL" || t === "OL")
      return (
        Array.from(n.children)
          .map((li, i) => {
            const own = Array.from(li.childNodes).filter((c) => !(c instanceof HTMLElement && /^(UL|OL)$/.test(c.tagName)));
            const nested = Array.from(li.children).filter((c) => /^(UL|OL)$/.test(c.tagName));
            return (
              "  ".repeat(depth) + (t === "UL" ? "- " : `${i + 1}. `) + own.map(inline).join("").trim() + "\n" +
              nested.map((c) => block(c, depth + 1)).join("")
            );
          })
          .join("") + (depth ? "" : "\n")
      );
    if (t === "PRE") return "```\n" + n.textContent + "\n```\n\n";
    if (t === "BLOCKQUOTE") return "> " + inline(n).trim() + "\n\n";
    if (t === "HR") return "---\n\n";
    if (t === "TABLE") {
      const rows = Array.from(n.querySelectorAll("tr")).map((tr) => Array.from(tr.children).map((c) => inline(c).trim().replace(/\|/g, "\\|")));
      if (!rows.length) return "";
      const w = Math.max(...rows.map((r) => r.length));
      const line = (r: string[]) => "| " + Array.from({ length: w }, (_, i) => r[i] ?? "").join(" | ") + " |";
      return [line(rows[0]), "|" + " --- |".repeat(w), ...rows.slice(1).map(line)].join("\n") + "\n\n";
    }
    if (Array.from(n.children).some((c) => BLOCK.has(c.tagName))) return Array.from(n.childNodes).map((c) => block(c, depth)).join("");
    const s = inline(n).trim();
    return s ? s + "\n\n" : "";
  };
  return Array.from(root.childNodes).map((n) => block(n)).join("").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}
