#!/usr/bin/env node
// Smoke section C: pack every package, inspect the tarballs, install them into an
// empty project and run the CLI and an ESM import. Usage: pnpm pack-test
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = mkdtempSync(join(tmpdir(), "newl1-pack-"));
const app = mkdtempSync(join(tmpdir(), "newl1-app-"));
let failed = 0;
const ok = (name) => console.log(`  ok    ${name}`);
const fail = (name, why) => (failed++, console.log(`  FAIL  ${name}\n        ${why}`));
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

console.log("C. Packaging");
sh("pnpm", ["-r", "--filter", "./packages/*", "exec", "pnpm", "pack", "--pack-destination", out], root);
const tarballs = readdirSync(out).filter((f) => f.endsWith(".tgz"));
tarballs.length === 4 ? ok("4 tarballs packed") : fail("4 tarballs packed", tarballs.join(", "));

for (const t of tarballs) {
  const files = sh("tar", ["-tzf", join(out, t)]).trim().split("\n").map((f) => f.replace(/^package\//, ""));
  const bad = files.filter((f) => !(f.startsWith("dist/") || f === "package.json" || f === "README.md" || f === "LICENSE"));
  bad.length ? fail(`${t} contains only dist, README, package.json`, bad.slice(0, 5).join(", ")) : ok(`${t} contains only dist, README, package.json`);
  const secretFiles = files.filter((f) => /(^|\/)\.env|\.keystore\.json$|seed[^/]*\.json$|\.pem$|\.key$/i.test(f));
  secretFiles.length ? fail(`${t} has no key or env files`, secretFiles.join(", ")) : ok(`${t} has no key or env files`);
  if (!files.includes("README.md")) fail(`${t} has README`, "missing");
  const pkg = JSON.parse(sh("tar", ["-xzOf", join(out, t), "package/package.json"]));
  const deps = JSON.stringify(pkg.dependencies ?? {});
  deps.includes("workspace:") ? fail(`${t} has no workspace: deps`, deps) : ok(`${t} has no workspace: deps`);
}

writeFileSync(join(app, "package.json"), JSON.stringify({ name: "pack-test-app", private: true, type: "module" }));
try {
  sh("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error", ...tarballs.map((t) => join(out, t))], app);
  ok("npm install of the 4 tarballs into an empty project");
  const v = sh(join(app, "node_modules/.bin/atomickit"), ["--version"], app).trim();
  const want = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8")).version;
  v === want ? ok(`npx atomickit --version = ${v}`) : fail("atomickit --version", `got ${v}`);
  writeFileSync(
    join(app, "t.mjs"),
    `import { createNewL1Client, buildBatch, networks } from "@atomickit/newl1-sdk";
     import { scanSource } from "@atomickit/newl1-scanner";
     import { getProfile } from "@atomickit/newl1-profiles";
     if (typeof createNewL1Client !== "function" || typeof buildBatch !== "function") throw new Error("sdk exports");
     if (!scanSource("a.sol", "function f(bytes32 h){ecrecover(h,27,0,0);}").length) throw new Error("scanner");
     if (getProfile("bsc-testnet").chainId !== 97 || !networks.newl1Devnet3) throw new Error("profiles");
     console.log("esm-ok");`,
  );
  sh(process.execPath, ["t.mjs"], app).includes("esm-ok") ? ok("ESM import of sdk, scanner, profiles") : fail("ESM import", "no output");
} catch (e) {
  fail("install and run", String(e.stderr || e.message).slice(0, 400));
}

rmSync(out, { recursive: true, force: true });
rmSync(app, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : "\nall packaging checks passed");
process.exit(failed ? 1 : 0);
