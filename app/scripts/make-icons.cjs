// Renders public/icon.svg into every PNG the stores need (Windows/MSIX tiles, Android launcher icons,
// Play Store 512px icon). Run after changing the icon: node scripts/make-icons.cjs  (needs Playwright).
const fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, "..");
const svg = fs.readFileSync(path.join(root, "public/icon.svg"), "utf8");
const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");

// [file, width, height, mode]; mode: "full" = rounded tile, "square" = edge to edge (store/launcher legacy),
// "fg" = adaptive-icon foreground (glyph only, inside the 66% safe zone), "pad" = tile centred on transparent canvas
const out = [
  ["build/icon.png", 1024, 1024, "full"],
  ["public/icon-192.png", 192, 192, "full"],
  ["public/icon-512.png", 512, 512, "full"],
  ["store/play-icon-512.png", 512, 512, "square"],
  ["build/appx/StoreLogo.png", 50, 50, "full"],
  ["build/appx/Square44x44Logo.png", 44, 44, "full"],
  ["build/appx/Square150x150Logo.png", 150, 150, "pad"],
  ["build/appx/Wide310x150Logo.png", 310, 150, "pad"],
  ["build/appx/LargeTile.png", 310, 310, "pad"],
  ["build/appx/SmallTile.png", 71, 71, "full"],
];
const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const res = path.join(root, "android/app/src/main/res");
if (fs.existsSync(res))
  for (const [d, k] of Object.entries(dens)) {
    out.push([`android/app/src/main/res/mipmap-${d}/ic_launcher.png`, 48 * k, 48 * k, "full"]);
    out.push([`android/app/src/main/res/mipmap-${d}/ic_launcher_round.png`, 48 * k, 48 * k, "round"]);
    out.push([`android/app/src/main/res/mipmap-${d}/ic_launcher_foreground.png`, 108 * k, 108 * k, "fg"]);
  }

function page(w, h, mode) {
  const s = Math.min(w, h);
  let body;
  if (mode === "square") body = `<svg width="${w}" height="${h}" viewBox="0 0 512 512">${inner.replace(/rx="96"/, 'rx="0"')}</svg>`;
  else if (mode === "round") body = `<svg width="${w}" height="${h}" viewBox="0 0 512 512"><clipPath id="c"><circle cx="256" cy="256" r="256"/></clipPath><g clip-path="url(#c)">${inner.replace(/rx="96"/, 'rx="0"')}</g></svg>`;
  else if (mode === "fg") body = `<svg width="${w}" height="${h}" viewBox="-128 -128 768 768">${inner.replace(/<rect[^>]*\/>/, "")}</svg>`;
  else if (mode === "pad") body = `<div style="width:${w}px;height:${h}px;display:grid;place-items:center"><svg width="${s * 0.62}" height="${s * 0.62}" viewBox="0 0 512 512">${inner}</svg></div>`;
  else body = `<svg width="${w}" height="${h}" viewBox="0 0 512 512">${inner}</svg>`;
  return `<html><body style="margin:0;background:transparent">${body}</body></html>`;
}

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  for (const [file, w, h, mode] of out) {
    await p.setViewportSize({ width: Math.round(w), height: Math.round(h) });
    await p.setContent(page(Math.round(w), Math.round(h), mode));
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    await p.screenshot({ path: path.join(root, file), omitBackground: true, clip: { x: 0, y: 0, width: Math.round(w), height: Math.round(h) } });
  }
  await b.close();
  console.log(`Wrote ${out.length} icons`);
})();
