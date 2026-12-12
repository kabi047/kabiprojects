const path = require("path"), fs = require("fs");
const { chromium } = require("playwright");
// Usage: npm run build && npm run preview  (in another terminal), then: npm run test:e2e
// Needs Playwright with Chromium available (npm i -g playwright && npx playwright install chromium).
const os = require("os");
const APP = path.resolve(__dirname, "..");
const S = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), "anyfile-e2e-"));
const BASE = process.env.BASE_URL || "http://localhost:4173/";
fs.mkdirSync(path.join(S, "samples"), { recursive: true });
require("child_process").execFileSync(process.execPath, [path.join(__dirname, "make-samples.mjs"), path.join(S, "samples")], { stdio: "inherit" });
const req = (m) => require(path.join(APP, "node_modules", m));
const { PDFDocument } = req("pdf-lib");
const XLSX = req("xlsx");
const mammoth = req("mammoth");
const shots = path.join(S, "shots"); fs.mkdirSync(shots, { recursive: true });
const results = [];
const ok = (name, cond, extra = "") => { results.push(`${cond ? "PASS" : "FAIL"} ${name} ${extra}`); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1360, height: 860 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
  page.on("dialog", (d) => d.accept(d.type() === "prompt" ? "Hi there" : undefined));
  await page.goto(BASE);
  await page.waitForSelector(".dropzone");
  await page.screenshot({ path: path.join(shots, "home.png") });

  const open = async (file) => {
    await page.click(".brand");
    await page.setInputFiles(".home input[type=file]", path.join(S, "samples", file));
  };
  const download = async (fn) => { const [d] = await Promise.all([page.waitForEvent("download"), fn()]); const p = path.join(S, "dl-" + d.suggestedFilename()); await d.saveAs(p); return p; };
  const pane = () => page.locator("section.pane:not([hidden])");

  // ---- PDF ----
  await open("sample.pdf");
  await pane().locator(".thumb").nth(2).waitFor();
  ok("pdf thumbnails", (await pane().locator(".thumb").count()) === 3);
  await page.waitForTimeout(500);
  await pane().getByRole("button", { name: "Text", exact: true }).click();
  const ov = pane().locator(".overlay");
  const box = await ov.boundingBox();
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.3);
  await page.keyboard.type("Added text");
  await pane().getByRole("button", { name: "Whiteout" }).click();
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.05);
  await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.12, { steps: 5 }); await page.mouse.up();
  await pane().getByRole("button", { name: "Draw" }).click();
  await page.mouse.move(box.x + 100, box.y + 400); await page.mouse.down(); await page.mouse.move(box.x + 250, box.y + 450, { steps: 6 }); await page.mouse.up();
  // Tamil text (needs image fallback)
  await pane().getByRole("button", { name: "Text", exact: true }).click();
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.6);
  await page.keyboard.type("வணக்கம்");
  await page.mouse.click(box.x + 5, box.y + box.height - 5); // blur
  await pane().getByRole("button", { name: "Select", exact: true }).click();
  await pane().locator(".thumb").nth(1).click();
  await pane().getByTitle("Rotate right").click();
  await page.screenshot({ path: path.join(shots, "pdf.png") });
  let p = await download(() => pane().getByRole("button", { name: "Save PDF" }).click());
  let d = await PDFDocument.load(fs.readFileSync(p));
  ok("pdf save", d.getPageCount() === 3, `rot=${d.getPages().map(x=>x.getRotation().angle)}`);
  ok("pdf rotation applied", d.getPages()[1].getRotation().angle === 90 && d.getPages()[2].getRotation().angle === 90);
  // add image annotations show in output? check content stream size grew on page 1
  // delete page 3, extract
  await pane().locator(".thumb").nth(2).click();
  await pane().getByRole("button", { name: "Delete" }).click();
  ok("pdf delete page", (await pane().locator(".thumb").count()) === 2);
  // compress
  await pane().getByRole("button", { name: "Compress" }).click();
  await page.getByRole("button", { name: "Compress", exact: true }).last().click();
  await page.getByText("Result:").waitFor({ timeout: 20000 });
  p = await download(() => page.getByRole("button", { name: "Download" }).click());
  d = await PDFDocument.load(fs.readFileSync(p));
  ok("pdf compress", d.getPageCount() === 2);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  // render saved PDF to check annotations visually
  await pane().locator("summary", { hasText: "More" }).click();
  p = await download(() => page.getByRole("button", { name: "Extract text (.txt)" }).click());
  ok("pdf extract text", fs.readFileSync(p, "utf8").includes("Hello page 1"));

  // ---- Images -> PDF / Image editor ----
  await page.screenshot({ path: path.join(S, "samples", "photo.png") });
  await open("photo.png");
  await pane().locator(".img-canvas").waitFor();
  await pane().getByTitle("Rotate right").click();
  await pane().getByRole("button", { name: "50%" }).click();
  await pane().getByRole("button", { name: "Apply" }).first().click();
  await pane().getByRole("button", { name: "Crop", exact: true }).click();
  const cb = await pane().locator(".img-canvas").boundingBox();
  await page.mouse.move(cb.x + 10, cb.y + 10); await page.mouse.down(); await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2, { steps: 5 }); await page.mouse.up();
  await pane().getByRole("button", { name: "Apply crop" }).click();
  await pane().getByRole("button", { name: "Text", exact: true }).click();
  const cb2 = await pane().locator(".img-canvas").boundingBox();
  await page.mouse.click(cb2.x + 20, cb2.y + 20);
  await page.locator(".dialog-input").fill("Hi there");
  await page.keyboard.press("Enter");
  await page.screenshot({ path: path.join(shots, "image.png") });
  const dims = await pane().locator(".image-stage p").innerText();
  p = await download(() => pane().getByRole("button", { name: "Download image" }).click());
  const sig = fs.readFileSync(p).subarray(0, 3);
  ok("image export png", sig[0] === 0x89 && sig[1] === 0x50, dims + " " + path.basename(p));
  p = await download(() => pane().getByRole("button", { name: "Save as PDF" }).click());
  ok("image to pdf", (await PDFDocument.load(fs.readFileSync(p))).getPageCount() === 1);

  // ---- DOCX ----
  await open("sample.docx");
  await pane().locator(".doc-page h1").waitFor();
  ok("docx open", (await pane().locator(".doc-page h1").innerText()).includes("Quarterly"));
  await pane().locator(".doc-page").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("A new line typed in the app.");
  await page.keyboard.press("Enter");
  await pane().getByRole("button", { name: "• List" }).click();
  await page.keyboard.type("bullet item");
  await page.screenshot({ path: path.join(shots, "docx.png") });
  p = await download(() => pane().getByRole("button", { name: "Word", exact: true }).click());
  const html = (await mammoth.convertToHtml({ path: p })).value;
  ok("docx roundtrip", html.includes("Quarterly report") && html.includes("A new line typed") && html.includes("<strong>Bold part") && html.includes("<li>bullet item"), html.slice(0, 200));
  await pane().locator("summary", { hasText: "More" }).click();
  p = await download(() => page.getByRole("button", { name: "Markdown (.md)" }).click());
  ok("docx to md", fs.readFileSync(p, "utf8").startsWith("# Quarterly report"));

  // ---- XLSX ----
  await open("sample.xlsx");
  await pane().locator(".grid td").first().waitFor();
  const cell = pane().locator(".grid tbody tr").nth(1).locator("td").nth(1);
  ok("xlsx open", (await cell.innerText()) === "3");
  await cell.dblclick();
  await page.keyboard.press("Control+a"); await page.keyboard.type("42"); await page.keyboard.press("Enter");
  await page.keyboard.type("=B2*C2"); await page.keyboard.press("Enter");
  await page.screenshot({ path: path.join(shots, "sheet.png") });
  p = await download(() => pane().getByRole("button", { name: "Excel" }).click());
  const wb = XLSX.read(fs.readFileSync(p));
  ok("xlsx save", wb.SheetNames.join() === "Fruit,Other" && wb.Sheets.Fruit.B2.v === 42 && wb.Sheets.Fruit.B3.f === "B2*C2", JSON.stringify(wb.Sheets.Fruit.B3));
  p = await download(() => pane().getByRole("button", { name: "CSV" }).click());
  ok("xlsx to csv", fs.readFileSync(p, "utf8").startsWith("Item,Qty,Price\r\nApple,42,1.5\r\nPear,=B2*C2,2"), JSON.stringify(fs.readFileSync(p, "utf8").slice(0, 40)));

  // ---- Markdown / JSON / binary ----
  await open("notes.md");
  await pane().locator(".md-preview h1").waitFor();
  ok("md preview", true);
  await page.screenshot({ path: path.join(shots, "md.png") });
  await open("data.json");
  await pane().getByRole("button", { name: "Format" }).click();
  await page.waitForTimeout(200);
  ok("json format", (await pane().locator(".cm-content").innerText()).includes('"a": 1') && (await pane().locator(".cm-line").count()) > 3);
  await open("blob.bin");
  ok("hex view", (await pane().locator(".hex").innerText()).includes("00 01 02 03 ff 41 42 43"));
  await pane().locator(".openwith select").selectOption("text");
  await pane().locator(".cm-content").waitFor({ timeout: 5000 }); ok("open with text", true);

  // ---- New blank + batch ----
  await page.click(".brand");
  await page.locator(".create-row").getByRole("button", { name: /Spreadsheet/ }).click();
  await pane().locator(".grid").waitFor({ timeout: 5000 }); ok("new sheet", true);

  // ---- Offline ----
  await page.evaluate(() => navigator.serviceWorker.ready);
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector(".dropzone", { timeout: 10000 });
  await page.setInputFiles(".home input[type=file]", path.join(S, "samples", "sample.pdf"));
  await pane().locator(".thumb").nth(2).waitFor({ timeout: 10000 });
  ok("works offline (reload + open PDF)", true);
  await ctx.setOffline(false);

  // mobile layout
  await page.setViewportSize({ width: 390, height: 800 });
  await page.screenshot({ path: path.join(shots, "mobile-pdf.png") });

  console.log(results.join("\n"));
  console.log("ERRORS:\n" + (errors.join("\n") || "none"));
  console.log("Screenshots and downloads in " + S);
  await browser.close();
  if (results.some((r) => r.startsWith("FAIL")) || errors.length) process.exit(1);
})().catch((e) => { console.log(results.join("\n")); console.error("CRASH", e); process.exit(1); });
