import { defineConfig } from "vite";
import { devAccess } from "./dev/access-plugin.ts";
import { DEV_URL } from "./dev/port.ts";
import { reviewOutbox } from "./dev/review-plugin.ts";
import { artifactsConfig } from "./vite.build.config.ts";

// Development server (`bun run dev`): the shipped build config plus dev-only plugins. The review
// outbox lives outside this directory, so these plugins never join vite.build.config.ts.
export default defineConfig(artifactsConfig([
  reviewOutbox(),
  devAccess({ teamDomain: DEV_URL, aud: "local-dev-aud", email: "dev@example.com" }),
]));
