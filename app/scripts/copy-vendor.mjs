// Copies the offline processing engines (WebAssembly + workers + OCR language data)
// from node_modules into public/vendor so they are shipped inside every build:
// web, Windows (Electron) and Android (Capacitor). Nothing is ever fetched online.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nm = (...p) => path.join(root, "node_modules", ...p);
const out = (...p) => path.join(root, "public", "vendor", ...p);

const files = [
  // Video & audio engine (FFmpeg compiled to WebAssembly)
  [nm("@ffmpeg/core/dist/esm/ffmpeg-core.js"), out("ffmpeg/ffmpeg-core.js")],
  [nm("@ffmpeg/core/dist/esm/ffmpeg-core.wasm"), out("ffmpeg/ffmpeg-core.wasm")],
  // PDF security / repair engine (QPDF compiled to WebAssembly)
  [nm("@neslinesli93/qpdf-wasm/dist/qpdf.js"), out("qpdf/qpdf.js")],
  [nm("@neslinesli93/qpdf-wasm/dist/qpdf.wasm"), out("qpdf/qpdf.wasm")],
  // OCR engine (Tesseract) + English language model
  [nm("tesseract.js/dist/worker.min.js"), out("tesseract/worker.min.js")],
  [nm("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"), out("tesseract/lang/eng.traineddata.gz")],
];
for (const f of ["tesseract-core-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js", "tesseract-core-lstm.js", "tesseract-core-simd-lstm.js", "tesseract-core-lstm.wasm", "tesseract-core-simd-lstm.wasm"]) {
  files.push([nm("tesseract.js-core", f), out("tesseract/core", f)]);
}

let copied = 0;
for (const [from, to] of files) {
  if (!fs.existsSync(from)) {
    console.error(`copy-vendor: missing ${path.relative(root, from)} — run npm install`);
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const fromStat = fs.statSync(from);
  if (fs.existsSync(to) && fs.statSync(to).size === fromStat.size) continue;
  fs.copyFileSync(from, to);
  copied++;
}
console.log(`copy-vendor: ${files.length} engine files ready (${copied} copied)`);
