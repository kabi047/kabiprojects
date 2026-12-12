import type { EditorKind } from "../fileTypes";

export type Category =
  | "organize"
  | "optimize"
  | "to-pdf"
  | "from-pdf"
  | "edit"
  | "security"
  | "image"
  | "media"
  | "docs"
  | "files";

export const CATEGORIES: { id: Category; title: string; color: string }[] = [
  { id: "organize", title: "Organize PDF", color: "#e5322d" },
  { id: "optimize", title: "Optimize PDF", color: "#2fa84f" },
  { id: "to-pdf", title: "Convert to PDF", color: "#f0a500" },
  { id: "from-pdf", title: "Convert from PDF", color: "#2c6ecb" },
  { id: "edit", title: "Edit & sign PDF", color: "#8e44ad" },
  { id: "security", title: "PDF security", color: "#34495e" },
  { id: "image", title: "Image tools", color: "#00a3a3" },
  { id: "media", title: "Video & audio", color: "#d6336c" },
  { id: "docs", title: "Documents & data", color: "#1a73e8" },
  { id: "files", title: "Archives & files", color: "#6c757d" },
];

export type Opt =
  | { key: string; label: string; type: "select"; choices: [string, string][]; default: string; show?: (o: Opts) => boolean }
  | { key: string; label: string; type: "number"; default: number; min?: number; max?: number; step?: number; unit?: string; show?: (o: Opts) => boolean }
  | { key: string; label: string; type: "range"; default: number; min: number; max: number; step?: number; fmt?: (v: number) => string; show?: (o: Opts) => boolean }
  | { key: string; label: string; type: "text" | "password"; default: string; placeholder?: string; show?: (o: Opts) => boolean }
  | { key: string; label: string; type: "checkbox"; default: boolean; show?: (o: Opts) => boolean }
  | { key: string; label: string; type: "color"; default: string; show?: (o: Opts) => boolean }
  | { key: string; label: string; type: "file"; accept: string; show?: (o: Opts) => boolean };

export type Opts = Record<string, any>;

export type Output = { name: string; blob: Blob };

export type RunCtx = {
  progress: (msg: string, ratio?: number) => void;
};

export type ToolResult = {
  files: Output[];
  /** Optional rich result shown on screen (e.g. comparison, extracted text, checksums). */
  view?: { kind: "diff"; rows: import("../engines/pdfOps").DiffRow[]; names: [string, string] } | { kind: "text"; text: string } | { kind: "table"; rows: string[][] };
  note?: string;
};

export type ToolDef = {
  id: string;
  title: string;
  desc: string;
  cat: Category;
  icon: string;
  /** file input accept string */
  accept: string;
  multiple?: boolean;
  /** minimum number of files (e.g. compare needs 2) */
  min?: number;
  /** show a camera button (mobile scanning) */
  camera?: boolean;
  /** files can be reordered (merge) */
  reorder?: boolean;
  /** opens the file in an editor instead of running */
  editor?: { kind: EditorKind; tool?: string };
  options?: Opt[];
  run?: (files: File[], opts: Opts, ctx: RunCtx) => Promise<ToolResult>;
  keywords?: string;
};
