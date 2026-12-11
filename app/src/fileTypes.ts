import { extOf } from "./utils";

export type EditorKind = "pdf" | "image" | "document" | "sheet" | "text" | "media" | "binary";

export const EDITOR_LABELS: Record<EditorKind, string> = {
  pdf: "PDF editor",
  image: "Image editor",
  document: "Document editor",
  sheet: "Spreadsheet editor",
  text: "Text / code editor",
  media: "Audio / video player",
  binary: "Hex viewer",
};

const IMAGE = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "ico", "avif"];
const DOCUMENT = ["docx", "doc", "rtf", "odt", "htm", "html"];
const SHEET = ["xlsx", "xls", "xlsm", "ods", "csv", "tsv"];
const MEDIA = ["mp3", "wav", "ogg", "oga", "m4a", "aac", "flac", "opus", "mp4", "webm", "mov", "m4v", "ogv", "mkv"];
const TEXT = [
  "txt", "md", "markdown", "json", "xml", "yml", "yaml", "toml", "ini", "cfg", "conf", "log", "env",
  "js", "mjs", "cjs", "ts", "tsx", "jsx", "css", "scss", "less", "py", "java", "c", "h", "cpp", "hpp",
  "cs", "go", "rs", "rb", "php", "sh", "bat", "ps1", "sql", "kt", "swift", "dart", "lua", "r", "tex",
  "srt", "vtt", "svg",
];

export function detectEditor(file: File): EditorKind {
  const ext = extOf(file.name);
  const mime = file.type;
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (ext === "svg") return "image";
  if (IMAGE.includes(ext) || mime.startsWith("image/")) return "image";
  if (["docx", "html", "htm", "rtf", "odt", "doc"].includes(ext)) return "document";
  if (SHEET.includes(ext)) return "sheet";
  if (MEDIA.includes(ext) || mime.startsWith("audio/") || mime.startsWith("video/")) return "media";
  if (TEXT.includes(ext) || mime.startsWith("text/") || mime.includes("json") || mime.includes("xml")) return "text";
  return "binary";
}

/** Which editors make sense to offer in the "Open with" menu for this file. */
export function compatibleEditors(file: File): EditorKind[] {
  const primary = detectEditor(file);
  const all: EditorKind[] = [primary];
  const add = (k: EditorKind) => !all.includes(k) && all.push(k);
  const ext = extOf(file.name);
  if (DOCUMENT.includes(ext) || SHEET.includes(ext) || primary === "binary") add("text");
  if (ext === "csv" || ext === "tsv") add("text");
  if (ext === "svg") add("text");
  if (ext === "md" || ext === "markdown" || ext === "txt") add("document");
  add("binary");
  return all;
}

export const ACCEPT_ALL = "*/*";
