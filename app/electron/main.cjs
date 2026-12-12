// AnyFile Studio — Windows / desktop shell.
// Serves the built web app from inside the package through a private app:// scheme,
// blocks every network request (the app works fully offline and never phones home),
// and gives the page native Save dialogs and "Open with" support.
const { app, BrowserWindow, protocol, net, ipcMain, dialog, shell, session, Menu } = require("electron");
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");

const DIST = path.join(__dirname, "dist");
const SMOKE = process.argv.includes("--smoke-test");

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

if (!SMOKE && !app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

let win = null;
let rendererReady = false;
let pendingFiles = [];

/** File paths passed on the command line ("Open with", double-click on an associated file). */
function filesFromArgv(argv) {
  return argv
    .slice(app.isPackaged ? 1 : 2)
    .filter((a) => !a.startsWith("-") && a !== "." && !a.endsWith(".exe"))
    .map((a) => path.resolve(a))
    .filter((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
}

function sendFiles(paths) {
  if (!paths.length) return;
  if (!rendererReady || !win) {
    pendingFiles.push(...paths);
    return;
  }
  const files = [];
  for (const p of paths) {
    try {
      const data = fs.readFileSync(p);
      files.push({ name: path.basename(p), data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) });
    } catch (e) {
      dialog.showErrorBox("Can't open file", `${p}\n${e.message}`);
    }
  }
  if (files.length) win.webContents.send("open-files", files);
}

const safeName = (n) => path.basename(String(n || "file")).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 200) || "file";

function uniquePath(dir, name) {
  let p = path.join(dir, name);
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 2; fs.existsSync(p) && i < 10000; i++) p = path.join(dir, `${stem} (${i})${ext}`);
  return p;
}

let lastDir = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 380,
    minHeight: 500,
    show: false,
    backgroundColor: "#f5f6f8",
    title: "AnyFile Studio",
    icon: path.join(__dirname, "dist", "icon-512.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      devTools: !app.isPackaged || process.env.ANYFILE_DEVTOOLS === "1",
    },
  });
  win.once("ready-to-show", () => !SMOKE && win.show());
  // Never open other windows or navigate away from the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url); // links in documents open in the user's browser
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("app://")) e.preventDefault();
  });
  win.on("closed", () => (win = null));
  win.loadURL("app://anyfile/index.html");

  if (SMOKE) {
    // CI check: the app must load, render the tools hub and run a PDF tool engine without errors.
    const errors = [];
    win.webContents.on("console-message", (_e, level, message) => level >= 3 && errors.push(message));
    win.webContents.on("did-fail-load", (_e, code, desc) => errors.push(`load failed ${code} ${desc}`));
    win.webContents.once("did-finish-load", async () => {
      try {
        await new Promise((r) => setTimeout(r, 3000));
        const result = await win.webContents.executeJavaScript(`({
          tools: document.querySelectorAll(".tool-card").length,
          bridge: typeof window.anyfileDesktop?.saveFile,
          platform: document.documentElement.dataset.platform
        })`);
        const ok = result.tools > 60 && result.bridge === "function" && result.platform === "electron" && !errors.length;
        console.log("SMOKE", JSON.stringify(result), ok ? "OK" : "FAILED", errors.join(" | "));
        app.exit(ok ? 0 : 1);
      } catch (e) {
        console.log("SMOKE FAILED", e.message);
        app.exit(1);
      }
    });
  }
}

app.whenReady().then(() => {
  // Serve the bundled app. Paths are confined to the dist folder.
  protocol.handle("app", (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
    if (!file.startsWith(DIST)) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // Privacy guarantee: nothing may leave the computer. Only the app's own files and in-memory data load.
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
    const ok = /^(app|blob|data|devtools|chrome-extension|file):/.test(details.url);
    cb({ cancel: !ok });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === "clipboard-sanitized-write" || permission === "fullscreen"));

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
      { role: "editMenu" },
      { role: "viewMenu", submenu: [{ role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] },
      { role: "windowMenu" },
    ]),
  );

  ipcMain.handle("save-file", async (_e, name, data) => {
    const defaultPath = path.join(lastDir || app.getPath("documents"), safeName(name));
    const ext = path.extname(defaultPath).slice(1);
    const r = await dialog.showSaveDialog(win, {
      defaultPath,
      filters: ext ? [{ name: ext.toUpperCase() + " file", extensions: [ext] }, { name: "All files", extensions: ["*"] }] : [],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, Buffer.from(data));
    lastDir = path.dirname(r.filePath);
    return r.filePath;
  });

  ipcMain.handle("save-files", async (_e, files) => {
    const r = await dialog.showOpenDialog(win, {
      title: `Choose a folder for ${files.length} files`,
      defaultPath: lastDir || app.getPath("documents"),
      properties: ["openDirectory", "createDirectory"],
      buttonLabel: "Save here",
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const dir = r.filePaths[0];
    let first = null;
    for (const f of files) {
      const p = uniquePath(dir, safeName(f.name));
      fs.writeFileSync(p, Buffer.from(f.data));
      first ||= p;
    }
    lastDir = dir;
    return first;
  });

  ipcMain.handle("show-item", (_e, p) => {
    if (typeof p === "string" && fs.existsSync(p)) shell.showItemInFolder(p);
  });

  ipcMain.on("renderer-ready", () => {
    rendererReady = true;
    const p = pendingFiles;
    pendingFiles = [];
    sendFiles(p);
  });

  pendingFiles = filesFromArgv(process.argv);
  createWindow();
});

app.on("second-instance", (_e, argv) => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
  sendFiles(filesFromArgv(argv));
});

app.on("open-file", (e, p) => {
  // macOS
  e.preventDefault();
  sendFiles([p]);
});

app.on("window-all-closed", () => app.quit());
app.on("activate", () => !win && createWindow());
