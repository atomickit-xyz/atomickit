#!/usr/bin/env node
import { parseArgs } from "node:util";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { isUsable, makeRegistry, withOverrides } from "@atomickit/newl1-profiles";
import { BATCH_0X76, GATEWAY_BUNDLE, PQ_TABLE, CODEC_STATUS, checkBundle, probeNetwork, probeCodec, encryptKeystore, type PqScheme, type KeystoreScheme } from "@atomickit/newl1-sdk";
import { getPassword } from "./password.js";
import { publicIdFor } from "./keys.js";
import { BANNER, VERSION, print, loadProfiles, resolveProfile } from "./context.js";
import { cmdRegistry } from "./commands/registry.js";
import { cmdSend, cmdBundle, cmdSim, cmdKeys } from "./commands/tx.js";
import { scan, toSarif, toText } from "@atomickit/newl1-scanner";


const HELP = `${BANNER}

Usage: atomickit <command> [options]

Commands:
  profiles [--registry file]     List network profiles and what is confirmed
  doctor  [--profile id] [--rpc url] [--gateway url] [--registry file] [--json] [--write-profile file]
                                 Probe a network: chain ID, client, genesis, newl1_* methods, Gateway, PQ precompiles.
                                 --write-profile saves the probed values as a registry file
  registry sign <file> --key keystore | registry verify <file> --signer 0x..
                                 Sign or verify a profile registry (NEWL1_TRUSTED_SIGNERS enforces it on load)
  send    --key keystore --call to[:value[:data]]... [--gas n] [--profile id] [--rpc url] [--dry-run] [--wait]
                                 Build, sign and send a 0x76 batch (all calls succeed or none do)
  sim     --from 0x.. --call to[:value[:data]]... [--profile id] [--rpc url]
                                 Simulate each call with eth_call and estimate gas
  bundle  <file> [--profile id] [--rpc url] [--gateway url] [--track]
                                 Submit a JSON array of signed raw txs with newl1_sendBundle
  keys    --account 0x.. --key-id 0x.. [--profile id] [--rpc url]
                                 Read an access key with newl1_getKey
  scan    <path...> [--address 0x.. --rpc url] [--bytecode file] [--key-id 0x..]... [--format text|json|sarif] [--out file] [--fail-on high|medium|low] [--ignore glob]...
                                 Inline: // atomickit-scan-ignore [PQ001 ...]  or  // atomickit-scan-ignore-file
                                 Post-quantum readiness scan of source, bytecode or deployed contracts
  keygen  [--scheme secp256k1|ml-dsa-44|slh-dsa-sha2-128s|slh-dsa-shake-128s] [--out file] [--insecure-plaintext]
                                 Generate a key; --out writes an encrypted keystore (password: prompt or NEWL1_PASSWORD)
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
      return cmdProfiles(rest);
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
    case "registry":
      return cmdRegistry(rest);
    case "send":
      return cmdSend(rest);
    case "sim":
      return cmdSim(rest);
    case "bundle":
      return cmdBundle(rest);
    case "keys":
      return cmdKeys(rest);
    default:
      process.stderr.write(`Unknown command "${cmd}".\n\n${HELP}`);
      return 2;
  }
}


async function cmdProfiles(args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { registry: { type: "string" } } });
  for (const p of await loadProfiles(values.registry)) {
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
    options: {
      profile: { type: "string", default: "newl1-devnet-3" },
      rpc: { type: "string" },
      gateway: { type: "string" },
      registry: { type: "string" },
      json: { type: "boolean", default: false },
      "write-profile": { type: "string" },
    },
  });
  const profile = await resolveProfile(values);
  const report = await probeNetwork(profile);
  if (values["write-profile"]) {
    const c = report.capabilities;
    if (c.chainId === null) throw new Error("cannot write a profile: the node did not answer eth_chainId");
    const probed = withOverrides(profile, {
      chainId: c.chainId,
      genesisHash: c.genesisHash,
      ...(report.rpcUrl ? { rpcUrls: [report.rpcUrl] } : {}),
    });
    probed.status = { ...probed.status, chainId: "confirmed", rpcUrls: "confirmed", genesisHash: c.genesisHash ? "confirmed" : "unknown" };
    probed.notes = [...probed.notes, `Probed ${new Date().toISOString()} (${c.clientVersion ?? "unknown client"}).`];
    await writeFile(values["write-profile"], JSON.stringify(makeRegistry([probed]), null, 2) + "\n");
    process.stderr.write(`profile written to ${values["write-profile"]}\n`);
  }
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
      ignore: { type: "string", multiple: true },
      "key-id": { type: "string", multiple: true },
    },
  });
  const bytecode = await Promise.all((values.bytecode ?? []).map(async (f) => ({ label: f, hex: (await readFile(f, "utf8")).trim() })));
  if (!positionals.length && !bytecode.length && !values.address?.length) {
    process.stderr.write("scan: give a path, --bytecode file or --address 0x.. --rpc url\n");
    return 2;
  }
  const report = await scan({ paths: positionals, bytecode, addresses: values.address ?? [], ...(values.rpc ? { rpcUrl: values.rpc } : {}), ...(values.ignore ? { ignore: values.ignore } : {}), ...(values["key-id"] ? { keyIds: values["key-id"] } : {}) });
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
  const { values } = parseArgs({
    args,
    options: { scheme: { type: "string", default: "ml-dsa-44" }, out: { type: "string" }, "insecure-plaintext": { type: "boolean", default: false } },
  });
  const scheme = values.scheme as KeystoreScheme;
  const SCHEMES: KeystoreScheme[] = ["secp256k1", "ml-dsa-44", "slh-dsa-sha2-128s", "slh-dsa-shake-128s"];
  if (!SCHEMES.includes(scheme)) throw new Error(`--scheme must be one of ${SCHEMES.join(", ")}`);
  const seed = randomBytes(32);
  const publicId = publicIdFor(scheme, seed);
  print(BANNER);
  print(`scheme:      ${scheme}`);
  if (scheme === "secp256k1") print(`address:     ${publicId}`);
  else {
    const t = PQ_TABLE[scheme as PqScheme];
    print(`public key:  ${(publicId.length - 2) / 2} B  ${publicId.slice(0, 34)}...`);
    print(`signature:   ${t.signature} B${t.verifyGas ? `, verify gas ${t.verifyGas} (BEP-736 draft)` : ""}`);
  }
  if (!values.out) {
    print("key not saved (pass --out <file> to keep it).");
    seed.fill(0);
    return 0;
  }
  if (values["insecure-plaintext"]) {
    await writeFile(values.out, JSON.stringify({ version: 1, scheme, seed: seed.toString("hex"), publicKey: publicId, warning: "UNENCRYPTED devnet seed" }, null, 2) + "\n", { mode: 0o600 });
    print(`UNENCRYPTED seed written to ${values.out} (mode 600). Do not commit it.`);
  } else {
    const password = await getPassword("New keystore password: ", true);
    const ks = encryptKeystore(seed, password, scheme, publicId);
    await writeFile(values.out, JSON.stringify(ks, null, 2) + "\n", { mode: 0o600 });
    print(`encrypted keystore written to ${values.out} (scrypt + AES-256-GCM, mode 600).`);
  }
  seed.fill(0);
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
  return results.some((r) => r.verdict === "format-rejected" || (r.variant === "self-sponsored" && r.verdict !== "hash-confirmed")) ? 1 : 0;
}

/** Where each row of the limits table comes from. Only the two BEP-736 schemes have precompiles. */
function schemeSource(scheme: string): string {
  if (scheme === "secp256k1") return "ecrecover";
  if (scheme === "slh-dsa-shake-128s") return "New L1 candidate (unconfirmed), no precompile";
  return "BEP-736 draft";
}

function cmdLimits(): number {
  print("0x76 native batch (confirmed)");
  print(`  calls ${BATCH_0X76.minCalls}-${BATCH_0X76.maxCalls}, max ${BATCH_0X76.maxBytes} B, gas cap ${BATCH_0X76.gasCap}, nonce_key ${BATCH_0X76.nonceKey}`);
  print("Gateway bundle (docs PR #983, unmerged)");
  print(`  max ${GATEWAY_BUNDLE.maxTxs} txs, ${GATEWAY_BUNDLE.maxDeclaredGas} declared gas, ${GATEWAY_BUNDLE.maxBytes} B, expires after ${GATEWAY_BUNDLE.expirySeconds}s`);
  print("  ordering is contiguous; execution is NOT all-or-nothing");
  print("Signature schemes (sizes and verify gas, with the source of each row)");
  for (const [k, v] of Object.entries(PQ_TABLE)) {
    const verify = v.verifyGas > 0 ? `${v.verifyGas} gas` : "-";
    print(`  ${k.padEnd(18)} pk ${String(v.publicKey).padStart(5)} B  sig ${String(v.signature).padStart(5)} B  verify ${verify.padEnd(9)}  ${schemeSource(k)}`);
  }
  return 0;
}

async function cmdBundleCheck(args: string[]): Promise<number> {
  const [file] = args;
  if (!file) throw new Error("usage: atomickit bundle-check <file.json>");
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
