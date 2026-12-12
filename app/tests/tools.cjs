// End-to-end test of the Tools hub: runs real conversions in Chromium and checks the outputs.
// Usage: npm run build && npm run preview (another terminal), then: node tests/tools.cjs [workdir]
// Needs: Playwright + Chromium, and the `ffmpeg` command (only to create sample media files).
const path = require("path"), fs = require("fs"), os = require("os");
const { execFileSync } = require("child_process");
const { chromium } = require("playwright");
const APP = path.resolve(__dirname, "..");
const S = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), "anyfile-tools-"));
const BASE = process.env.BASE_URL || "http://localhost:4173/";
const SM = path.join(S, "samples");
fs.mkdirSync(SM, { recursive: true });
execFileSync(process.execPath, [path.join(__dirname, "make-samples.mjs"), SM], { stdio: "inherit" });
const req = (m) => require(path.join(APP, "node_modules", m));
const { PDFDocument } = req("pdf-lib");
const XLSX = req("xlsx");
const JSZip = req("jszip");

const sh = (cmd, args) => execFileSync(cmd, args, { stdio: "pipe" });
// --- extra samples ---
sh("ffmpeg", ["-y", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=15", "-f", "lavfi", "-i", "sine=frequency=440", "-t", "3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path.join(SM, "clip.mp4")]);
sh("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=330", "-t", "2", path.join(SM, "tone.wav")]);
sh("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=550", "-t", "1", path.join(SM, "tone2.mp3")]);
sh("convert", ["-size", "900x500", "xc:white", "-fill", "black", "-gravity", "center", "-pointsize", "56", "-annotate", "0", "Hello OCR 2024\nprivate offline scan", path.join(SM, "photo.jpg")]);
const EXIF = path.join(__dirname, "fixtures", "exif.py");
sh("python3", [EXIF, "add", path.join(SM, "photo.jpg")]);
sh("convert", ["-size", "300x200", "xc:#3a3", path.join(SM, "green.png")]);
sh("convert", ["-size", "200x300", "xc:#a33", path.join(SM, "red.tiff")]);

(async () => {
  // PPTX via pptxgenjs, EPUB via JSZip
  const PptxGenJS = req("pptxgenjs");
  const pres = new PptxGenJS();
  for (const t of ["First slide", "Second slide"]) {
    const s = pres.addSlide();
    s.background = { color: "1F6FEB" };
    s.addText(t, { x: 1, y: 1, w: 8, h: 1.5, fontSize: 40, color: "FFFFFF", bold: true });
    s.addNotes("Notes for " + t);
  }
  fs.writeFileSync(path.join(SM, "deck.pptx"), Buffer.from(await pres.write({ outputType: "arraybuffer" })));
  const ep = new JSZip();
  ep.file("mimetype", "application/epub+zip");
  ep.file("META-INF/container.xml", `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  ep.file("OEBPS/content.opf", `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Test Book</dc:title><dc:creator>An Author</dc:creator></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`);
  ep.file("OEBPS/c1.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter One</h1><p>It was a dark night.</p></body></html>`);
  ep.file("OEBPS/c2.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter Two</h1></body></html>`);
  fs.writeFileSync(path.join(SM, "book.epub"), await ep.generateAsync({ type: "nodebuffer" }));

  const results = [];
  const ok = (name, cond, extra = "") => {
    results.push(`${cond ? "PASS" : "FAIL"} ${name} ${extra}`);
    console.log(results[results.length - 1]);
  };
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
  await page.goto(BASE);
  await page.waitForSelector(".tool-grid");
  await page.screenshot({ path: path.join(S, "home.png") });
  ok("home lists tools", (await page.locator(".tool-card").count()) > 60, String(await page.locator(".tool-card").count()));

  const pane = () => page.locator("section.pane:not([hidden])");
  const files = (...n) => n.map((x) => path.join(SM, x));

  /** Open tool by title, add files, set options, run; returns {names, error, saved:[paths]} */
  async function tool(title, inputs, opts = {}, { timeout = 120000, save = 1 } = {}) {
    await page.click(".brand");
    await page.locator(".tool-search input").fill("");
    await page.locator(".tool-card", { has: page.locator(".tool-title", { hasText: new RegExp("^" + title.replace(/[()]/g, "\\$&") + "$") }) }).first().click();
    const p = pane();
    await p.locator(".tool-files input[type=file]:not([capture])").setInputFiles(inputs);
    for (const [label, v] of Object.entries(opts)) {
      const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const field = p.locator(".field").filter({ has: page.locator(":scope > span", { hasText: new RegExp("^" + esc) }) }).first();
      const el = field.locator("select, input").first();
      const tag = await el.evaluate((e) => e.tagName + ":" + (e.type || ""));
      if (tag.startsWith("SELECT")) await el.selectOption(String(v));
      else if (tag.endsWith("checkbox")) await el.setChecked(!!v);
      else if (tag.endsWith("file")) await el.setInputFiles(v);
      else await el.fill(String(v));
    }
    await p.locator(".run-btn").click();
    await p.locator(".results, .error-box").first().waitFor({ timeout });
    if (await p.locator(".error-box").count()) return { error: await p.locator(".error-box").innerText(), names: [] };
    const names = await p.locator(".results .file-list .fl-name").allInnerTexts();
    const note = (await p.locator(".results .note").count()) ? await p.locator(".results .note").innerText() : "";
    const saved = [];
    for (let i = 0; i < Math.min(save, names.length); i++) {
      const [d] = await Promise.all([page.waitForEvent("download"), p.locator(".results .file-list li").nth(i).getByRole("button", { name: "Save" }).click()]);
      const fp = path.join(S, "out-" + d.suggestedFilename());
      await d.saveAs(fp);
      saved.push(fp);
    }
    return { names, saved, note };
  }
  const pages = async (fp) => (await PDFDocument.load(fs.readFileSync(fp), { ignoreEncryption: true })).getPageCount();
  const text = (fp) => sh("pdftotext", [fp, "-"]).toString();
  const probe = (fp) => JSON.parse(sh("ffprobe", ["-v", "quiet", "-print_format", "json", "-show_streams", "-show_format", fp]).toString());
  const step = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      ok(name, false, "CRASH " + e.message.split("\n")[0]);
      await page.screenshot({ path: path.join(S, "fail-" + name.replace(/\W+/g, "_") + ".png") });
    }
  };

  // ---------- PDF ----------
  await step("merge", async () => {
    const r = await tool("Merge PDF", files("sample.pdf", "green.png", "sample.pdf"));
    ok("merge pdf+image", r.saved && (await pages(r.saved[0])) === 7, r.error || "");
  });
  await step("split", async () => {
    const r = await tool("Split PDF", files("sample.pdf"), {}, { save: 0 });
    ok("split each page", r.names.length === 3, r.names.join());
    const r2 = await tool("Split PDF", files("sample.pdf"), { Split: "ranges", Ranges: "1-2, 3" }, { save: 1 });
    ok("split ranges", r2.names.length === 2 && (await pages(r2.saved[0])) === 2, r2.error || r2.names.join());
  });
  await step("remove pages", async () => {
    const r = await tool("Remove pages", files("sample.pdf"), { "Pages to remove": "2" });
    ok("remove pages", (await pages(r.saved[0])) === 2 && !text(r.saved[0]).includes("page 2"), r.error || "");
  });
  await step("rotate", async () => {
    const r = await tool("Rotate PDF", files("sample.pdf"), { Rotate: "180" });
    const d = await PDFDocument.load(fs.readFileSync(r.saved[0]));
    const src = await PDFDocument.load(fs.readFileSync(path.join(SM, "sample.pdf")));
    const want = src.getPages().map((p) => (p.getRotation().angle + 180) % 360);
    ok("rotate pdf", d.getPages().every((p, i) => p.getRotation().angle === want[i]), d.getPages().map((p) => p.getRotation().angle).join());
  });
  await step("compress", async () => {
    const r = await tool("Compress PDF", files("sample.pdf"), { Compression: "lossless" });
    ok("compress lossless", (await pages(r.saved[0])) === 3 && text(r.saved[0]).includes("Hello page 1"), r.error || r.note);
  });
  await step("protect/unlock", async () => {
    const r = await tool("Protect PDF", files("sample.pdf"), { Password: "s3cret", "Repeat password": "s3cret" });
    let encrypted = false;
    try {
      sh("pdftotext", [r.saved[0], "-"]);
    } catch {
      encrypted = true;
    }
    ok("protect pdf (needs password)", encrypted && sh("pdftotext", ["-upw", "s3cret", r.saved[0], "-"]).toString().includes("Hello page 1"), r.error || "");
    fs.copyFileSync(r.saved[0], path.join(SM, "locked.pdf"));
    const bad = await tool("Unlock PDF", files("locked.pdf"), { "Current password": "wrong" }, { save: 0 });
    ok("unlock wrong password", /wrong password/i.test(bad.error || ""), bad.error);
    const u = await tool("Unlock PDF", files("locked.pdf"), { "Current password": "s3cret" });
    ok("unlock pdf", text(u.saved[0]).includes("Hello page 1"), u.error || "");
  });
  await step("watermark", async () => {
    const r = await tool("Add watermark", files("sample.pdf"), { Text: "SECRET STAMP" });
    ok("watermark", (await pages(r.saved[0])) === 3, r.error || "");
    sh("pdftoppm", ["-png", "-r", "40", "-f", "1", "-l", "1", r.saved[0], path.join(S, "wm")]);
  });
  await step("page numbers", async () => {
    const r = await tool("Page numbers", files("sample.pdf"), { Format: "Page {n} of {total}" });
    ok("page numbers", text(r.saved[0]).includes("Page 2 of 3"), r.error || "");
  });
  await step("crop", async () => {
    const r = await tool("Crop PDF", files("sample.pdf"), { "Top (mm)": 20 });
    const d = await PDFDocument.load(fs.readFileSync(r.saved[0]));
    ok("crop pdf", Math.round(d.getPage(0).getHeight()) === Math.round(792 - 30 * 72 / 25.4) || d.getPage(0).getHeight() < 792, String(d.getPage(0).getHeight()));
  });
  await step("redact", async () => {
    const r = await tool("Redact PDF", files("sample.pdf"), { "Words or phrases": "Hello page 2" });
    const t = text(r.saved[0]);
    ok("redact removes text", !t.includes("Hello page 2") && t.includes("Hello page 1"), r.error || r.note);
  });
  await step("metadata", async () => {
    const r = await tool("Edit PDF properties", files("sample.pdf"), { Title: "My Title", Author: "Me" });
    const d = await PDFDocument.load(fs.readFileSync(r.saved[0]));
    ok("pdf metadata", d.getTitle() === "My Title" && d.getAuthor() === "Me");
  });
  await step("pdf to jpg", async () => {
    const r = await tool("PDF to JPG / PNG", files("sample.pdf"), { Format: "png" });
    ok("pdf to png", r.names.length === 3 && fs.readFileSync(r.saved[0])[1] === 0x50, r.names.join());
  });
  await step("pdf to word", async () => {
    const r = await tool("PDF to Word", files("sample.pdf"));
    const mammoth = req("mammoth");
    const h = (await mammoth.extractRawText({ path: r.saved[0] })).value;
    ok("pdf to word", h.includes("Hello page 1"), h.slice(0, 60));
  });
  await step("pdf to excel/ppt/text", async () => {
    const x = await tool("PDF to Excel", files("sample.pdf"));
    ok("pdf to excel", XLSX.read(fs.readFileSync(x.saved[0])).SheetNames.length >= 1);
    const p = await tool("PDF to PowerPoint", files("sample.pdf"));
    const z = await JSZip.loadAsync(fs.readFileSync(p.saved[0]));
    ok("pdf to pptx", Object.keys(z.files).filter((n) => /slides\/slide\d+\.xml$/.test(n)).length === 3);
    const t = await tool("PDF to text", files("sample.pdf"));
    ok("pdf to text", fs.readFileSync(t.saved[0], "utf8").includes("Hello page 3"));
  });
  await step("ocr", async () => {
    const r = await tool("Image to text (OCR)", files("photo.jpg"), {}, { timeout: 180000 });
    const t = r.saved ? fs.readFileSync(r.saved[0], "utf8") : "";
    ok("ocr image", /Hello\s*OCR/i.test(t), r.error || JSON.stringify(t.slice(0, 60)));
    const p = await tool("OCR PDF", files("green.png", "photo.jpg"), {}, { timeout: 180000, save: 2 });
    ok("ocr pdf searchable", p.saved && /Hello\s*OCR/i.test(text(p.saved[1])), p.error || "");
  });
  await step("images to pdf", async () => {
    const r = await tool("JPG / images to PDF", files("photo.jpg", "green.png", "red.tiff"));
    ok("images (incl. TIFF) to pdf", (await pages(r.saved[0])) === 3, r.error || "");
    const s = await tool("Scan to PDF", files("photo.jpg"), { Look: "bw" });
    ok("scan to pdf", (await pages(s.saved[0])) === 1, s.error || "");
  });
  await step("office to pdf", async () => {
    const w = await tool("Word to PDF", files("sample.docx"));
    ok("word to pdf", w.saved && text(w.saved[0]).includes("Quarterly"), w.error || "");
    const x = await tool("Excel to PDF", files("sample.xlsx"));
    ok("excel to pdf", x.saved && text(x.saved[0]).includes("Apple"), x.error || "");
    const p = await tool("PowerPoint to PDF", files("deck.pptx"));
    ok("ppt to pdf", p.saved && (await pages(p.saved[0])) === 2, p.error || "");
    const m = await tool("Text & code to PDF", files("notes.md", "data.json"), {}, { save: 2 });
    ok("markdown+json to pdf", m.saved && text(m.saved[0]).includes("Title") && text(m.saved[1]).includes('"b"'), m.error || "");
  });
  await step("compare", async () => {
    const r = await tool("Compare documents", files("sample.pdf", "out-sample-edited.pdf").filter((f) => fs.existsSync(f)).length === 2 ? files("sample.pdf", "out-sample-edited.pdf") : [path.join(SM, "sample.pdf"), path.join(S, "out-sample-edited.pdf")], {}, { save: 0 });
    ok("compare docs", (await pane().locator(".diff-row.del").count()) >= 1, r.error || r.note);
  });

  // ---------- images ----------
  await step("image tools", async () => {
    const c = await tool("Compress images", files("photo.jpg"), { "Save as": "webp" });
    ok("compress image to webp", c.saved && fs.readFileSync(c.saved[0]).subarray(8, 12).toString() === "WEBP", c.error || c.note);
    const r = await tool("Resize images", files("green.png"), { "Resize by": "pixels", "Width (px, 0 = auto)": 150 });
    ok("resize image", r.names[0]?.includes("150x100"), r.names.join());
    const v = await tool("Convert images", files("red.tiff"), { "Convert to": "ico" });
    const ico = fs.readFileSync(v.saved[0]);
    ok("tiff to ico", ico[2] === 1 && ico.readUInt16LE(4) === 6, v.error || "");
    const b = await tool("Convert images", files("green.png"), { "Convert to": "bmp" });
    ok("png to bmp", fs.readFileSync(b.saved[0]).subarray(0, 2).toString() === "BM");
    const m = await tool("Remove photo location & metadata", files("photo.jpg"));
    const before = sh("python3", [EXIF, "read", path.join(SM, "photo.jpg")]).toString().trim();
    const after = sh("python3", [EXIF, "read", m.saved[0]]).toString().trim();
    ok("strip gps", before === "gps=True make=TestCam" && after === "gps=False make=", before + " → " + after);
    const w = await tool("Watermark images", files("green.png"));
    ok("watermark image", w.saved && fs.statSync(w.saved[0]).size > 0);
    const rt = await tool("Rotate & flip images", files("green.png"));
    ok("rotate image", rt.saved && fs.readFileSync(rt.saved[0]).readUInt32BE(16) === 200);
  });

  // ---------- docs ----------
  await step("doc tools", async () => {
    const s = await tool("Convert spreadsheets", files("sample.xlsx"), { "Convert to": "json" });
    ok("xlsx to json", JSON.parse(fs.readFileSync(s.saved[0], "utf8")).Fruit?.[0]?.Item === "Apple", s.error || "");
    const c = await tool("Convert spreadsheets", files("sample.xlsx"), { "Convert to": "csv" }, { save: 0 });
    ok("xlsx to csv (per sheet)", c.names.length === 2, c.names.join());
    const w = await tool("Convert Word documents", files("sample.docx"), { "Convert to": "md" });
    ok("docx to md", fs.readFileSync(w.saved[0], "utf8").includes("# Quarterly"));
    const d = await tool("Text / Markdown / HTML to Word", files("notes.md"));
    const mammoth = req("mammoth");
    ok("md to docx", (await mammoth.convertToHtml({ path: d.saved[0] })).value.includes("<h1>Title</h1>"));
    const pi = await tool("PowerPoint to images", files("deck.pptx"), {}, { save: 0 });
    ok("pptx to images", pi.names.length === 2);
  });

  // ---------- files ----------
  await step("file tools", async () => {
    const z = await tool("Create ZIP", files("green.png", "notes.md"));
    const zip = await JSZip.loadAsync(fs.readFileSync(z.saved[0]));
    ok("create zip", Object.keys(zip.files).sort().join() === "green.png,notes.md");
    fs.copyFileSync(z.saved[0], path.join(SM, "pack.zip"));
    const e = await tool("Extract ZIP", files("pack.zip"), {}, { save: 0 });
    ok("extract zip", e.names.length === 2);
    const h = await tool("File info & checksum", files("blob.bin"), {}, { save: 0 });
    const want = require("crypto").createHash("sha256").update(fs.readFileSync(path.join(SM, "blob.bin"))).digest("hex");
    ok("sha256", (await pane().locator(".result-table").innerText()).includes(want));
  });

  // ---------- viewers ----------
  await step("viewers", async () => {
    await page.click(".brand");
    await page.setInputFiles(".home input[type=file]", files("deck.pptx"));
    await pane().locator(".slide-stage").waitFor();
    ok("pptx viewer", (await pane().locator(".slide-stage").innerText()).includes("First slide") && (await pane().locator(".slide-notes").innerText()).includes("Notes for First"));
    await page.screenshot({ path: path.join(S, "slides.png") });
    await page.click(".brand");
    await page.setInputFiles(".home input[type=file]", files("pack.zip"));
    await pane().locator(".zip-list td").first().waitFor();
    ok("zip viewer", (await pane().locator(".zip-list").innerText()).includes("notes.md"));
    await pane().locator("tr", { hasText: "notes.md" }).getByRole("button", { name: "Open" }).click();
    await pane().locator(".cm-content").waitFor();
    ok("open file from zip", (await pane().locator(".cm-content").innerText()).includes("# Title"));
    await page.click(".brand");
    await page.setInputFiles(".home input[type=file]", files("book.epub"));
    await pane().locator(".epub-frame").waitFor();
    await page.waitForTimeout(300);
    ok("epub viewer", (await pane().frameLocator(".epub-frame").locator("h1").innerText()) === "Chapter One");
    await page.click(".brand");
    await page.setInputFiles(".home input[type=file]", files("red.tiff"));
    await pane().locator(".img-canvas").waitFor();
    ok("tiff opens in image editor", true);
  });

  // ---------- video & audio (ffmpeg.wasm) ----------
  await step("media", async () => {
    const c = await tool("Convert video", files("clip.mp4"), { "Convert to": "webm" }, { timeout: 240000 });
    const pc = c.saved && probe(c.saved[0]);
    ok("mp4 to webm", pc && pc.streams.some((s) => s.codec_name === "vp8"), c.error || "");
    const k = await tool("Compress video", files("clip.mp4"), { Resolution: "360" }, { timeout: 240000 });
    ok("compress video", k.saved && probe(k.saved[0]).streams.some((s) => s.codec_name === "h264"), k.error || "");
    const t = await tool("Trim video / audio", files("clip.mp4"), { "Start (seconds or mm:ss)": "1", "End (empty = to the end)": "2" }, { timeout: 240000 });
    const dur = t.saved && +probe(t.saved[0]).format.duration;
    ok("trim video", dur > 0.5 && dur < 1.8, t.error || String(dur));
    const a = await tool("Video to MP3 / audio", files("clip.mp4"), {}, { timeout: 240000 });
    ok("video to mp3", a.saved && probe(a.saved[0]).streams[0].codec_name === "mp3", a.error || "");
    const g = await tool("Video to GIF", files("clip.mp4"), { End: "2" }, { timeout: 240000 });
    ok("video to gif", g.saved && fs.readFileSync(g.saved[0]).subarray(0, 3).toString() === "GIF", g.error || "");
    const f = await tool("Video screenshot", files("clip.mp4"), {}, { timeout: 240000 });
    ok("video frame", f.saved && fs.readFileSync(f.saved[0])[0] === 0xff, f.error || "");
    const au = await tool("Convert audio", files("tone.wav"), { Format: "m4a" }, { timeout: 240000 });
    ok("wav to m4a", au.saved && probe(au.saved[0]).streams[0].codec_name === "aac", au.error || "");
    const j = await tool("Join audio files", files("tone.wav", "tone2.mp3"), {}, { timeout: 240000 });
    const jd = j.saved && +probe(j.saved[0]).format.duration;
    ok("join audio", jd > 2.7 && jd < 3.4, j.error || String(jd));
    const sp = await tool("Change speed", files("clip.mp4"), {}, { timeout: 240000 });
    const sd = sp.saved && +probe(sp.saved[0]).format.duration;
    ok("speed 2x", sd > 1.2 && sd < 1.9, sp.error || String(sd));
    const sl = await tool("Photos to video (slideshow)", files("photo.jpg", "green.png"), { "Seconds per photo": 1 }, { timeout: 240000 });
    const sld = sl.saved && +probe(sl.saved[0]).format.duration;
    ok("slideshow", sld > 1.5 && sld < 2.6, sl.error || String(sld));
  });

  // mobile layout screenshots
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click(".brand");
  await page.screenshot({ path: path.join(S, "mobile-home.png") });

  console.log("\n" + results.join("\n"));
  console.log("ERRORS:\n" + (errors.join("\n") || "none"));
  console.log("Output in " + S);
  await browser.close();
  if (results.some((r) => r.startsWith("FAIL")) || errors.length) process.exit(1);
})().catch((e) => {
  console.error("CRASH", e);
  process.exit(1);
});
