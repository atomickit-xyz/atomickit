#!/usr/bin/env node
// Compatibility suite: run against a network after every devnet launch or reset and keep the
// dated report in docs/compat/. Usage: pnpm compat --rpc <url> [--profile id] [--gateway url]
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "packages/cli/dist/index.js");
const { values } = parseArgs({ options: { rpc: { type: "string" }, profile: { type: "string", default: "newl1-devnet-3" }, gateway: { type: "string" }, out: { type: "string" } } });
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 20 || (major === 20 && minor < 19)) {
  console.error(`Node ${process.versions.node} is too old (the SDK needs 20.19 or later): run it as pnpm compat`);
  process.exit(2);
}
if (!values.rpc) {
  console.error("usage: pnpm compat --rpc <url> [--profile id] [--gateway url]");
  process.exit(2);
}
const run = (...a) => {
  const r = spawnSync(process.execPath, [cli, ...a], { encoding: "utf8", timeout: 120_000 });
  const text = r.stdout ?? "";
  const i = text.search(/[[{]/);
  try {
    return { code: r.status, json: JSON.parse(text.slice(i)) };
  } catch {
    return { code: r.status, text: (text + (r.stderr ?? "")).trim() };
  }
};
const net = ["--profile", values.profile, "--rpc", values.rpc, ...(values.gateway ? ["--gateway", values.gateway] : [])];
const doctor = run("doctor", ...net, "--json");
const codec = run("codec-probe", "--rpc", values.rpc, "--json");
const probeAddr = "0x000000000000000000000000000000000000dEaD";
const keys = run("keys", "--profile", values.profile, "--rpc", values.rpc, "--account", probeAddr, "--key-id", "0x0000000000000000000000000000000000000001", "--json");
const sim = run("sim", "--profile", values.profile, "--rpc", values.rpc, "--from", probeAddr, "--call", probeAddr);

const caps = doctor.json?.capabilities ?? {};
const verdict = (v) => codec.json?.find?.((x) => x.variant === v)?.verdict ?? "n/a";
const summary = {
  checkedAt: new Date().toISOString(),
  profile: values.profile,
  rpc: values.rpc,
  chainId: caps.chainId ?? null,
  genesisHash: caps.genesisHash ?? null,
  clientVersion: caps.clientVersion ?? null,
  newl1Methods: caps.newl1Methods ?? {},
  gatewayReachable: caps.gatewayReachable ?? null,
  codec: Object.fromEntries(["root-secp256k1", "access-key-secp256k1", "self-sponsored", "inline-key-grant", "pq-access-key"].map((v) => [v, verdict(v)])),
  getKeyWorks: keys.code === 0,
  simWorks: sim.code === 0,
};
const compatible = summary.chainId !== null && summary.codec["root-secp256k1"] === "decoded" && summary.codec["access-key-secp256k1"] === "decoded" && summary.codec["self-sponsored"] === "hash-confirmed";
summary.compatible = compatible;

const outDir = join(root, "docs/compat");
mkdirSync(outDir, { recursive: true });
const file = values.out ?? join(outDir, `${values.profile}-${summary.checkedAt.slice(0, 10)}.json`);
writeFileSync(file, JSON.stringify({ summary, doctor: doctor.json ?? doctor.text, codecProbe: codec.json ?? codec.text }, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
console.log(`\n${compatible ? "COMPATIBLE" : "NOT COMPATIBLE"}: report written to ${file}`);
process.exit(compatible ? 0 : 1);
