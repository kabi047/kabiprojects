// Prepares build/electron-app: the built web app + the Electron shell + a package.json with
// no dependencies (everything is already bundled into dist/), so the installer stays small.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const out = path.join(root, "build", "electron-app");
if (!fs.existsSync(path.join(root, "dist", "index.html"))) throw new Error("Run `npm run build` first.");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(path.join(root, "dist"), path.join(out, "dist"), { recursive: true });
for (const f of ["main.cjs", "preload.cjs"]) fs.copyFileSync(path.join(root, "electron", f), path.join(out, f));
fs.writeFileSync(
  path.join(out, "package.json"),
  JSON.stringify(
    { name: pkg.name, productName: "AnyFile Studio", version: pkg.version, description: pkg.description, author: pkg.author ?? "AnyFile Studio", license: pkg.license, main: "main.cjs" },
    null,
    2,
  ),
);
console.log("Staged Electron app in", path.relative(root, out));
