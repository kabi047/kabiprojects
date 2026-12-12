import { assetUrl } from "../platform";

/**
 * QPDF compiled to WebAssembly — used for password protection, unlocking,
 * repairing damaged PDFs and lossless optimisation. Loaded on first use.
 */
let factory: Promise<any> | null = null;

function loadFactory(): Promise<any> {
  if (!factory) {
    factory = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = assetUrl("vendor/qpdf/qpdf.js");
      s.onload = () => ((window as any).Module ? resolve((window as any).Module) : reject(new Error("QPDF failed to load")));
      s.onerror = () => reject(new Error("QPDF engine missing"));
      document.head.appendChild(s);
    }).catch((e) => {
      factory = null;
      throw e;
    });
  }
  return factory;
}

export async function runQpdf(input: Uint8Array, args: string[]): Promise<Uint8Array> {
  const create = await loadFactory();
  const errors: string[] = [];
  // The engine binds console.log/error when it is created and prints its messages there;
  // collect them (to show a clear error) instead of spamming the console.
  const { log, error } = console;
  const sink = (...a: unknown[]) => void errors.push(a.join(" "));
  console.log = console.error = sink;
  let mod: any;
  let code: number;
  try {
    mod = await create({ locateFile: () => assetUrl("vendor/qpdf/qpdf.wasm"), noInitialRun: true, print: sink, printErr: sink });
    mod.FS.writeFile("/in.pdf", input);
    try {
      code = mod.callMain([...args.map((a) => (a === "{in}" ? "/in.pdf" : a)), "/out.pdf"]);
    } catch (e: any) {
      code = typeof e?.status === "number" ? e.status : 2;
    }
  } finally {
    Object.assign(console, { log, error });
  }
  // qpdf exit codes: 0 ok, 3 ok-with-warnings, 2 error
  if (code !== 0 && code !== 3) {
    const msg = errors.join(" ").replace(/\/in\.pdf:?\s*/g, "").replace(/this\.program:?\s*/g, "");
    if (/invalid password/i.test(msg)) throw new Error("Wrong password.");
    throw new Error(msg.slice(0, 300) || "QPDF could not process this file.");
  }
  return mod.FS.readFile("/out.pdf");
}

export const protectPdf = (bytes: Uint8Array, userPw: string, ownerPw: string, allowPrint: boolean, allowCopy: boolean) =>
  runQpdf(bytes, [
    "{in}",
    "--encrypt",
    userPw,
    ownerPw || userPw,
    "256",
    `--print=${allowPrint ? "full" : "none"}`,
    `--extract=${allowCopy ? "y" : "n"}`,
    `--modify=${allowCopy ? "all" : "none"}`,
    "--",
  ]);

export const unlockPdf = (bytes: Uint8Array, password: string) =>
  runQpdf(bytes, [`--password=${password}`, "--decrypt", "{in}"]);

export const repairPdf = (bytes: Uint8Array) => runQpdf(bytes, ["{in}", "--object-streams=generate", "--compress-streams=y"]);

export const optimizePdf = (bytes: Uint8Array) =>
  runQpdf(bytes, ["{in}", "--object-streams=generate", "--compress-streams=y", "--recompress-flate", "--compression-level=9", "--remove-unreferenced-resources=yes"]);
