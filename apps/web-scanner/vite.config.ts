import { defineConfig } from "vite";

// base "./" so the built page works from any path (GitHub Pages project site, a subfolder, or file://).
export default defineConfig({ base: "./", build: { outDir: "dist", target: "es2022" } });
