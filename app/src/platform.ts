/**
 * One place that knows which shell the app runs in:
 *  - "electron": Windows / desktop app. Saves through a native Save dialog.
 *  - "android":  Capacitor app. Saves into Documents/AnyFile Studio and offers the share sheet.
 *  - "web":      Browser / installed PWA. Saves as a download.
 * Everything else in the app calls saveFile / saveFiles and doesn't care.
 */
import { Capacitor } from "@capacitor/core";

type DesktopBridge = {
  saveFile(name: string, data: ArrayBuffer): Promise<string | null>;
  saveFiles(files: { name: string; data: ArrayBuffer }[]): Promise<string | null>;
  showItem(path: string): Promise<void>;
};

declare global {
  interface Window {
    anyfileDesktop?: DesktopBridge;
  }
}

export type Platform = "electron" | "android" | "ios" | "web";

export const platform: Platform = window.anyfileDesktop
  ? "electron"
  : Capacitor.isNativePlatform()
    ? (Capacitor.getPlatform() as "android" | "ios")
    : "web";

export const isNative = platform !== "web";

export type SaveResult = { ok: boolean; where?: string; cancelled?: boolean };
type Listener = (msg: { text: string; path?: string; share?: () => void }) => void;
const listeners = new Set<Listener>();
/** The app shell shows a toast when a file is saved. */
export function onSaved(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = (m: Parameters<Listener>[0]) => listeners.forEach((l) => l(m));

const FOLDER = "AnyFile Studio";

function webDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

async function nativeWrite(blob: Blob, filename: string): Promise<string> {
  const { Filesystem, Directory } = await import("@capacitor/filesystem");
  const safe = filename.replace(/[\\/:*?"<>|]/g, "_");
  // Avoid overwriting: add (2), (3)… when needed.
  let name = safe;
  for (let n = 2; n < 1000; n++) {
    try {
      await Filesystem.stat({ path: `${FOLDER}/${name}`, directory: Directory.Documents });
      const dot = safe.lastIndexOf(".");
      name = dot > 0 ? `${safe.slice(0, dot)} (${n})${safe.slice(dot)}` : `${safe} (${n})`;
    } catch {
      break;
    }
  }
  const path = `${FOLDER}/${name}`;
  // Write in chunks so big videos don't need one giant base64 string in memory.
  const CHUNK = 3 * 1024 * 1024;
  for (let off = 0; off < Math.max(1, blob.size); off += CHUNK) {
    const data = await blobToBase64(blob.slice(off, off + CHUNK));
    if (off === 0) await Filesystem.writeFile({ path, data, directory: Directory.Documents, recursive: true });
    else await Filesystem.appendFile({ path, data, directory: Directory.Documents });
  }
  const { uri } = await Filesystem.getUri({ path, directory: Directory.Documents });
  return uri;
}

async function shareUris(uris: string[]) {
  const { Share } = await import("@capacitor/share");
  await Share.share(uris.length === 1 ? { url: uris[0] } : { files: uris });
}

export async function saveFile(blob: Blob, filename: string): Promise<SaveResult> {
  try {
    if (platform === "electron") {
      const where = await window.anyfileDesktop!.saveFile(filename, await blob.arrayBuffer());
      if (!where) return { ok: false, cancelled: true };
      emit({ text: `Saved ${filename}`, path: where });
      return { ok: true, where };
    }
    if (platform === "android" || platform === "ios") {
      const uri = await nativeWrite(blob, filename);
      emit({ text: `Saved to Documents/${FOLDER}/${filename}`, share: () => shareUris([uri]) });
      return { ok: true, where: uri };
    }
    webDownload(blob, filename);
    emit({ text: `Downloaded ${filename}` });
    return { ok: true };
  } catch (e: any) {
    emit({ text: `Couldn't save ${filename}: ${e?.message ?? e}` });
    return { ok: false };
  }
}

/** Save several outputs at once (one folder prompt on desktop). */
export async function saveFiles(files: { name: string; blob: Blob }[]): Promise<SaveResult> {
  if (files.length === 1) return saveFile(files[0].blob, files[0].name);
  try {
    if (platform === "electron") {
      const list = await Promise.all(files.map(async (f) => ({ name: f.name, data: await f.blob.arrayBuffer() })));
      const where = await window.anyfileDesktop!.saveFiles(list);
      if (!where) return { ok: false, cancelled: true };
      emit({ text: `Saved ${files.length} files`, path: where });
      return { ok: true, where };
    }
    if (platform === "android" || platform === "ios") {
      const uris: string[] = [];
      for (const f of files) uris.push(await nativeWrite(f.blob, f.name));
      emit({ text: `Saved ${files.length} files to Documents/${FOLDER}`, share: () => shareUris(uris) });
      return { ok: true };
    }
    for (const f of files) {
      webDownload(f.blob, f.name);
      await new Promise((r) => setTimeout(r, 300));
    }
    emit({ text: `Downloaded ${files.length} files` });
    return { ok: true };
  } catch (e: any) {
    emit({ text: `Couldn't save: ${e?.message ?? e}` });
    return { ok: false };
  }
}

export function revealInFolder(path: string) {
  window.anyfileDesktop?.showItem(path);
}

/** Absolute URL for a file shipped in public/ (works in web, Electron app:// and Capacitor). */
export function assetUrl(rel: string) {
  return new URL(rel, document.baseURI).href;
}
