import type { Opts, RunCtx, ToolDef } from "./types";
import { out, parseTime, stem } from "./helpers";

const VIDEO = "video/*,.mp4,.mov,.mkv,.webm,.avi,.m4v,.3gp,.wmv,.flv,.mpg,.mpeg,.ts,.mts,.ogv";
const AUDIO = "audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.oga,.opus,.wma,.aiff,.aif,.amr";
const ANY_MEDIA = VIDEO + "," + AUDIO;

const VIDEO_CODECS: Record<string, string[]> = {
  mp4: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"],
  mov: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k"],
  mkv: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-b:a", "128k"],
  webm: ["-c:v", "libvpx", "-b:v", "1500k", "-deadline", "realtime", "-cpu-used", "8", "-c:a", "libvorbis", "-b:a", "128k"],
  avi: ["-c:v", "mpeg4", "-q:v", "4", "-c:a", "libmp3lame", "-b:a", "160k"],
};

const AUDIO_CODECS: Record<string, (kbps: string) => string[]> = {
  mp3: (b) => ["-c:a", "libmp3lame", "-b:a", b + "k"],
  m4a: (b) => ["-c:a", "aac", "-b:a", b + "k"],
  aac: (b) => ["-c:a", "aac", "-b:a", b + "k"],
  ogg: (b) => ["-c:a", "libvorbis", "-b:a", b + "k"],
  opus: (b) => ["-c:a", "libopus", "-b:a", b + "k"],
  wav: () => ["-c:a", "pcm_s16le"],
  flac: () => ["-c:a", "flac"],
};

async function ff(f: File, args: string[], outName: string, ctx: RunCtx, label = "Processing") {
  const { runFfmpeg } = await import("../engines/ffmpeg");
  ctx.progress(`${label} ${f.name} — loading video engine…`);
  return runFfmpeg(f, args, outName, (r) => ctx.progress(`${label} ${f.name}`, r));
}

async function batch(files: File[], ctx: RunCtx, fn: (f: File) => Promise<{ name: string; blob: Blob }>) {
  const res = [];
  for (const f of files) res.push(await fn(f));
  return { files: res };
}

const trimArgs = (o: Opts) => {
  const s = parseTime(o.start), e = o.end ? parseTime(o.end) : 0;
  if (e && e <= s) throw new Error("The end time must be after the start time.");
  return [...(s ? ["-ss", String(s)] : []), "-i", "{in}", ...(e ? ["-t", String(e - s)] : [])];
};

const AUDIO_FORMAT_OPT = { key: "fmt", label: "Format", type: "select" as const, default: "mp3", choices: [["mp3", "MP3"], ["m4a", "M4A (AAC)"], ["wav", "WAV"], ["flac", "FLAC (lossless)"], ["ogg", "OGG Vorbis"], ["opus", "Opus"]] as [string, string][] };
const BITRATE_OPT = { key: "kbps", label: "Quality", type: "select" as const, default: "192", choices: [["96", "96 kbps (small)"], ["128", "128 kbps"], ["192", "192 kbps (good)"], ["320", "320 kbps (best)"]] as [string, string][], show: (o: Opts) => !["wav", "flac"].includes(o.fmt) };

export const MEDIA_TOOLS: ToolDef[] = [
  {
    id: "convert-video",
    title: "Convert video",
    desc: "MP4, MOV, MKV, WebM, AVI — any to any.",
    cat: "media",
    icon: "🎞",
    accept: VIDEO,
    multiple: true,
    keywords: "mp4 mov mkv webm avi format",
    options: [{ key: "fmt", label: "Convert to", type: "select", default: "mp4", choices: [["mp4", "MP4 (plays everywhere)"], ["mov", "MOV"], ["mkv", "MKV"], ["webm", "WebM"], ["avi", "AVI"]] }],
    run: (files, o, ctx) => batch(files, ctx, async (f) => out(`${stem(f)}.${o.fmt}`, await ff(f, ["-i", "{in}", ...VIDEO_CODECS[o.fmt]], `${stem(f)}.${o.fmt}`, ctx, "Converting"))),
  },
  {
    id: "compress-video",
    title: "Compress video",
    desc: "Make videos small enough to send.",
    cat: "media",
    icon: "⇲",
    accept: VIDEO,
    multiple: true,
    keywords: "reduce size smaller whatsapp email",
    options: [
      { key: "level", label: "Compression", type: "select", default: "28", choices: [["24", "Light (best quality)"], ["28", "Recommended"], ["33", "Strong (smallest)"]] },
      { key: "height", label: "Resolution", type: "select", default: "720", choices: [["0", "Keep"], ["1080", "1080p"], ["720", "720p"], ["480", "480p"], ["360", "360p"]] },
    ],
    run: (files, o, ctx) =>
      batch(files, ctx, async (f) => {
        const vf = +o.height ? ["-vf", `scale=-2:'min(${o.height},ih)'`] : [];
        const args = ["-i", "{in}", ...vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", o.level, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart"];
        return out(`${stem(f)}-compressed.mp4`, await ff(f, args, `${stem(f)}.mp4`, ctx, "Compressing"));
      }),
  },
  {
    id: "trim-media",
    title: "Trim video / audio",
    desc: "Cut out the part you want.",
    cat: "media",
    icon: "✂",
    accept: ANY_MEDIA,
    keywords: "cut clip shorten",
    options: [
      { key: "start", label: "Start (seconds or mm:ss)", type: "text", default: "0:00" },
      { key: "end", label: "End (empty = to the end)", type: "text", default: "" },
      { key: "fast", label: "Fast cut without re-encoding (may start a few seconds early)", type: "checkbox", default: false },
    ],
    async run([f], o, ctx) {
      const ext = (f.name.split(".").pop() || "mp4").toLowerCase();
      const name = `${stem(f)}-trimmed.${ext}`;
      const codec = !o.fast ? (VIDEO_CODECS[ext] ?? (AUDIO_CODECS[ext]?.("192") || [])) : ["-c", "copy", "-avoid_negative_ts", "make_zero"];
      return { files: [out(name, await ff(f, [...trimArgs(o), ...codec], name, ctx, "Trimming"))] };
    },
  },
  {
    id: "extract-audio",
    title: "Video to MP3 / audio",
    desc: "Save the soundtrack of a video.",
    cat: "media",
    icon: "♫",
    accept: VIDEO,
    multiple: true,
    keywords: "mp3 sound music extract",
    options: [AUDIO_FORMAT_OPT, BITRATE_OPT],
    run: (files, o, ctx) => batch(files, ctx, async (f) => out(`${stem(f)}.${o.fmt}`, await ff(f, ["-i", "{in}", "-vn", ...AUDIO_CODECS[o.fmt](o.kbps)], `${stem(f)}.${o.fmt}`, ctx, "Extracting"))),
  },
  {
    id: "video-to-gif",
    title: "Video to GIF",
    desc: "Turn a clip into an animated GIF.",
    cat: "media",
    icon: "GIF",
    accept: VIDEO,
    keywords: "animation meme",
    options: [
      { key: "start", label: "Start (seconds or mm:ss)", type: "text", default: "0" },
      { key: "end", label: "End", type: "text", default: "5" },
      { key: "width", label: "Width", type: "select", default: "480", choices: [["320", "320 px"], ["480", "480 px"], ["640", "640 px"], ["800", "800 px"]] },
      { key: "fps", label: "Frames per second", type: "select", default: "12", choices: [["8", "8"], ["12", "12"], ["15", "15"], ["24", "24"]] },
    ],
    async run([f], o, ctx) {
      const vf = `fps=${o.fps},scale=${o.width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer`;
      return { files: [out(`${stem(f)}.gif`, await ff(f, [...trimArgs(o), "-vf", vf, "-loop", "0"], `${stem(f)}.gif`, ctx, "Making GIF of"))] };
    },
  },
  {
    id: "mute-video",
    title: "Remove audio from video",
    desc: "Mute a video without re-encoding.",
    cat: "media",
    icon: "🔇",
    accept: VIDEO,
    multiple: true,
    keywords: "mute silent sound",
    run: (files, _o, ctx) =>
      batch(files, ctx, async (f) => {
        const name = `${stem(f)}-muted.${(f.name.split(".").pop() || "mp4").toLowerCase()}`;
        return out(name, await ff(f, ["-i", "{in}", "-an", "-c:v", "copy"], name, ctx, "Muting"));
      }),
  },
  {
    id: "rotate-video",
    title: "Rotate / resize video",
    desc: "Fix sideways phone videos or change the resolution.",
    cat: "media",
    icon: "⟳",
    accept: VIDEO,
    options: [
      { key: "rotate", label: "Rotate", type: "select", default: "1", choices: [["none", "Don't rotate"], ["1", "90° clockwise"], ["2", "90° counter-clockwise"], ["180", "180°"]] },
      { key: "height", label: "Resolution", type: "select", default: "0", choices: [["0", "Keep"], ["1080", "1080p"], ["720", "720p"], ["480", "480p"]] },
    ],
    async run([f], o, ctx) {
      const filters = [];
      if (o.rotate === "180") filters.push("transpose=1,transpose=1");
      else if (o.rotate !== "none") filters.push(`transpose=${o.rotate}`);
      if (+o.height) filters.push(`scale=-2:${o.height}`);
      if (!filters.length) throw new Error("Choose a rotation or a new resolution.");
      return { files: [out(`${stem(f)}-edited.mp4`, await ff(f, ["-i", "{in}", "-vf", filters.join(","), ...VIDEO_CODECS.mp4], `${stem(f)}.mp4`, ctx, "Processing"))] };
    },
  },
  {
    id: "speed-media",
    title: "Change speed",
    desc: "Speed up or slow down video and audio.",
    cat: "media",
    icon: "⏩",
    accept: ANY_MEDIA,
    keywords: "fast slow motion timelapse",
    options: [{ key: "speed", label: "Speed", type: "select", default: "2", choices: [["0.5", "0.5× (slow)"], ["0.75", "0.75×"], ["1.25", "1.25×"], ["1.5", "1.5×"], ["2", "2×"], ["4", "4× (timelapse)"]] }],
    async run([f], o, ctx) {
      const s = +o.speed;
      const atempo = s > 2 ? `atempo=2,atempo=${s / 2}` : s < 0.5 ? `atempo=0.5,atempo=${s / 0.5}` : `atempo=${s}`;
      const { probeMedia } = await import("../engines/ffmpeg");
      const info = await probeMedia(f);
      if (info.hasVideo) {
        const name = `${stem(f)}-${s}x.mp4`;
        const args = ["-i", "{in}", "-filter_complex", `[0:v]setpts=PTS/${s}[v];[0:a]${atempo}[a]`, "-map", "[v]", "-map", "[a]", ...VIDEO_CODECS.mp4];
        try {
          return { files: [out(name, await ff(f, args, name, ctx, "Changing speed of"))] };
        } catch {
          // video without an audio track
          return { files: [out(name, await ff(f, ["-i", "{in}", "-vf", `setpts=PTS/${s}`, "-an", ...VIDEO_CODECS.mp4.slice(0, 8)], name, ctx, "Changing speed of"))] };
        }
      }
      const name = `${stem(f)}-${s}x.mp3`;
      return { files: [out(name, await ff(f, ["-i", "{in}", "-af", atempo, ...AUDIO_CODECS.mp3("192")], name, ctx, "Changing speed of"))] };
    },
  },
  {
    id: "video-frame",
    title: "Video screenshot",
    desc: "Save a still frame from any moment as an image.",
    cat: "media",
    icon: "📸",
    accept: VIDEO,
    keywords: "frame thumbnail still capture",
    options: [
      { key: "at", label: "Time (seconds or mm:ss)", type: "text", default: "0:01" },
      { key: "fmt", label: "Format", type: "select", default: "jpg", choices: [["jpg", "JPG"], ["png", "PNG"]] },
    ],
    async run([f], o, ctx) {
      const name = `${stem(f)}-frame.${o.fmt}`;
      return { files: [out(name, await ff(f, ["-ss", String(parseTime(o.at)), "-i", "{in}", "-frames:v", "1", ...(o.fmt === "jpg" ? ["-q:v", "2"] : [])], name, ctx, "Capturing"))] };
    },
  },
  {
    id: "convert-audio",
    title: "Convert audio",
    desc: "MP3, M4A, WAV, FLAC, OGG, Opus, WMA, AIFF, AMR…",
    cat: "media",
    icon: "♪",
    accept: AUDIO,
    multiple: true,
    keywords: "mp3 wav flac m4a ogg format",
    options: [AUDIO_FORMAT_OPT, BITRATE_OPT],
    run: (files, o, ctx) => batch(files, ctx, async (f) => out(`${stem(f)}.${o.fmt}`, await ff(f, ["-i", "{in}", "-vn", ...AUDIO_CODECS[o.fmt](o.kbps)], `${stem(f)}.${o.fmt}`, ctx, "Converting"))),
  },
  {
    id: "audio-volume",
    title: "Volume & normalise",
    desc: "Make quiet recordings louder or even out the volume.",
    cat: "media",
    icon: "🔊",
    accept: ANY_MEDIA,
    multiple: true,
    keywords: "louder loud gain normalize boost",
    options: [{ key: "mode", label: "Adjust", type: "select", default: "norm", choices: [["norm", "Normalise (even loudness)"], ["1.5", "Louder (+50%)"], ["2", "Much louder (×2)"], ["0.5", "Quieter (−50%)"]] }],
    run: (files, o, ctx) =>
      batch(files, ctx, async (f) => {
        const ext = (f.name.split(".").pop() || "mp3").toLowerCase();
        const isAudio = /^audio\//.test(f.type) || ext in AUDIO_CODECS;
        const outExt = isAudio ? (ext in AUDIO_CODECS ? ext : "mp3") : "mp4";
        const af = o.mode === "norm" ? "loudnorm=I=-16:TP=-1.5:LRA=11" : `volume=${o.mode}`;
        const codec = isAudio ? AUDIO_CODECS[outExt]("192") : ["-c:v", "copy", "-c:a", "aac", "-b:a", "160k"];
        const name = `${stem(f)}-volume.${outExt}`;
        return out(name, await ff(f, ["-i", "{in}", "-af", af, ...codec], name, ctx, "Adjusting"));
      }),
  },
  {
    id: "join-audio",
    title: "Join audio files",
    desc: "Combine songs or recordings into one file.",
    cat: "media",
    icon: "⊕",
    accept: AUDIO,
    multiple: true,
    reorder: true,
    min: 2,
    keywords: "merge combine concatenate",
    options: [AUDIO_FORMAT_OPT, BITRATE_OPT],
    async run(files, o, ctx) {
      const { runFfmpegMulti } = await import("../engines/ffmpeg");
      ctx.progress("Loading engine…");
      const name = `joined.${o.fmt}`;
      const blob = await runFfmpegMulti(
        files,
        (names) => [
          ...names.flatMap((n) => ["-i", n]),
          "-filter_complex",
          names.map((_, i) => `[${i}:a]aresample=44100,aformat=channel_layouts=stereo[a${i}]`).join(";") + ";" + names.map((_, i) => `[a${i}]`).join("") + `concat=n=${names.length}:v=0:a=1[out]`,
          "-map",
          "[out]",
          ...AUDIO_CODECS[o.fmt](o.kbps),
        ],
        name,
        (r) => ctx.progress("Joining", r),
      );
      return { files: [out(name, blob)] };
    },
  },
  {
    id: "images-to-video",
    title: "Photos to video (slideshow)",
    desc: "Make an MP4 slideshow from photos.",
    cat: "media",
    icon: "▶",
    accept: "image/png,image/jpeg,.png,.jpg,.jpeg",
    multiple: true,
    reorder: true,
    keywords: "slideshow movie photos",
    options: [{ key: "secs", label: "Seconds per photo", type: "number", default: 3, min: 1, max: 30 }],
    async run(files, o, ctx) {
      const { runFfmpegMulti } = await import("../engines/ffmpeg");
      ctx.progress("Loading engine…");
      const name = "slideshow.mp4";
      const n = files.length;
      const blob = await runFfmpegMulti(
        files,
        (names) => [
          ...names.flatMap((nm) => ["-loop", "1", "-t", String(o.secs), "-i", nm]),
          "-filter_complex",
          names.map((_, i) => `[${i}:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25[v${i}]`).join(";") +
            ";" + names.map((_, i) => `[v${i}]`).join("") + `concat=n=${n}:v=1:a=0[out]`,
          "-map",
          "[out]",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
        ],
        name,
        (r) => ctx.progress("Rendering", r),
      );
      return { files: [out(name, blob)] };
    },
  },
];
