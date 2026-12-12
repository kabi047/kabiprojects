import { FFmpeg } from "@ffmpeg/ffmpeg";
import { assetUrl } from "../platform";

/** FFmpeg compiled to WebAssembly, shipped inside the app (≈32 MB). Loaded on first use. */
let instance: Promise<FFmpeg> | null = null;
let logs: string[] = [];

function get(): Promise<FFmpeg> {
  if (!instance) {
    instance = (async () => {
      const ff = new FFmpeg();
      ff.on("log", ({ message }) => {
        logs.push(message);
        if (logs.length > 200) logs.shift();
      });
      await ff.load({
        coreURL: assetUrl("vendor/ffmpeg/ffmpeg-core.js"),
        wasmURL: assetUrl("vendor/ffmpeg/ffmpeg-core.wasm"),
      });
      return ff;
    })().catch((e) => {
      instance = null;
      throw e;
    });
  }
  return instance;
}

export type MediaInfo = { duration: number; hasVideo: boolean; hasAudio: boolean; width?: number; height?: number };

let seq = 0;

/**
 * Run ffmpeg with `args`, where the literal "{in}" is replaced by the input path and the
 * last argument is the output file name (extension decides the container).
 */
export async function runFfmpeg(
  input: File,
  args: string[],
  outName: string,
  onProgress?: (ratio: number) => void,
): Promise<Blob> {
  const ff = await get();
  const id = ++seq;
  const inName = `in${id}.${(input.name.split(".").pop() || "bin").toLowerCase()}`;
  const out = `out${id}_${outName}`;
  await ff.writeFile(inName, new Uint8Array(await input.arrayBuffer()));
  const prog = ({ progress }: { progress: number }) => onProgress?.(Math.max(0, Math.min(1, progress)));
  ff.on("progress", prog);
  logs = [];
  try {
    const code = await ff.exec(["-hide_banner", ...args.map((a) => (a === "{in}" ? inName : a)), out]);
    if (code !== 0) throw new Error(lastError());
    const data = (await ff.readFile(out)) as Uint8Array;
    return new Blob([data], { type: mimeFor(outName) });
  } finally {
    ff.off("progress", prog);
    await ff.deleteFile(inName).catch(() => {});
    await ff.deleteFile(out).catch(() => {});
  }
}

/** Run ffmpeg with several inputs (e.g. images → video, or joining clips). */
export async function runFfmpegMulti(inputs: File[], build: (names: string[]) => string[], outName: string, onProgress?: (r: number) => void) {
  const ff = await get();
  const names: string[] = [];
  for (const [i, f] of inputs.entries()) {
    const n = `m${++seq}_${i}.${(f.name.split(".").pop() || "bin").toLowerCase()}`;
    await ff.writeFile(n, new Uint8Array(await f.arrayBuffer()));
    names.push(n);
  }
  const out = `out${++seq}_${outName}`;
  const prog = ({ progress }: { progress: number }) => onProgress?.(Math.max(0, Math.min(1, progress)));
  ff.on("progress", prog);
  logs = [];
  try {
    const code = await ff.exec(["-hide_banner", ...build(names), out]);
    if (code !== 0) throw new Error(lastError());
    return new Blob([(await ff.readFile(out)) as Uint8Array], { type: mimeFor(outName) });
  } finally {
    ff.off("progress", prog);
    for (const n of [...names, out]) await ff.deleteFile(n).catch(() => {});
  }
}

export async function writeTextFile(name: string, text: string) {
  const ff = await get();
  await ff.writeFile(name, new TextEncoder().encode(text));
}

function lastError() {
  const interesting = logs.filter((l) => /error|invalid|unknown|not found|could not|failed|unsupported/i.test(l));
  return (interesting.slice(-3).join(" · ") || logs.slice(-3).join(" · ") || "FFmpeg failed").slice(0, 400);
}

/** Read duration and stream types cheaply through the browser's own media elements. */
export function probeMedia(file: File): Promise<MediaInfo> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    const done = (info: MediaInfo) => {
      URL.revokeObjectURL(url);
      resolve(info);
    };
    v.onloadedmetadata = () =>
      done({
        duration: isFinite(v.duration) ? v.duration : 0,
        hasVideo: v.videoWidth > 0,
        hasAudio: true,
        width: v.videoWidth || undefined,
        height: v.videoHeight || undefined,
      });
    v.onerror = () => done({ duration: 0, hasVideo: /video/.test(file.type), hasAudio: true });
    v.src = url;
  });
}

export function mimeFor(name: string) {
  const ext = name.split(".").pop()!.toLowerCase();
  return (
    {
      mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska",
      avi: "video/x-msvideo", gif: "image/gif", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg",
      oga: "audio/ogg", opus: "audio/opus", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac",
      png: "image/png", jpg: "image/jpeg", webp: "image/webp", ts: "video/mp2t", "3gp": "video/3gpp", wmv: "video/x-ms-wmv",
    } as Record<string, string>
  )[ext] ?? "application/octet-stream";
}
