import * as esbuild from "esbuild";

const entryPoints = [
  "extension/background.ts",
  "extension/content.ts",
  "extension/popup.ts",
  "extension/app-bridge.ts",
];

await esbuild.build({
  entryPoints,
  bundle: true,
  outdir: "extension/dist",
  format: "iife",
  platform: "browser",
  target: ["chrome120"],
  sourcemap: false,
  logLevel: "info",
});
