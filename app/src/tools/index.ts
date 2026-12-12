import { PDF_TOOLS } from "./pdfTools";
import { IMAGE_TOOLS } from "./imageTools";
import { MEDIA_TOOLS } from "./mediaTools";
import { DOC_TOOLS, FILE_TOOLS } from "./docTools";
import type { ToolDef } from "./types";

export * from "./types";

export const TOOLS: ToolDef[] = [...PDF_TOOLS, ...IMAGE_TOOLS, ...MEDIA_TOOLS, ...DOC_TOOLS, ...FILE_TOOLS];

export const toolById = (id: string) => TOOLS.find((t) => t.id === id);

export function searchTools(q: string) {
  const s = q.trim().toLowerCase();
  if (!s) return TOOLS;
  const words = s.split(/\s+/);
  return TOOLS.filter((t) => {
    const hay = `${t.title} ${t.desc} ${t.keywords ?? ""} ${t.accept}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Does this tool accept this file (by its accept string)? */
export function toolAccepts(t: ToolDef, f: File) {
  if (t.accept === "*/*") return true;
  const name = f.name.toLowerCase();
  return t.accept.split(",").some((a) => {
    a = a.trim().toLowerCase();
    if (a.startsWith(".")) return name.endsWith(a);
    if (a.endsWith("/*")) return f.type.startsWith(a.slice(0, -1));
    return f.type === a;
  });
}
