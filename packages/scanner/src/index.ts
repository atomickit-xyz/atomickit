import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { rpcCall, getAccessKey } from "@onchain-nomad/newl1-sdk";
import { RULES } from "./rules.js";
import { scanSource } from "./source.js";
import { scanBytecode } from "./bytecode.js";
import { buildReport, type Finding, type ScanReport } from "./report.js";
import { matchesAny } from "./suppress.js";

export * from "./rules.js";
export * from "./report.js";
export { scanSource } from "./source.js";
export { scanBytecode, disassemble } from "./bytecode.js";
export { parseSuppressions, isSuppressed, globToRegExp, matchesAny } from "./suppress.js";

const SOURCE_EXT = new Set([".sol", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", "cache", "artifacts", "typechain-types", "lib", ".next", "coverage"]);

async function* walk(dir: string): AsyncGenerator<string> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) yield* walk(join(dir, e.name));
    } else if (e.isFile()) yield join(dir, e.name);
  }
}

/** Scan a file or directory of Solidity / off-chain source. */
export async function scanPath(target: string, opts: { ignore?: string[] } = {}): Promise<Finding[]> {
  const s = await stat(target);
  const files: string[] = [];
  if (s.isDirectory()) for await (const f of walk(target)) files.push(f);
  else files.push(target);
  const findings: Finding[] = [];
  for (const f of files) {
    const ext = f.slice(f.lastIndexOf(".")).toLowerCase();
    if (!SOURCE_EXT.has(ext)) continue;
    if (opts.ignore?.length && matchesAny(f, opts.ignore)) continue;
    const text = await readFile(f, "utf8");
    if (text.length > 2_000_000) continue;
    findings.push(...scanSource(f, text));
  }
  return findings;
}

/** Fetch deployed code with eth_getCode and scan it. */
export async function scanAddress(rpcUrl: string, address: string): Promise<Finding[]> {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new Error(`invalid address ${address}`);
  const code = await rpcCall<string>(rpcUrl, "eth_getCode", [address, "latest"]);
  return scanBytecode(address, code);
}

/**
 * Check access keys on a New L1 account with newl1_getKey. Keys cannot be enumerated,
 * so pass the key IDs to check (e.g. from your wallet's records or KeyAuthorized events).
 */
export async function scanAccountKeys(rpcUrl: string, account: string, keyIds: string[]): Promise<Finding[]> {
  const out: Finding[] = [];
  for (const keyId of keyIds) {
    const k = await getAccessKey(rpcUrl, account as `0x${string}`, keyId as `0x${string}`);
    if (!k.registered || k.isRevoked) continue;
    if (k.sigType === "secp256k1" || k.sigType === "p256" || k.sigType === "webauthn")
      out.push({
        ...RULES.CLASSICAL_KEY,
        severity: k.isAdmin ? "high" : "medium",
        location: { path: account, line: 0 },
        evidence: `${k.isAdmin ? "admin" : "access"} key ${keyId} is ${k.sigType}${k.expiry && k.expiry !== 0xffffffffffffffffn ? `, expires ${new Date(Number(k.expiry) * 1000).toISOString()}` : ", no expiry"}`,
      });
  }
  return out;
}

export async function scan(targets: { paths?: string[]; bytecode?: { label: string; hex: string }[]; addresses?: string[]; rpcUrl?: string; ignore?: string[]; keyIds?: string[] }): Promise<ScanReport> {
  const findings: Finding[] = [];
  const names: string[] = [];
  for (const p of targets.paths ?? []) {
    findings.push(...(await scanPath(p, targets.ignore ? { ignore: targets.ignore } : {})));
    names.push(p);
  }
  for (const b of targets.bytecode ?? []) {
    findings.push(...scanBytecode(b.label, b.hex));
    names.push(b.label);
  }
  if (targets.addresses?.length) {
    if (!targets.rpcUrl) throw new Error("--rpc is required to scan addresses");
    for (const a of targets.addresses) {
      findings.push(...(await scanAddress(targets.rpcUrl, a)));
      if (targets.keyIds?.length) findings.push(...(await scanAccountKeys(targets.rpcUrl, a, targets.keyIds)));
      names.push(a);
    }
  }
  return buildReport(names, findings);
}
