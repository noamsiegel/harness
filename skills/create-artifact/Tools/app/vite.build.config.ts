import path from "node:path";
import { cpSync } from "node:fs";
import { createRequire } from "node:module";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type PluginOption, type UserConfig } from "vite";
import { DEV_PORT, DEV_URL } from "./dev/port.ts";

// The shipped build (`bun run build`) uses this file. Publishers build an isolated copy of this
// directory, so it must read nothing outside it; vite.config.ts adds the dev-only plugins.
export function artifactsConfig(devPlugins: PluginOption[] = []): UserConfig {
  // Keep pdf.js image decoders version-aligned and same-origin in dev and production.
  const pdfjsRoot = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  cpSync(path.join(pdfjsRoot, "wasm"), path.resolve(import.meta.dirname, "public/pdfjs-wasm"), { recursive: true });
  return {
    // Dev plugins come before cloudflare() so the Access stub signs requests first.
    plugins: [
      react(),
      tailwindcss(),
      ...devPlugins,
      // The Worker fetches the dev issuer's JWKS from TEAM_DOMAIN, so it follows the dev port.
      cloudflare({ persistState: process.env.ARTIFACTS_STATE_DIR ? { path: process.env.ARTIFACTS_STATE_DIR } : true, config: { vars: { TEAM_DOMAIN: DEV_URL } } }),
    ],
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "./src"),
      },
    },
    server: { host: "127.0.0.1", port: DEV_PORT, strictPort: true },
  };
}

// https://vite.dev/config/
export default defineConfig(artifactsConfig());
