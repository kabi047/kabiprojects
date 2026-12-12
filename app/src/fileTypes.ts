import { extOf } from "./utils";
import { ALL_IMAGE_EXT } from "./engines/imageDecode";

export type EditorKind = "pdf" | "image" | "document" | "sheet" | "slides" | "text" | "media" | "zip" | "epub" | "binary";

export const EDITOR_LABELS: Record<EditorKind, string> = {
  pdf: "PDF editor",
  image: "Image editor",
  document: "Document editor",
  sheet: "Spreadsheet editor",
  slides: "Slides viewer",
  text: "Text / code editor",
  media: "Audio / video player",
  zip: "Archive browser",
  epub: "eBook reader",
  binary: "Hex viewer",
};

const DOCUMENT = ["docx", "doc", "rtf", "odt", "htm", "html", "xhtml"];
const SHEET = ["xlsx", "xls", "xlsm", "xlsb", "ods", "csv", "tsv", "numbers", "fods"];
export const MEDIA_EXT = [
  "mp3", "wav", "ogg", "oga", "m4a", "aac", "flac", "opus", "wma", "aiff", "aif", "amr", "mid", "midi",
  "mp4", "webm", "mov", "m4v", "ogv", "mkv", "avi", "wmv", "flv", "3gp", "mpg", "mpeg", "ts", "mts", "m2ts",
];
const ZIP = ["zip", "cbz", "jar", "apk", "xpi", "whl", "nupkg", "vsix"];
export const TEXT_EXT = [
  "txt", "text", "md", "markdown", "rst", "adoc", "json", "jsonc", "json5", "geojson", "ndjson", "xml", "xsd", "xsl", "plist",
  "yml", "yaml", "toml", "ini", "cfg", "conf", "properties", "log", "env", "gitignore", "editorconfig", "dockerfile", "makefile",
  "js", "mjs", "cjs", "ts", "mts", "cts", "tsx", "jsx", "vue", "svelte", "astro", "css", "scss", "sass", "less", "styl",
  "py", "pyw", "ipynb", "java", "kt", "kts", "scala", "groovy", "gradle", "c", "h", "cpp", "cc", "cxx", "hpp", "hh", "m", "mm",
  "cs", "fs", "vb", "go", "rs", "rb", "php", "pl", "pm", "sh", "bash", "zsh", "fish", "bat", "cmd", "ps1", "psm1",
  "sql", "swift", "dart", "lua", "r", "jl", "hs", "elm", "erl", "ex", "exs", "clj", "lisp", "scm", "ml", "nim", "zig", "v", "sol",
  "tex", "bib", "srt", "vtt", "ass", "csv", "tsv", "graphql", "gql", "proto", "tf", "hcl", "nginx", "htaccess", "diff", "patch",
  "svg", "reg", "nfo", "asm", "s", "cmake", "lock", "sum", "mod",
];

export function detectEditor(file: File): EditorKind {
  const ext = extOf(file.name) || file.name.toLowerCase();
  const mime = file.type;
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (ext === "svg") return "image";
  if (ALL_IMAGE_EXT.includes(ext) || (mime.startsWith("image/") && !mime.includes("svg"))) return "image";
  if (DOCUMENT.includes(ext)) return "document";
  if (SHEET.includes(ext)) return "sheet";
  if (ext === "pptx" || ext === "ppsx") return "slides";
  if (ext === "epub") return "epub";
  if (ZIP.includes(ext) || mime === "application/zip") return "zip";
  if (MEDIA_EXT.includes(ext) || mime.startsWith("audio/") || mime.startsWith("video/")) return "media";
  if (TEXT_EXT.includes(ext) || mime.startsWith("text/") || mime.includes("json") || mime.includes("xml") || mime.includes("javascript")) return "text";
  return "binary";
}

/** Which editors make sense to offer in the "Open with" menu for this file. */
export function compatibleEditors(file: File): EditorKind[] {
  const primary = detectEditor(file);
  const all: EditorKind[] = [primary];
  const add = (k: EditorKind) => !all.includes(k) && all.push(k);
  const ext = extOf(file.name);
  if (["docx", "xlsx", "pptx", "odt", "ods", "epub", "ppsx"].includes(ext)) add("zip");
  if (DOCUMENT.includes(ext) || SHEET.includes(ext) || primary === "binary") add("text");
  if (ext === "csv" || ext === "tsv" || ext === "svg") add("text");
  if (ext === "md" || ext === "markdown" || ext === "txt") add("document");
  add("binary");
  return all;
}

export const ACCEPT_ALL = "*/*";
