import type { CapacitorConfig } from "@capacitor/cli";

const serverUrl =
  process.env.CAPACITOR_SERVER_URL?.trim() || "http://10.0.2.2:3000";

const config: CapacitorConfig = {
  appId: "com.secondbrain.app",
  appName: "Second Brain",
  webDir: "capacitor-shell",
  server: {
    url: serverUrl,
    cleartext: serverUrl.startsWith("http://"),
    allowNavigation: [
      "localhost",
      "10.0.2.2",
      "*.vercel.app",
      "*.supabase.co",
    ],
  },
  android: {
    allowMixedContent: serverUrl.startsWith("http://"),
    backgroundColor: "#fafafa",
  },
  ios: {
    contentInset: "automatic",
    backgroundColor: "#fafafa",
  },
};

export default config;
