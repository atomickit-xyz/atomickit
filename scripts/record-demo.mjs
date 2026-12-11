#!/usr/bin/env node
// Records docs/media/demo.cast (asciicast v2, play with asciinema) and docs/media/demo.svg (static, renders on GitHub)
// from real CLI runs. Usage: pnpm record-demo [--rpc <newl1 rpc>]
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { rpc: { type: "string", default: "https://newl1-devnet-rpc.bnbchain.org/" } } });
const steps = [
  ["atomickit doctor --profile bsc-testnet", ["doctor", "--profile", "bsc-testnet"]],
  ["atomickit codec-probe --rpc " + values.rpc, ["codec-probe", "--rpc", values.rpc]],
  ["atomickit scan examples --fail-on high", ["scan", "examples", "--fail-on", "high"]],
];
const W = 112;
const events = [];
let t = 0.5;
const out = (s, dt = 0.02) => events.push([+(t += dt).toFixed(3), "o", s]);
const svgLines = [];
for (const [shown, args] of steps) {
  out("\x1b[32m$\x1b[0m ", 0.4);
  for (const ch of shown) out(ch, 0.035);
  out("\r\n", 0.3);
  svgLines.push({ prompt: true, text: `$ ${shown}` });
  const r = spawnSync(process.execPath, [join(root, "packages/cli/dist/index.js"), ...args], { cwd: root, encoding: "utf8", timeout: 120_000 });
  const text = (r.stdout + r.stderr).replace(/\s+$/, "");
  for (const line of text.split("\n")) {
    const clipped = line.length > W ? line.slice(0, W - 1) + "…" : line;
    out(clipped + "\r\n", 0.03);
    svgLines.push({ prompt: false, text: clipped });
  }
  out("\r\n", 1.2);
  svgLines.push({ prompt: false, text: "" });
}
const header = { version: 2, width: W, height: 36, timestamp: Math.floor(Date.now() / 1000), title: "atomickit demo" };
writeFileSync(join(root, "docs/media/demo.cast"), [JSON.stringify(header), ...events.map((e) => JSON.stringify(e))].join("\n") + "\n");

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const color = (l) =>
  l.prompt ? "#7ee787" : /^\[(FAIL|HIGH)/.test(l.text) ? "#ff7b72" : /^\[(ok|hash-confirmed|decoded)/.test(l.text) ? "#7ee787" : /^\[(warn|MEDIUM|signature-rejected)/.test(l.text) ? "#e3b341" : "#c9d1d9";
const lh = 17;
const h = 40 + svgLines.length * lh;
const body = svgLines.map((l, i) => `<text x="16" y="${44 + i * lh}" fill="${color(l)}">${esc(l.text)}</text>`).join("\n  ");
writeFileSync(
  join(root, "docs/media/demo.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W * 7.6 + 32}" height="${h}" viewBox="0 0 ${W * 7.6 + 32} ${h}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12.5">
  <rect width="100%" height="100%" rx="8" fill="#0d1117"/>
  <circle cx="18" cy="16" r="5" fill="#ff5f56"/><circle cx="34" cy="16" r="5" fill="#ffbd2e"/><circle cx="50" cy="16" r="5" fill="#27c93f"/>
  ${body}
</svg>
`,
);
console.log(`docs/media/demo.cast: ${events.length} events, ${t.toFixed(1)} s; docs/media/demo.svg: ${svgLines.length} lines`);
