import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

// Token values live in token.config.json and fill {{NAME}} markers in every page. A build refuses while a
// value is empty or malformed, so the site can't go out with placeholders. TOKEN_DRAFT=1 (and the dev
// server) show [NAME] instead, for review only.
function tokenValues(): Plugin {
  const raw = JSON.parse(readFileSync(resolve(import.meta.dirname, "token.config.json"), "utf8")) as Record<string, string>;
  const v: Record<string, string> = Object.fromEntries(Object.entries(raw).filter(([k]) => !k.startsWith("_")));
  const addr = /^0x[0-9a-fA-F]{40}$/;
  const problems: string[] = [];
  // TICKER and CA are needed to publish; the rest show "Published after launch" until filled.
  for (const k of ["TICKER", "CA"]) if (!v[k]) problems.push(`${k} is empty`);
  if (v.CA && !(addr.test(v.CA) && v.CA.endsWith("7777"))) problems.push("CA must be a 0x address ending in 7777");
  for (const k of ["SPLIT_VAULT", "BUILD_MULTISIG", "SECURITY_FUND"]) if (v[k] && !addr.test(v[k])) problems.push(`${k} must be a 0x address`);
  if (v.SALT_LOCK_TX && !/^0x[0-9a-fA-F]{64}$/.test(v.SALT_LOCK_TX)) problems.push("SALT_LOCK_TX must be a transaction hash");
  if (v.TICKER && !/^[A-Z0-9]{2,10}$/.test(v.TICKER)) problems.push("TICKER must be 2-10 capital letters or digits, without $");
  if (v.FLAP_URL && !v.FLAP_URL.startsWith("https://flap.sh/")) problems.push("FLAP_URL must start with https://flap.sh/");
  const fmt = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  if (v.LAUNCH_DATE) {
    const d = new Date(`${v.LAUNCH_DATE}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) problems.push("LAUNCH_DATE must be YYYY-MM-DD");
    else {
      v.TAX_END = fmt(new Date(d.getTime() + 730 * 86_400_000));
      v.LAUNCH_DATE = fmt(d);
    }
  }
  let draft = process.env.TOKEN_DRAFT === "1";
  return {
    name: "token-values",
    configResolved(c) {
      draft ||= c.command === "serve";
      if (problems.length && !draft) throw new Error(`token.config.json: ${problems.join("; ")}. Set TOKEN_DRAFT=1 to preview with placeholders.`);
    },
    transformIndexHtml: (html) =>
      html
        .replace(/<!--if:([A-Z_]+)-->([\s\S]*?)<!--else-->([\s\S]*?)<!--end-->/g, (_, k: string, yes: string, no: string) => (v[k] || draft ? yes : no))
        .replace(/\{\{([A-Z_]+)\}\}/g, (_, k: string) => v[k] || `[${k}]`),
  };
}

// Four pages: the landing page at /, the status ledger and field notes at /status/, the token at /token/,
// and the scanner at /scan/.
// base "./" so the built site works from any path (GitHub Pages project site, a subfolder, or file://).
export default defineConfig({
  base: "./",
  plugins: [tokenValues()],
  build: {
    outDir: "dist",
    target: "es2022",
    rollupOptions: { input: { main: resolve(import.meta.dirname, "index.html"), scan: resolve(import.meta.dirname, "scan/index.html"), status: resolve(import.meta.dirname, "status/index.html"), token: resolve(import.meta.dirname, "token/index.html") } },
  },
});
