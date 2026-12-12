#!/usr/bin/env node
// Devnet-3 day-one runner (development plan 2.1 to 2.8). One command, once the network is live:
//
//   pnpm day-one --rpc <url> [--gateway <url>] [--ws <url>] [--explorer <url>] [--source <docs url>]... [--write]
//
// If the node still has Devnet-2's genesis (BNB may reuse the hostname), --write refuses: the profile would pin
// Devnet-2's values. --rehearsal allows it for a dry run against Devnet-2; revert the files afterwards.
//
// It never needs funds and never spends any: every transaction it sends is signed by a fresh, empty key.
// Output goes to docs/compat/day-one-<profile>-<date>/ (REPORT.md, compat.json, registry.json,
// gateway-bundle.json, rpc.json). With --write it also fills the newl1Devnet3 profile in
// packages/profiles/src/index.ts and saves the Gateway response as an SDK test fixture.
// Exit code: 0 compatible, 1 not compatible (report still written), 2 usage error.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = "usage: pnpm day-one --rpc <url> [--gateway <url>] [--ws <url>] [--explorer <url>] [--source <url>]... [--profile newl1-devnet-3] [--out dir] [--write] [--rehearsal]";

let values;
try {
  ({ values } = parseArgs({
    options: {
      rpc: { type: "string" },
      gateway: { type: "string" },
      ws: { type: "string" },
      explorer: { type: "string" },
      source: { type: "string", multiple: true, default: [] },
      profile: { type: "string", default: "newl1-devnet-3" },
      out: { type: "string" },
      write: { type: "boolean", default: false },
      rehearsal: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  }));
} catch (e) {
  console.error(`${e.message}\n${USAGE}`);
  process.exit(2);
}
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
const badUrl = (u, schemes) => {
  try {
    return !schemes.includes(new URL(u).protocol);
  } catch {
    return true;
  }
};
const usageErrors = [];
if (!values.rpc) usageErrors.push("--rpc is required");
else if (badUrl(values.rpc, ["http:", "https:"])) usageErrors.push(`--rpc is not an http(s) URL: ${values.rpc}`);
if (values.gateway && badUrl(values.gateway, ["http:", "https:"])) usageErrors.push(`--gateway is not an http(s) URL: ${values.gateway}`);
if (values.ws && badUrl(values.ws, ["ws:", "wss:"])) usageErrors.push(`--ws is not a ws(s) URL: ${values.ws}`);
if (values.explorer && badUrl(values.explorer, ["http:", "https:"])) usageErrors.push(`--explorer is not an http(s) URL: ${values.explorer}`);
if (values.write && values.profile !== "newl1-devnet-3") usageErrors.push("--write only fills the newl1-devnet-3 profile");
// A published profile must use TLS endpoints; plain http/ws (a local node, a mock) is only for --rehearsal.
if (values.write && !values.rehearsal)
  for (const [flag, u, scheme] of [["--rpc", values.rpc, "https:"], ["--gateway", values.gateway, "https:"], ["--ws", values.ws, "wss:"], ["--explorer", values.explorer, "https:"]])
    if (u && !badUrl(u, ["http:", "https:", "ws:", "wss:"]) && new URL(u).protocol !== scheme) usageErrors.push(`--write needs ${flag} to use ${scheme.slice(0, -1)}: (got ${u}); use --rehearsal for a dry run`);
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 20 || (major === 20 && minor < 19)) usageErrors.push(`Node ${process.versions.node} is too old (the SDK needs 20.19 or later): run it as pnpm day-one`);
for (const d of ["packages/sdk/dist/index.js", "packages/profiles/dist/index.js", "packages/cli/dist/index.js"])
  if (!existsSync(join(root, d))) usageErrors.push(`${d} is missing: run pnpm build first`);
if (usageErrors.length) {
  console.error(`${usageErrors.join("\n")}\n${USAGE}`);
  process.exit(2);
}

const sdk = await import(pathToFileURL(join(root, "packages/sdk/dist/index.js")).href);
const profiles = await import(pathToFileURL(join(root, "packages/profiles/dist/index.js")).href);
const DEVNET2_GENESIS = profiles.newl1Devnet2?.genesisHash ?? null;
// Devnet-2 results known from earlier runs, for comparison when the saved report predates a variant.
const DEVNET2_KNOWN = { "inline-key-grant": "not-supported" };
const sdkRequire = createRequire(join(root, "packages/sdk/package.json"));
const { generatePrivateKey, privateKeyToAccount } = await import(pathToFileURL(sdkRequire.resolve("viem/accounts")).href);

const startedAt = new Date();
const day = startedAt.toISOString().slice(0, 10);
const outDir = values.out ?? join(root, "docs/compat", `day-one-${values.profile}-${day}`);
mkdirSync(outDir, { recursive: true });
const rel = (p) => {
  const r = relative(root, p);
  return r.startsWith("..") ? p : r || ".";
};
const log = (s) => process.stderr.write(`${s}\n`);

// ---------- small helpers ----------
async function rpc(url, method, params = [], timeoutMs = 20_000) {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    try {
      const j = JSON.parse(text);
      return "error" in j ? { error: j.error } : { result: j.result };
    } catch {
      return { transportError: `HTTP ${res.status}: ${text.slice(0, 200)}` };
    }
  } catch (e) {
    return { transportError: e.cause?.message ?? e.message };
  }
}

const show = (r) => (r.result !== undefined ? JSON.stringify(r.result) : r.error ? `error ${r.error.code}: ${r.error.message}` : `unreachable: ${r.transportError}`);

function runNode(script, args, timeout = 300_000) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: "utf8", timeout });
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function wsCheck(url, timeoutMs = 15_000) {
  return new Promise((resolve) => {
    if (typeof WebSocket === "undefined") return resolve({ ok: false, detail: "this Node has no WebSocket: use Node 22 (pnpm)" });
    const out = { ok: false, chainId: null, newHeads: null, newl1Subscribe: null, detail: "" };
    let ws;
    const done = (detail) => {
      out.detail ||= detail;
      try {
        ws?.close();
      } catch {}
      resolve(out);
    };
    const timer = setTimeout(() => done(out.ok ? "" : "no answer within 15 s"), timeoutMs);
    try {
      ws = new WebSocket(url);
    } catch (e) {
      clearTimeout(timer);
      return resolve({ ...out, detail: e.message });
    }
    ws.onerror = () => {
      clearTimeout(timer);
      done("connection failed");
    };
    ws.onopen = () => {
      ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }));
      ws.send(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "eth_subscribe", params: ["newHeads"] }));
      ws.send(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "newl1_subscribe", params: ["bundles"] }));
    };
    ws.onmessage = (m) => {
      let j;
      try {
        j = JSON.parse(String(m.data));
      } catch {
        return;
      }
      const answer = j.error ? `error ${j.error.code}: ${j.error.message}` : j.result;
      if (j.id === 1) (out.ok = true), (out.chainId = j.result ? Number.parseInt(j.result, 16) : answer);
      if (j.id === 2) out.newHeads = j.error ? answer : "subscribed";
      if (j.id === 3) out.newl1Subscribe = j.error ? answer : "subscribed";
      if (out.chainId !== null && out.newHeads !== null && out.newl1Subscribe !== null) {
        clearTimeout(timer);
        done("");
      }
    };
  });
}

// ---------- 1. RPC basics (2.1) ----------
log(`day-one: ${values.profile} via ${values.rpc}`);
const basics = {
  chainId: await rpc(values.rpc, "eth_chainId"),
  netVersion: await rpc(values.rpc, "net_version"),
  clientVersion: await rpc(values.rpc, "web3_clientVersion"),
  genesis: await rpc(values.rpc, "eth_getBlockByNumber", ["0x0", false]),
  latest: await rpc(values.rpc, "eth_getBlockByNumber", ["latest", false]),
  gasPrice: await rpc(values.rpc, "eth_gasPrice"),
};
const chainId = typeof basics.chainId.result === "string" ? Number.parseInt(basics.chainId.result, 16) : null;
const genesisHash = basics.genesis.result?.hash ?? null;
const clientVersion = typeof basics.clientVersion.result === "string" ? basics.clientVersion.result : null;
const latestBlock = basics.latest.result ? { number: Number.parseInt(basics.latest.result.number, 16), time: new Date(Number.parseInt(basics.latest.result.timestamp, 16) * 1000).toISOString() } : null;
log(`  chain ID ${chainId ?? "?"}, client ${clientVersion ?? "?"}, genesis ${genesisHash ?? "?"}`);
const looksLikeDevnet2 = Boolean(genesisHash && DEVNET2_GENESIS && genesisHash.toLowerCase() === DEVNET2_GENESIS.toLowerCase());
if (looksLikeDevnet2) log(`  WARNING: this node has Devnet-2's genesis hash. It is Devnet-2 (or Devnet-3 has not reset the chain).`);
if (chainId === null) {
  writeFileSync(join(outDir, "rpc.json"), JSON.stringify({ checkedAt: startedAt.toISOString(), rpc: values.rpc, basics }, null, 2) + "\n");
  console.error(`The RPC did not answer eth_chainId (${show(basics.chainId)}). Nothing else can run. Details: ${rel(join(outDir, "rpc.json"))}`);
  process.exit(1);
}

// ---------- 2. WS and explorer (2.1) ----------
const ws = values.ws ? await wsCheck(values.ws) : null;
if (ws) log(`  ws: ${ws.ok ? `chain ID ${ws.chainId}` : `failed (${ws.detail})`}`);
let explorer = null;
if (values.explorer) {
  try {
    const r = await fetch(values.explorer, { redirect: "follow", signal: AbortSignal.timeout(15_000) });
    explorer = { ok: r.ok, status: r.status };
  } catch (e) {
    explorer = { ok: false, status: null, detail: e.cause?.message ?? e.message };
  }
  log(`  explorer: ${explorer.ok ? "reachable" : `not reachable (${explorer.status ?? explorer.detail})`}`);
}
writeFileSync(join(outDir, "rpc.json"), JSON.stringify({ checkedAt: startedAt.toISOString(), rpc: values.rpc, basics, ws, explorer }, null, 2) + "\n");

// ---------- 3. doctor, codec-probe, newl1_getKey, sim (2.2, 2.8) ----------
log("  running doctor, codec-probe, keys and sim (pnpm compat)…");
const compatFile = join(outDir, "compat.json");
const compatRun = runNode(join(root, "scripts/compat.mjs"), ["--rpc", values.rpc, "--profile", values.profile, "--out", compatFile, ...(values.gateway ? ["--gateway", values.gateway] : [])]);
const compat = existsSync(compatFile) ? JSON.parse(readFileSync(compatFile, "utf8")) : null;
const summary = compat?.summary ?? null;
log(`  compat: ${summary ? (summary.compatible ? "compatible" : "NOT compatible") : `failed (exit ${compatRun.code}): ${compatRun.stderr.trim().slice(0, 300)}`}`);

// ---------- 4. registry draft from doctor (2.3) ----------
const registryFile = join(outDir, "registry.json");
const reg = runNode(join(root, "packages/cli/dist/index.js"), ["doctor", "--profile", values.profile, "--rpc", values.rpc, ...(values.gateway ? ["--gateway", values.gateway] : []), "--write-profile", registryFile]);
if (!existsSync(registryFile)) log(`  registry draft not written (doctor exit ${reg.code})`);

// ---------- 5. Gateway: two unfunded signed transactions (2.6) ----------
log("  submitting two unfunded bundles (0x76 and EIP-1559) …");
let gasPrice = 1_000_000_000n;
if (typeof basics.gasPrice.result === "string") gasPrice = BigInt(basics.gasPrice.result);
const pk = generatePrivateKey();
const account = privateKeyToAccount(pk);
const dead = "0x000000000000000000000000000000000000dEaD";
const fees = { maxFeePerGas: gasPrice * 2n, maxPriorityFeePerGas: gasPrice };
const batchTxs = [];
for (const nonce of [0n, 1n]) batchTxs.push(await sdk.signBatchSecp256k1(sdk.buildBatch({ chainId, nonce, gas: 100_000n, ...fees, calls: [{ to: dead }] }), pk));
const plainTxs = [];
for (const nonce of [0, 1]) plainTxs.push(await account.signTransaction({ type: "eip1559", chainId, nonce, gas: 21_000n, to: dead, value: 0n, ...fees }));

const endpoints = [...(values.gateway ? [["gateway", values.gateway]] : []), ["node-rpc", values.rpc]];
const submissions = [];
for (const [path, url] of endpoints)
  for (const [kind, txs] of [["0x76", batchTxs], ["eip1559", plainTxs]]) {
    const r = await rpc(url, "newl1_sendBundle", [{ transactions: txs }]);
    submissions.push({ path, url, kind, request: { method: "newl1_sendBundle", params: [{ transactions: txs }] }, response: r });
    log(`    ${path} ${kind}: ${show(r).slice(0, 160)}`);
  }
const bundleFixture = {
  note: "Unfunded signed txs from a fresh key: nothing can execute. Saved to record the Gateway's response shape.",
  checkedAt: startedAt.toISOString(),
  chainId,
  sender: account.address,
  submissions,
};
writeFileSync(join(outDir, "gateway-bundle.json"), JSON.stringify(bundleFixture, null, 2) + "\n");

// ---------- 6. compare with the last Devnet-2 report ----------
const compatDir = join(root, "docs/compat");
const prevFile = readdirSync(compatDir).filter((f) => /^newl1-devnet-2-.*\.json$/.test(f)).sort().pop();
const prev = prevFile ? JSON.parse(readFileSync(join(compatDir, prevFile), "utf8")).summary : null;

// ---------- 7. --write: profile and fixture ----------
const written = [];
const writeBlocked = values.write && looksLikeDevnet2 && !values.rehearsal;
if (writeBlocked) log("  --write refused: the node has Devnet-2's genesis. Check the RPC URL; pass --rehearsal only for a dry run.");
if (values.write && !writeBlocked) {
  const fixtureDir = join(root, "packages/sdk/test/fixtures");
  mkdirSync(fixtureDir, { recursive: true });
  const fixture = join(fixtureDir, `gateway-bundle-${values.profile}.json`);
  writeFileSync(fixture, JSON.stringify(bundleFixture, null, 2) + "\n");
  written.push(rel(fixture));

  const file = join(root, "packages/profiles/src/index.ts");
  const src = readFileSync(file, "utf8");
  const start = src.indexOf("export const newl1Devnet3: NetworkProfile = {");
  const end = src.indexOf("\n};", start);
  if (start < 0 || end < 0) throw new Error("could not find newl1Devnet3 in packages/profiles/src/index.ts");
  const q = (s) => JSON.stringify(s);
  const wsOk = Boolean(ws?.ok && ws.chainId === chainId);
  const explorerOk = Boolean(explorer?.ok);
  const status = {
    chainId: "confirmed",
    rpcUrls: "confirmed",
    explorerUrl: explorerOk ? "confirmed" : "unknown",
    gatewayUrl: values.gateway ? "confirmed" : "unknown",
    genesisHash: genesisHash ? "confirmed" : "unknown",
  };
  let block = src.slice(start, end);
  const set = (field, value) => {
    const re = new RegExp(`(\\n  ${field}: )[^\\n]*,`);
    if (!re.test(block)) throw new Error(`newl1Devnet3 has no ${field} line`);
    block = block.replace(re, `$1${value},`);
  };
  const note = values.rehearsal
    ? `REHEARSAL against ${values.rpc} on ${day}: do not commit these values`
    : `Filled by \`pnpm day-one\` on ${day} from the live network; see ${rel(join(outDir, "REPORT.md"))}`;
  block = block.replace(/\n  \/\/ (Not published as of|Filled by|REHEARSAL)[^\n]*/, `\n  // ${note}.`);
  set("chainId", String(chainId));
  set("rpcUrls", `[${q(values.rpc)}]`);
  set("wsUrls", wsOk ? `[${q(values.ws)}]` : "[]");
  set("explorerUrl", explorerOk ? q(values.explorer) : "null");
  set("gatewayUrl", values.gateway ? q(values.gateway) : "null");
  set("genesisHash", genesisHash ? q(genesisHash) : "null");
  set("status", `{ ${Object.entries(status).map(([k, v]) => `${k}: ${q(v)}`).join(", ")} }`);
  const sources = values.source.filter((s) => !badUrl(s, ["https:"]));
  if (sources.length) {
    const m = block.match(/\n  sources: \[([^\]]*)\],/);
    const existing = m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
    set("sources", `[${[...new Set([...sources, ...existing])].map(q).join(", ")}]`);
  }
  writeFileSync(file, src.slice(0, start) + block + src.slice(end));
  written.push(rel(file));
}

// ---------- 8. report ----------
const verdicts = summary?.codec ?? {};
const methods = summary?.newl1Methods ?? {};
const yesNo = (b) => (b === true ? "yes" : b === false ? "no" : "not checked");
const sub = (path, kind) => submissions.find((s) => s.path === path && s.kind === kind)?.response;
const gwShape = (r) => (r ? show(r) : "not tried");
const gatewayAnswered = values.gateway ? submissions.some((s) => s.path === "gateway" && !s.response.transportError) : null;
const changed = (v) => {
  const before = prev?.codec?.[v] ?? DEVNET2_KNOWN[v];
  const now = verdicts[v] ?? "n/a";
  return before === undefined ? "" : before === now ? "same as Devnet-2" : `**changed** (Devnet-2: ${before})`;
};
const md = [];
md.push(`# Day-one report: ${values.profile}, ${day}`);
md.push("");
md.push(`Generated by \`pnpm day-one\` at ${startedAt.toISOString()}. Every transaction was signed by a fresh empty key (${account.address}); nothing could execute.`);
md.push("");
md.push(`**Result: ${summary?.compatible ? "COMPATIBLE" : "NOT COMPATIBLE"}** with our 0x76 codec${summary ? "" : " (compat did not run)"}.`);
if (looksLikeDevnet2) {
  md.push("");
  md.push(`> **Warning:** this node has Devnet-2's genesis hash (\`${DEVNET2_GENESIS}\`). It is still Devnet-2, or Devnet-3 kept the same chain. ${writeBlocked ? "`--write` was refused." : values.rehearsal ? "This was a rehearsal: do not commit the profile it wrote." : ""}`);
}
md.push("");
md.push("## Endpoints (plan 2.1)");
md.push("");
md.push("| Item | Value | Checked |");
md.push("| --- | --- | --- |");
md.push(`| Chain ID | ${chainId} | eth_chainId; net_version ${show(basics.netVersion)} |`);
md.push(`| RPC | ${values.rpc} | answered |`);
md.push(`| WS | ${values.ws ?? "not given"} | ${ws ? (ws.ok ? `chain ID ${ws.chainId}${ws.chainId === chainId ? "" : " (**differs from RPC**)"}; eth_subscribe newHeads: ${ws.newHeads}; newl1_subscribe: ${ws.newl1Subscribe}` : `failed: ${ws.detail}`) : "-"} |`);
md.push(`| Explorer | ${values.explorer ?? "not given"} | ${explorer ? (explorer.ok ? `HTTP ${explorer.status}` : `not reachable: ${explorer.status ?? explorer.detail}`) : "-"} |`);
md.push(`| Gateway | ${values.gateway ?? "not given"} | ${values.gateway ? (gatewayAnswered ? "answered JSON-RPC" : "no JSON-RPC answer") : "-"} |`);
md.push(`| Client | ${clientVersion ?? "?"} | web3_clientVersion${prev?.clientVersion && prev.clientVersion !== clientVersion ? ` (Devnet-2: ${prev.clientVersion})` : ""} |`);
md.push(`| Genesis | \`${genesisHash ?? "?"}\` | block 0 |`);
md.push(`| Latest block | ${latestBlock ? `${latestBlock.number} at ${latestBlock.time}` : "?"} | |`);
if (values.source.length) md.push(`| Sources | ${values.source.join(", ")} | given on the command line |`);
md.push("");
md.push("## Doctor (plan 2.2)");
md.push("");
for (const c of compat?.doctor?.checks ?? []) md.push(`- \`${c.status}\` ${c.name}: ${c.detail}`);
if (!compat?.doctor?.checks) md.push(`- doctor output: ${typeof compat?.doctor === "string" ? compat.doctor.slice(0, 500) : "missing"}`);
md.push("");
md.push("## Codec probe (plan 2.8)");
md.push("");
md.push("| Variant | Verdict | Versus Devnet-2 |");
md.push("| --- | --- | --- |");
for (const v of ["root-secp256k1", "access-key-secp256k1", "self-sponsored", "inline-key-grant", "pq-access-key"]) md.push(`| \`${v}\` | ${verdicts[v] ?? "n/a"} | ${changed(v)} |`);
md.push("");
md.push(`newl1 methods: ${Object.entries(methods).map(([k, v]) => `\`${k}\` ${yesNo(v)}`).join(", ") || "not checked"}. \`newl1_getKey\` call works: ${yesNo(summary?.getKeyWorks)}; \`sim\` works: ${yesNo(summary?.simWorks)}.`);
md.push("");
md.push("## Gateway bundle submission (plan 2.6)");
md.push("");
md.push("| Endpoint | Bundle | Response |");
md.push("| --- | --- | --- |");
for (const s of submissions) md.push(`| ${s.path} | 2 × ${s.kind} | ${show(s.response).replace(/\|/g, "\\|").slice(0, 300)} |`);
md.push("");
md.push(`Full requests and responses: \`gateway-bundle.json\`${values.write ? ` (also saved as \`packages/sdk/test/fixtures/gateway-bundle-${values.profile}.json\`)` : ""}.`);
md.push("");
md.push("## Open questions from day-one.md (plan 2.7)");
md.push("");
md.push("Answers marked *auto* come from this run; the rest need reading the docs and release notes.");
md.push("");
const pqHint = verdicts["pq-access-key"] === "signature-rejected" ? "our candidate is still rejected at the signature check" : `our candidate now gets \`${verdicts["pq-access-key"] ?? "n/a"}\``;
const qa = [
  ["Devnet-3 endpoints, and is the Gateway public adapter enabled?", `*auto*: RPC ${values.rpc}; chain ID ${chainId}. ${values.gateway ? (gatewayAnswered ? `Gateway at ${values.gateway} answers JSON-RPC.` : `Gateway at ${values.gateway} did not answer.`) : "No Gateway URL given."} \`newl1_sendBundle\` on the node: ${yesNo(methods.newl1_sendBundle)}.`],
  ["Which PQ scheme, how is the key registered, what's the encoding and gas?", `Read the release notes. *auto hint*: ${pqHint}.`],
  ["Is PQ a new 0x76 signature scheme, a new tx type or a keychain feature?", `Read the release notes. *auto hint*: inline key grants now get \`${verdicts["inline-key-grant"] ?? "n/a"}\` (Devnet-2: not-supported).`],
  ["Where are the 0x76 codec and test vectors?", `Check the client release. *auto*: our codec ${verdicts["root-secp256k1"] === "decoded" ? "still decodes" : "**no longer decodes**"} on this network.`],
  ["Is a Gateway bundle all-or-nothing at execution? What does admission return?", `*auto* (admission only, unfunded): ${values.gateway ? `gateway 0x76 → ${gwShape(sub("gateway", "0x76"))}; ` : ""}node 0x76 → ${gwShape(sub("node-rpc", "0x76"))}. Execution needs a funded run.`],
  ["BSC Testnet precompile addresses: 0x71/0x72 or 0x101/0x102?", "Not answered here: run `atomickit doctor --profile bsc-testnet`."],
  ["Does EVM2 change gas, opcodes or precompiles vs Devnet-2?", `Read the release notes. *auto*: client ${clientVersion ?? "?"}${prev?.clientVersion ? ` (Devnet-2: ${prev.clientVersion})` : ""}.`],
  ["Do devnets keep chain ID across resets?", `*auto*: ${prev?.chainId ? (prev.chainId === chainId ? `yes, ${chainId} as on Devnet-2` : `no: ${chainId} (Devnet-2: ${prev.chainId})`) : `chain ID ${chainId}; no Devnet-2 report to compare`}.`],
  ["How does the shielded 0x77 path handle PQ signatures?", "Read the release notes."],
];
qa.forEach(([q, a], i) => md.push(`${i + 1}. **${q}** ${a}`));
md.push("");
md.push("## Files");
md.push("");
md.push("- `REPORT.md`: this report");
md.push("- `rpc.json`: raw RPC, WS and explorer answers");
md.push("- `compat.json`: `pnpm compat` output (doctor, codec-probe)");
md.push(`- \`registry.json\`: ${existsSync(registryFile) ? "profile draft from `doctor --write-profile`" : "not written (doctor failed)"}`);
md.push("- `gateway-bundle.json`: the bundle requests and responses");
for (const w of written) md.push(`- written: \`${w}\``);
md.push("");
md.push("## Next steps");
md.push("");
const steps = [
  writeBlocked ? "Check the RPC URL: the node looks like Devnet-2, so the profile was not written" : values.write ? "Review the profile diff: `git diff packages/profiles/src/index.ts`" : "Rerun with `--write` to fill the profile and save the fixture, or edit `newl1Devnet3` by hand from `registry.json`",
  "`pnpm build && pnpm test`, then `pnpm rust:vectors` and `cargo test` in `rust/` (the profile feeds the Rust vectors)",
  "Update `docs/reference/status.md` and the CHANGELOG; add the source links for each value",
  "`pnpm smoke --network --full` (section D must pass against Devnet-3)",
  "Answer the remaining open questions above in `docs/day-one.md`",
];
steps.forEach((s, i) => md.push(`${i + 1}. ${s}`));
md.push("");
writeFileSync(join(outDir, "REPORT.md"), md.join("\n"));

console.log(`\n${summary?.compatible ? "COMPATIBLE" : "NOT COMPATIBLE"}: chain ID ${chainId}, client ${clientVersion ?? "?"}${looksLikeDevnet2 ? " (Devnet-2 genesis!)" : ""}`);
for (const v of Object.keys(verdicts)) console.log(`  ${v.padEnd(22)} ${verdicts[v]}`);
console.log(`Report: ${rel(join(outDir, "REPORT.md"))}`);
for (const w of written) console.log(`Wrote: ${w}`);
process.exit(summary?.compatible && !writeBlocked ? 0 : 1);
