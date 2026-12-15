import { resolve } from "node:path";
import { defineConfig } from "vite";

// Three pages: the landing page at /, the status ledger and field notes at /status/, and the scanner at /scan/.
// base "./" so the built site works from any path (GitHub Pages project site, a subfolder, or file://).
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    target: "es2022",
    rollupOptions: { input: { main: resolve(import.meta.dirname, "index.html"), scan: resolve(import.meta.dirname, "scan/index.html"), status: resolve(import.meta.dirname, "status/index.html") } },
  },
});
