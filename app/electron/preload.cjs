// Exposes a tiny, fixed API to the page. The page never gets Node.js or file-system access.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("anyfileDesktop", {
  saveFile: (name, data) => ipcRenderer.invoke("save-file", String(name), data),
  saveFiles: (files) => ipcRenderer.invoke("save-files", files.map((f) => ({ name: String(f.name), data: f.data }))),
  showItem: (p) => ipcRenderer.invoke("show-item", String(p)),
  onOpenFiles: (cb) => ipcRenderer.on("open-files", (_e, files) => cb(files)),
  ready: () => ipcRenderer.send("renderer-ready"),
});
