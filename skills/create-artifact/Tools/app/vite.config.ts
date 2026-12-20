import path from "node:path";
import { cpSync } from "node:fs";
import { createRequire } from "node:module";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { devAccess } from "./dev/access-plugin.ts";
import { DEV_PORT, DEV_URL } from "./dev/port.ts";
import { reviewOutbox } from "./dev/review-plugin.ts";

// Keep pdf.js image decoders version-aligned and same-origin in dev and production.
const pdfjsRoot = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
cpSync(path.join(pdfjsRoot, "wasm"), path.resolve(import.meta.dirname, "public/pdfjs-wasm"), { recursive: true });

// https://vite.dev/config/
export default defineConfig({
  // devAccess must come before cloudflare() so its middleware signs requests first.
  plugins: [
    react(),
    tailwindcss(),
    reviewOutbox(),
    devAccess({ teamDomain: DEV_URL, aud: "local-dev-aud", email: "dev@example.com" }),
    // The Worker fetches the dev issuer's JWKS from TEAM_DOMAIN, so it follows the dev port.
    cloudflare({ persistState: process.env.ARTIFACTS_STATE_DIR ? { path: process.env.ARTIFACTS_STATE_DIR } : true, config: { vars: { TEAM_DOMAIN: DEV_URL } } }),
  ],
  resolve: {
    // Shared document-starter components are compiled into this app. Resolve their React from
    // the app so the bundle has one React and the build needs only the app's own dependencies.
    dedupe: ["react", "react-dom"],
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  server: { host: "127.0.0.1", port: DEV_PORT, strictPort: true },
});
