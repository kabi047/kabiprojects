import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { platform } from "./platform";
import "./styles.css";

// The service worker only matters for the website / installed PWA. The Windows and
// Android apps already ship every file inside the app package.
if (platform === "web" && "serviceWorker" in navigator && location.protocol !== "file:") {
  import("virtual:pwa-register").then(({ registerSW }) => registerSW({ immediate: true })).catch(() => {});
}
document.documentElement.dataset.platform = platform;

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
