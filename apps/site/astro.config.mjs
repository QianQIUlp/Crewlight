import { fileURLToPath } from "node:url";

import { defineConfig } from "astro/config";

const site = process.env.SITE_URL ?? "https://crewlight.qianqiulp.com";
const packages = fileURLToPath(new URL("../../packages", import.meta.url));

export default defineConfig({
  output: "static",
  site,
  trailingSlash: "always",
  // The CSP in public/_headers only allows files from this origin, so nothing
  // may be inlined into the page.
  build: { inlineStylesheets: "never" },
  vite: {
    build: { assetsInlineLimit: 0 },
    resolve: {
      // The page runs Crewlight's own source, which needs no prior build.
      alias: [
        {
          find: /^@crewlight\/core$/,
          replacement: `${packages}/core/src/index.ts`,
        },
        {
          find: /^@crewlight\/adapter-(claude-code|codex)$/,
          replacement: `${packages}/adapters/$1/src/index.ts`,
        },
        {
          find: /^@(core|daemon|companion)\//,
          replacement: `${packages}/$1/src/`,
        },
        // Where the desktop app's stylesheets expect their fonts.
        {
          find: /^\.\/fonts\//,
          replacement: `${packages}/companion/assets/fonts/`,
        },
      ],
    },
  },
});
