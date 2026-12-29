import { fileURLToPath } from "node:url";

import { defineConfig } from "astro/config";

const site = process.env.SITE_URL ?? "https://crewlight.qiu.works";
const core = fileURLToPath(new URL("../../packages/core/src", import.meta.url));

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
        { find: /^@crewlight\/core$/, replacement: `${core}/index.ts` },
        { find: /^@core\//, replacement: `${core}/` },
      ],
    },
  },
});
