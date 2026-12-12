import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.anyfilestudio.app",
  appName: "AnyFile Studio",
  webDir: "dist",
  android: {
    // Everything ships inside the APK; the app never needs the internet.
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    // keep the app clear of the status bar / gesture bar on Android 15+ (edge-to-edge)
    adjustMarginsForEdgeToEdge: "force",
  },
  server: { androidScheme: "https" },
};

export default config;
