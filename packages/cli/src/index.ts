#!/usr/bin/env node
import { parseArgs } from "node:util";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { builtinProfiles, getProfile, withOverrides, isUsable } from "@onchain-nomad/newl1-profiles";
import { BATCH_0X76, GATEWAY_BUNDLE, PQ_TABLE, CODEC_STATUS, checkBundle, pqKeygen, probeNetwork, probeCodec, type PqScheme } from "@onchain-nomad/newl1-sdk";
import { scan, toSarif, toText } from "@onchain-nomad/newl1-scanner";

const VERSION = "0.0.1";
const BANNER = "newl1 v" + VERSION + " (unofficial, devnet only, pre-1.0: do not use keys that hold real value)";

const HELP = `${BANNER}

Usage: newl1 <command> [options]

Commands:
  profiles                       List built-in network profiles and what is confirmed
  doctor  [--profile id] [--rpc url] [--gateway url] [--json]
                                 Probe a network: chain ID, client, genesis, newl1_* methods, Gateway, PQ precompiles
  scan    <path...> [--address 0x.. --rpc url] [--bytecode file] [--format text|json|sarif] [--out file] [--fail-on high|medium|low]
                                 Post-quantum readiness scan of source, bytecode or deployed contracts
  keygen  [--scheme ml-dsa-44|slh-dsa-sha2-128s] [--out file]
                                 Generate a PQ key from a new 32-byte seed; prints public key and sizes
  codec-probe --rpc url [--json] Check whether a node accepts our candidate 0x76 and PQ access-key encoding.
                                 Uses a fresh empty key: nothing can execute and no funds are needed
  limits                         Print 0x76 batch, Gateway bundle and PQ size/gas limits
  bundle-check <file>            Check a JSON array of signed raw txs against Gateway bundle limits

Options:
  -h, --help     Show help
  -v, --version  Show version
`;

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") return print(HELP), 0;
  if (cmd === "-v" || cmd === "--version") return print(VERSION), 0;

  switch (cmd) {
    case "profiles":
      return cmdProfiles();
    case "doctor":
      return cmdDoctor(rest);
    case "scan":
      return cmdScan(rest);
    case "keygen":
      return cmdKeygen(rest);
    case "limits":
      return cmdLimits();
    case "codec-probe":
      return cmdCodecProbe(rest);
    case "bundle-check":
      return cmdBundleCheck(rest);
    default:
      process.stderr.write(`Unknown command "${cmd}".\n\n${HELP}`);
      return 2;
  }
}

function print(s: string) {
  process.stdout.write(s + "\n");
}

function cmdProfiles(): number {
  for (const p of builtinProfiles) {
    const u = isUsable(p);
    print(`${p.id}${p.deprecated ? " (deprecated)" : ""}`);
    print(`  chainId:  ${p.chainId ?? "unknown"} [${p.status.chainId ?? "?"}]`);
    print(`  rpc:      ${p.rpcUrls[0] ?? "unknown"} [${p.status.rpcUrls ?? "?"}]`);
    print(`  gateway:  ${p.gatewayUrl ?? "unknown"}`);
    print(`  explorer: ${p.explorerUrl ?? "unknown"}`);
    if (!u.ok) print(`  not usable yet: missing ${u.missing.join(", ")}`);
    for (const n of p.notes) print(`  note: ${n}`);
    print("");
  }
  return 0;
}

async function cmdDoctor(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: { profile: { type: "string", default: "newl1-devnet-3" }, rpc: { type: "string" }, gateway: { type: "string" }, json: { type: "boolean", default: false } },
  });
  let profile = getProfile(values.profile!);
  if (values.rpc) profile = withOverrides(profile, { rpcUrls: [values.rpc] });
  if (values.gateway) profile = withOverrides(profile, { gatewayUrl: values.gateway });
  const report = await probeNetwork(profile);
  if (values.json) {
    print(JSON.stringify(report, null, 2));
  } else {
    print(BANNER);
    print(`profile: ${report.profile}   rpc: ${report.rpcUrl ?? "-"}\n`);
    const icon = { pass: "ok  ", warn: "warn", fail: "FAIL", skip: "skip" } as const;
    for (const c of report.checks) print(`[${icon[c.status]}] ${c.name.padEnd(28)} ${c.detail}`);
    print(`\n${report.ok ? "Ready (review warnings above)." : "Not ready: signing would be refused."}`);
  }
  return report.ok ? 0 : 1;
}

async function cmdScan(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      address: { type: "string", multiple: true },
      rpc: { type: "string" },
      bytecode: { type: "string", multiple: true },
      format: { type: "string", default: "text" },
      out: { type: "string" },
      "fail-on": { type: "string" },
    },
  });
  const bytecode = await Promise.all((values.bytecode ?? []).map(async (f) => ({ label: f, hex: (await readFile(f, "utf8")).trim() })));
  if (!positionals.length && !bytecode.length && !values.address?.length) {
    process.stderr.write("scan: give a path, --bytecode file or --address 0x.. --rpc url\n");
    return 2;
  }
  const report = await scan({ paths: positionals, bytecode, addresses: values.address ?? [], ...(values.rpc ? { rpcUrl: values.rpc } : {}) });
  const fmt = values.format;
  const body = fmt === "json" ? JSON.stringify(report, null, 2) : fmt === "sarif" ? JSON.stringify(toSarif(report), null, 2) : toText(report);
  if (values.out) await writeFile(values.out, body + "\n");
  else print(body);

  const failOn = values["fail-on"];
  if (failOn) {
    const levels = ["high", "medium", "low"] as const;
    const idx = levels.indexOf(failOn as (typeof levels)[number]);
    if (idx === -1) throw new Error("--fail-on must be high, medium or low");
    if (levels.slice(0, idx + 1).some((l) => report.summary[l] > 0)) return 1;
  }
  return 0;
}

async function cmdKeygen(args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { scheme: { type: "string", default: "ml-dsa-44" }, out: { type: "string" } } });
  const scheme = values.scheme as PqScheme;
  if (!(scheme in PQ_TABLE) || scheme === ("secp256k1" as string)) throw new Error("--scheme must be ml-dsa-44 or slh-dsa-sha2-128s");
  const seed = randomBytes(32);
  const kp = pqKeygen(scheme, seed);
  const pub = "0x" + Buffer.from(kp.publicKey).toString("hex");
  print(BANNER);
  print(`scheme:      ${scheme}`);
  print(`public key:  ${kp.publicKey.length} B  ${pub.slice(0, 34)}...`);
  print(`signature:   ${PQ_TABLE[scheme].signature} B, verify gas ${PQ_TABLE[scheme].verifyGas} (BEP-736 draft)`);
  if (values.out) {
    // Plain seed file for devnet use only. Encrypted keystore is on the roadmap.
    await writeFile(values.out, JSON.stringify({ version: 1, scheme, seed: seed.toString("hex"), publicKey: pub, warning: "UNENCRYPTED devnet seed" }, null, 2) + "\n", { mode: 0o600 });
    print(`seed written to ${values.out} (unencrypted, mode 600). Do not commit it.`);
  } else {
    print("seed not saved (pass --out <file> to keep it).");
  }
  return 0;
}

async function cmdCodecProbe(args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { rpc: { type: "string" }, json: { type: "boolean", default: false } } });
  if (!values.rpc) throw new Error("codec-probe needs --rpc <url>");
  const results = await probeCodec(values.rpc);
  if (values.json) print(JSON.stringify(results, null, 2));
  else {
    print(BANNER);
    print(`codec: ${CODEC_STATUS}   rpc: ${values.rpc}\n`);
    for (const r of results) {
      print(`[${r.verdict}] ${r.variant}`);
      print(`  ${r.explanation}`);
      print(`  node said: ${r.nodeMessage}`);
    }
  }
  return results.some((r) => r.verdict === "format-rejected") ? 1 : 0;
}

function cmdLimits(): number {
  print("0x76 native batch (confirmed)");
  print(`  calls ${BATCH_0X76.minCalls}-${BATCH_0X76.maxCalls}, max ${BATCH_0X76.maxBytes} B, gas cap ${BATCH_0X76.gasCap}, nonce_key ${BATCH_0X76.nonceKey}`);
  print("Gateway bundle (docs PR #983, unmerged)");
  print(`  max ${GATEWAY_BUNDLE.maxTxs} txs, ${GATEWAY_BUNDLE.maxDeclaredGas} declared gas, ${GATEWAY_BUNDLE.maxBytes} B, expires after ${GATEWAY_BUNDLE.expirySeconds}s`);
  print("  ordering is contiguous; execution is NOT all-or-nothing");
  print("Signature schemes (BEP-736 draft)");
  for (const [k, v] of Object.entries(PQ_TABLE)) print(`  ${k.padEnd(18)} pk ${String(v.publicKey).padStart(5)} B  sig ${String(v.signature).padStart(5)} B  verify ${v.verifyGas} gas`);
  return 0;
}

async function cmdBundleCheck(args: string[]): Promise<number> {
  const [file] = args;
  if (!file) throw new Error("usage: newl1 bundle-check <file.json>");
  const txs = JSON.parse(await readFile(file, "utf8")) as unknown;
  if (!Array.isArray(txs) || !txs.every((t) => typeof t === "string")) throw new Error("file must be a JSON array of 0x-prefixed signed txs");
  const issues = checkBundle(txs);
  for (const i of issues) print(`[${i.severity}] ${i.code}: ${i.message}`);
  return issues.some((i) => i.severity === "error") ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  },
);
