/**
 * Glue between the app and the operating system:
 *  - files opened with "Open with AnyFile Studio" (Windows, Android, installed PWA)
 *  - the Android hardware back button
 */
import { registerPlugin } from "@capacitor/core";
import { platform } from "./platform";

type Handlers = { openFiles: (files: File[]) => void; back: () => boolean };

type IncomingFile = { name: string; mime?: string; data: string /* base64 */ };
interface OpenFilePlugin {
  getPending(): Promise<{ files: IncomingFile[] }>;
  addListener(event: "filesOpened", cb: (e: { files: IncomingFile[] }) => void): Promise<{ remove: () => void }>;
}
const OpenFile = registerPlugin<OpenFilePlugin>("OpenFile");

function b64ToFile(f: IncomingFile) {
  const bin = atob(f.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], f.name || "file", { type: f.mime || "" });
}

export function initNativeShell(h: Handlers): () => void {
  const cleanups: (() => void)[] = [];

  if (platform === "electron") {
    const desk = window.anyfileDesktop as any;
    desk?.onOpenFiles?.((list: { name: string; data: ArrayBuffer }[]) => h.openFiles(list.map((f) => new File([f.data], f.name))));
    desk?.ready?.();
  } else if (platform === "android" || platform === "ios") {
    (async () => {
      const { App } = await import("@capacitor/app");
      const sub = await App.addListener("backButton", () => {
        if (!h.back()) App.minimizeApp().catch(() => App.exitApp());
      });
      cleanups.push(() => sub.remove());
      try {
        const pending = await OpenFile.getPending();
        if (pending.files?.length) h.openFiles(pending.files.map(b64ToFile));
        const l = await OpenFile.addListener("filesOpened", (e) => h.openFiles(e.files.map(b64ToFile)));
        cleanups.push(() => l.remove());
      } catch {
        /* plugin not present (e.g. iOS) */
      }
    })();
  } else {
    const lq = (window as any).launchQueue;
    lq?.setConsumer(async (params: any) => {
      const files: File[] = [];
      for (const fh of params.files ?? []) files.push(await fh.getFile());
      if (files.length) h.openFiles(files);
    });
  }
  return () => cleanups.forEach((c) => c());
}
