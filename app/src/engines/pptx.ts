import JSZip from "jszip";
import { escapeHtml } from "../utils";

/**
 * A small, offline PowerPoint (.pptx) renderer. It lays out text boxes, pictures, simple
 * shapes, tables and backgrounds — including those inherited from the slide layout and master —
 * as positioned HTML. Good enough to read, present, convert to PDF or images.
 */
const EMU_PER_PX = 9525;
const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export type Slide = { html: string; text: string; notes: string };
export type Deck = { width: number; height: number; slides: Slide[] };

type Xfrm = { x: number; y: number; w: number; h: number };
type Ctx = {
  zip: JSZip;
  theme: Record<string, string>;
  media: Map<string, string>;
  rels: Record<string, string>;
  dir: string;
  layoutPh: Map<string, Element>;
  masterPh: Map<string, Element>;
  defaults: { title: number; body: number; other: number };
};

const parse = (s: string) => new DOMParser().parseFromString(s, "application/xml");
const kids = (el: Element | null | undefined, ns: string, name: string) =>
  el ? Array.from(el.children).filter((c) => c.namespaceURI === ns && c.localName === name) : [];
const kid = (el: Element | null | undefined, ns: string, name: string) => kids(el, ns, name)[0] ?? null;
const deep = (el: Element | Document | null | undefined, ns: string, name: string) =>
  (el ? (el.getElementsByTagNameNS(ns, name)[0] as Element | undefined) : undefined) ?? null;

function resolvePath(dir: string, target: string) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = (dir + "/" + target).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p && p !== ".") out.push(p);
  }
  return out.join("/");
}

async function readRels(zip: JSZip, partPath: string): Promise<Record<string, string>> {
  const dir = partPath.slice(0, partPath.lastIndexOf("/"));
  const relPath = `${dir}/_rels/${partPath.slice(partPath.lastIndexOf("/") + 1)}.rels`;
  const xml = await zip.file(relPath)?.async("string");
  const out: Record<string, string> = {};
  if (!xml) return out;
  for (const r of Array.from(parse(xml).getElementsByTagName("Relationship"))) {
    const t = r.getAttribute("Target") ?? "";
    out[r.getAttribute("Id") ?? ""] = r.getAttribute("TargetMode") === "External" ? t : resolvePath(dir, t);
  }
  return out;
}

function color(el: Element | null, ctx: Ctx): string | null {
  if (!el) return null;
  const solid = el.localName === "solidFill" ? el : kid(el, NS_A, "solidFill");
  const src = solid ?? el;
  const srgb = kid(src, NS_A, "srgbClr");
  const scheme = kid(src, NS_A, "schemeClr");
  const sys = kid(src, NS_A, "sysClr");
  let hex: string | null = null;
  let mod: Element | null = null;
  if (srgb) [hex, mod] = ["#" + srgb.getAttribute("val"), srgb];
  else if (scheme) {
    const v = scheme.getAttribute("val")!;
    const map: Record<string, string> = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };
    hex = ctx.theme[map[v] ?? v] ?? null;
    mod = scheme;
  } else if (sys) [hex, mod] = ["#" + (sys.getAttribute("lastClr") ?? "000000"), sys];
  if (!hex) return null;
  const alpha = kid(mod, NS_A, "alpha");
  const lumMod = kid(mod, NS_A, "lumMod");
  const lumOff = kid(mod, NS_A, "lumOff");
  let [r, g, b] = [1, 3, 5].map((i) => parseInt(hex!.slice(i, i + 2), 16));
  if (lumMod || lumOff) {
    const m = lumMod ? +lumMod.getAttribute("val")! / 100000 : 1;
    const o = lumOff ? +lumOff.getAttribute("val")! / 100000 : 0;
    [r, g, b] = [r, g, b].map((c) => Math.round(Math.min(255, Math.max(0, (c / 255) * m * 255 + o * 255))));
  }
  const a = alpha ? +alpha.getAttribute("val")! / 100000 : 1;
  return `rgba(${r},${g},${b},${a})`;
}

function xfrmOf(sp: Element): Xfrm | null {
  const x = deep(sp, NS_A, "xfrm");
  const off = kid(x, NS_A, "off");
  const ext = kid(x, NS_A, "ext");
  if (!off || !ext) return null;
  return {
    x: +off.getAttribute("x")! / EMU_PER_PX,
    y: +off.getAttribute("y")! / EMU_PER_PX,
    w: +ext.getAttribute("cx")! / EMU_PER_PX,
    h: +ext.getAttribute("cy")! / EMU_PER_PX,
  };
}

function phKey(sp: Element) {
  const ph = deep(sp, NS_P, "ph");
  if (!ph) return null;
  return { type: ph.getAttribute("type") ?? "body", idx: ph.getAttribute("idx") ?? "" };
}

function lookupPh(map: Map<string, Element>, key: { type: string; idx: string }) {
  return map.get(`idx:${key.idx}`) ?? map.get(`type:${key.type}`) ?? (key.type === "ctrTitle" ? map.get("type:title") : null) ?? (key.type === "subTitle" ? map.get("type:body") : null);
}

function phMap(doc: Document) {
  const m = new Map<string, Element>();
  for (const sp of Array.from(doc.getElementsByTagNameNS(NS_P, "sp"))) {
    const k = phKey(sp);
    if (!k) continue;
    if (k.idx) m.set(`idx:${k.idx}`, sp);
    if (!m.has(`type:${k.type}`)) m.set(`type:${k.type}`, sp);
  }
  return m;
}

function renderText(txBody: Element, ctx: Ctx, defaultSize: number) {
  const paras: string[] = [];
  const plain: string[] = [];
  const bodyPr = kid(txBody, NS_A, "bodyPr");
  const autofit = kid(bodyPr, NS_A, "normAutofit");
  const scale = autofit?.getAttribute("fontScale") ? +autofit.getAttribute("fontScale")! / 100000 : 1;
  for (const p of kids(txBody, NS_A, "p")) {
    const pPr = kid(p, NS_A, "pPr");
    const algn = pPr?.getAttribute("algn");
    const lvl = +(pPr?.getAttribute("lvl") ?? 0);
    const bu = kid(pPr, NS_A, "buChar")?.getAttribute("char") ?? (kid(pPr, NS_A, "buAutoNum") ? "•" : null);
    const noBu = !!kid(pPr, NS_A, "buNone");
    let inner = "";
    let line = "";
    let firstSize = defaultSize;
    for (const r of Array.from(p.children)) {
      if (r.localName === "br") {
        inner += "<br>";
        line += "\n";
        continue;
      }
      if (r.localName !== "r" && r.localName !== "fld") continue;
      const t = kid(r, NS_A, "t")?.textContent ?? "";
      const rPr = kid(r, NS_A, "rPr");
      const size = rPr?.getAttribute("sz") ? +rPr.getAttribute("sz")! / 100 : defaultSize;
      if (!line) firstSize = size;
      const st: string[] = [`font-size:${(size * scale * 4) / 3}px`];
      if (rPr?.getAttribute("b") === "1") st.push("font-weight:700");
      if (rPr?.getAttribute("i") === "1") st.push("font-style:italic");
      if (rPr?.getAttribute("u") && rPr.getAttribute("u") !== "none") st.push("text-decoration:underline");
      const c = color(kid(rPr, NS_A, "solidFill"), ctx);
      if (c) st.push(`color:${c}`);
      const latin = kid(rPr, NS_A, "latin")?.getAttribute("typeface");
      if (latin && !latin.startsWith("+")) st.push(`font-family:"${latin}",Calibri,Arial,sans-serif`);
      inner += `<span style="${st.join(";")}">${escapeHtml(t)}</span>`;
      line += t;
    }
    plain.push(line);
    const showBullet = bu && !noBu && line.trim();
    paras.push(
      `<p style="margin:0 0 ${(firstSize * scale) / 4}px ${lvl * 28}px;text-align:${algn === "ctr" ? "center" : algn === "r" ? "right" : algn === "just" ? "justify" : "left"};font-size:${(firstSize * scale * 4) / 3}px;line-height:1.15">${showBullet ? `<span style="margin-right:.5em">${escapeHtml(bu!)}</span>` : ""}${inner || "&nbsp;"}</p>`,
    );
  }
  const anchor = bodyPr?.getAttribute("anchor");
  return {
    html: paras.join(""),
    text: plain.join("\n"),
    justify: anchor === "ctr" ? "center" : anchor === "b" ? "flex-end" : "flex-start",
  };
}

async function mediaUrl(ctx: Ctx, path: string) {
  if (ctx.media.has(path)) return ctx.media.get(path)!;
  const f = ctx.zip.file(path);
  if (!f) return "";
  const ext = path.split(".").pop()!.toLowerCase();
  const type = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", bmp: "image/bmp", webp: "image/webp" }[ext];
  if (!type) return ""; // EMF/WMF vector previews aren't drawable in a browser
  const url = URL.createObjectURL(new Blob([await f.async("uint8array")], { type }));
  ctx.media.set(path, url);
  return url;
}

async function renderTree(tree: Element, ctx: Ctx, out: string[], text: string[], skipPlaceholders: boolean, offset = { dx: 0, dy: 0, sx: 1, sy: 1 }) {
  for (const el of Array.from(tree.children)) {
    const name = el.localName;
    if (name === "grpSp") {
      const g = kid(kid(el, NS_P, "grpSpPr"), NS_A, "xfrm");
      const off = kid(g, NS_A, "off"), ext = kid(g, NS_A, "ext"), chOff = kid(g, NS_A, "chOff"), chExt = kid(g, NS_A, "chExt");
      let o = offset;
      if (off && ext && chOff && chExt) {
        const sx = +ext.getAttribute("cx")! / (+chExt.getAttribute("cx")! || 1);
        const sy = +ext.getAttribute("cy")! / (+chExt.getAttribute("cy")! || 1);
        o = {
          sx: offset.sx * sx,
          sy: offset.sy * sy,
          dx: offset.dx + offset.sx * (+off.getAttribute("x")! / EMU_PER_PX - (+chOff.getAttribute("x")! / EMU_PER_PX) * sx),
          dy: offset.dy + offset.sy * (+off.getAttribute("y")! / EMU_PER_PX - (+chOff.getAttribute("y")! / EMU_PER_PX) * sy),
        };
      }
      await renderTree(el, ctx, out, text, skipPlaceholders, o);
      continue;
    }
    if (name !== "sp" && name !== "pic" && name !== "graphicFrame" && name !== "cxnSp") continue;
    const key = phKey(el);
    if (key && skipPlaceholders) continue;
    let xf = xfrmOf(el);
    let inherited: Element | null = null;
    if (key) {
      inherited = lookupPh(ctx.layoutPh, key) ?? lookupPh(ctx.masterPh, key) ?? null;
      if (!xf && inherited) xf = xfrmOf(inherited) ?? (lookupPh(ctx.masterPh, key) ? xfrmOf(lookupPh(ctx.masterPh, key)!) : null);
    }
    if (!xf) continue;
    const box = {
      x: offset.dx + xf.x * offset.sx,
      y: offset.dy + xf.y * offset.sy,
      w: xf.w * offset.sx,
      h: xf.h * offset.sy,
    };
    const pos = `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px`;

    if (name === "pic") {
      const embed = deep(el, NS_A, "blip")?.getAttributeNS(NS_R, "embed");
      const src = embed && ctx.rels[embed] ? await mediaUrl(ctx, ctx.rels[embed]) : "";
      if (src) out.push(`<img src="${src}" style="position:absolute;${pos};object-fit:fill" alt="">`);
      continue;
    }
    if (name === "graphicFrame") {
      const tbl = deep(el, NS_A, "tbl");
      if (!tbl) continue;
      const rows = kids(tbl, NS_A, "tr").map(
        (tr) =>
          "<tr>" +
          kids(tr, NS_A, "tc")
            .map((tc) => {
              const tx = kid(tc, NS_A, "txBody");
              const r = tx ? renderText(tx, ctx, 14) : { html: "", text: "" };
              text.push(r.text);
              const fill = color(kid(kid(tc, NS_A, "tcPr"), NS_A, "solidFill"), ctx);
              return `<td style="border:1px solid #9aa;padding:4px 6px;vertical-align:top;${fill ? `background:${fill}` : ""}">${r.html}</td>`;
            })
            .join("") +
          "</tr>",
      );
      out.push(`<table style="position:absolute;${pos};border-collapse:collapse;font-size:14px">${rows.join("")}</table>`);
      continue;
    }
    // Shape (text box, rectangle, ellipse, line…)
    const spPr = kid(el, NS_P, "spPr");
    const geom = kid(spPr, NS_A, "prstGeom")?.getAttribute("prst") ?? "rect";
    const fill = kid(spPr, NS_A, "noFill") ? null : color(kid(spPr, NS_A, "solidFill"), ctx);
    const ln = kid(spPr, NS_A, "ln");
    const lineColor = ln && !kid(ln, NS_A, "noFill") ? color(kid(ln, NS_A, "solidFill"), ctx) : null;
    const lineW = ln?.getAttribute("w") ? Math.max(1, +ln.getAttribute("w")! / EMU_PER_PX) : 1;
    const radius = geom === "ellipse" ? "50%" : geom === "roundRect" ? "12px" : "0";
    const style = [
      `position:absolute;${pos};box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;padding:4px 8px`,
      fill ? `background:${fill}` : "",
      lineColor ? `border:${lineW}px solid ${lineColor}` : "",
      `border-radius:${radius}`,
    ];
    if (name === "cxnSp" || geom === "line") {
      out.push(`<div style="position:absolute;left:${box.x}px;top:${box.y}px;width:${Math.max(box.w, 1)}px;height:0;border-top:${lineW}px solid ${lineColor ?? "#666"}"></div>`);
      continue;
    }
    const tx = kid(el, NS_P, "txBody");
    let inner = "";
    if (tx) {
      const kind = key?.type ?? "";
      const def = kind.includes("itle") ? ctx.defaults.title : key ? ctx.defaults.body : ctx.defaults.other;
      const r = renderText(tx, ctx, def);
      if (r.text.trim()) text.push(r.text);
      inner = r.html;
      style.push(`justify-content:${r.justify}`);
      if (kind.includes("itle") && !/font-weight/.test(inner)) style.push("font-weight:600");
    }
    if (!fill && !lineColor && !inner) continue;
    out.push(`<div style="${style.filter(Boolean).join(";")}">${inner}</div>`);
  }
}

function background(doc: Document, ctx: Ctx): string | null {
  const bg = deep(doc, NS_P, "bg");
  if (!bg) return null;
  const bgPr = kid(bg, NS_P, "bgPr");
  const c = color(kid(bgPr, NS_A, "solidFill"), ctx);
  if (c) return c;
  const grad = deep(bgPr, NS_A, "gradFill");
  if (grad) {
    const stops = Array.from(grad.getElementsByTagNameNS(NS_A, "gs")).map((gs) => color(gs, ctx)).filter(Boolean);
    if (stops.length) return `linear-gradient(180deg,${stops.join(",")})`;
  }
  const ref = kid(bg, NS_P, "bgRef");
  return ref ? color(ref, ctx) : null;
}

export async function loadPptx(data: ArrayBuffer): Promise<Deck> {
  const zip = await JSZip.loadAsync(data);
  const presXml = await zip.file("ppt/presentation.xml")?.async("string");
  if (!presXml) throw new Error("This isn't a valid PowerPoint (.pptx) file. Old .ppt files must be saved as .pptx first.");
  const pres = parse(presXml);
  const sz = deep(pres, NS_P, "sldSz");
  const width = +(sz?.getAttribute("cx") ?? 12192000) / EMU_PER_PX;
  const height = +(sz?.getAttribute("cy") ?? 6858000) / EMU_PER_PX;
  const presRels = await readRels(zip, "ppt/presentation.xml");
  const order = Array.from(pres.getElementsByTagNameNS(NS_P, "sldId")).map((s) => presRels[s.getAttributeNS(NS_R, "id") ?? ""]).filter(Boolean);

  const theme: Record<string, string> = {};
  const themePath = Object.keys(zip.files).find((p) => /^ppt\/theme\/theme\d+\.xml$/.test(p));
  if (themePath) {
    const t = parse(await zip.file(themePath)!.async("string"));
    const scheme = deep(t, NS_A, "clrScheme");
    for (const c of Array.from(scheme?.children ?? [])) {
      const v = kid(c, NS_A, "srgbClr")?.getAttribute("val") ?? kid(c, NS_A, "sysClr")?.getAttribute("lastClr");
      if (v) theme[c.localName] = "#" + v;
    }
  }
  const media = new Map<string, string>();
  const slides: Slide[] = [];
  const cache = new Map<string, Promise<{ doc: Document; rels: Record<string, string> }>>();
  const loadPart = (p: string) => {
    if (!cache.has(p)) cache.set(p, (async () => ({ doc: parse((await zip.file(p)?.async("string")) ?? "<x/>"), rels: await readRels(zip, p) }))());
    return cache.get(p)!;
  };

  for (const slidePath of order) {
    const slide = await loadPart(slidePath);
    const layoutPath = Object.values(slide.rels).find((t) => t.includes("slideLayout"));
    const layout = layoutPath ? await loadPart(layoutPath) : null;
    const masterPath = layout ? Object.values(layout.rels).find((t) => t.includes("slideMaster")) : undefined;
    const master = masterPath ? await loadPart(masterPath) : null;

    const sizeFrom = (style: string, fallback: number) => {
      const s = master ? deep(deep(master.doc, NS_P, style), NS_A, "defRPr")?.getAttribute("sz") : null;
      return s ? +s / 100 : fallback;
    };
    const base = {
      zip, theme, media, dir: "",
      layoutPh: layout ? phMap(layout.doc) : new Map(),
      masterPh: master ? phMap(master.doc) : new Map(),
      defaults: { title: sizeFrom("titleStyle", 40), body: sizeFrom("bodyStyle", 24), other: sizeFrom("otherStyle", 18) },
    };
    const out: string[] = [];
    const text: string[] = [];
    const bg = background(slide.doc, { ...base, rels: slide.rels }) ?? (layout && background(layout.doc, { ...base, rels: layout.rels })) ?? (master && background(master.doc, { ...base, rels: master.rels })) ?? "#ffffff";
    const showMaster = deep(slide.doc, NS_P, "sld")?.getAttribute("showMasterSp") !== "0";
    if (master && showMaster) await renderTree(deep(master.doc, NS_P, "spTree")!, { ...base, rels: master.rels }, out, [], true);
    if (layout && showMaster) await renderTree(deep(layout.doc, NS_P, "spTree")!, { ...base, rels: layout.rels }, out, [], true);
    const tree = deep(slide.doc, NS_P, "spTree");
    if (tree) await renderTree(tree, { ...base, rels: slide.rels }, out, text, false);

    let notes = "";
    const notesPath = Object.values(slide.rels).find((t) => t.includes("notesSlide"));
    if (notesPath) {
      const nd = parse((await zip.file(notesPath)?.async("string")) ?? "<x/>");
      notes = Array.from(nd.getElementsByTagNameNS(NS_A, "p")).map((p) => Array.from(p.getElementsByTagNameNS(NS_A, "t")).map((t) => t.textContent).join("")).filter((s) => s.trim() && !/^\d+$/.test(s.trim())).join("\n");
    }
    slides.push({
      html: `<div class="pptx-slide" style="position:relative;width:${width}px;height:${height}px;background:${bg};overflow:hidden;font-family:Calibri,'Segoe UI',Arial,sans-serif;color:${theme.dk1 ?? "#000"}">${out.join("")}</div>`,
      text: text.join("\n"),
      notes,
    });
  }
  return { width, height, slides };
}
