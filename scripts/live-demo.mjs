#!/usr/bin/env node
// Live demo for launch: prove AtomicKit works on a real New L1 network by sending real transactions.
//
//   pnpm live-demo --rpc <url> [--gateway <url>] [--explorer <url>] [--chain-id <n>] [--publish]
//
// It signs with a demo key kept in .demo/<profile>.key (gitignored, created on the first run). The
// first run prints the key's address and exits 3: fund it (New L1 has no faucet: bridge tBNB from BSC Testnet), then run again.
// The client checks the network (chain ID, genesis) before it signs anything. Then, in order:
//
//   1. batch      one 0x76 transaction with three calls, each sending a small amount to a new address;
//                 checks the receipt and that all three addresses received it.
//   2. sponsored  a brand-new empty account sends a 0x76 transaction while the demo key pays the fee;
//                 checks the empty account still holds nothing and its nonce moved.
//   3. bundle     three signed transactions (0x76, EIP-1559, 0x76) submitted together with
//                 newl1_sendBundle (to the Gateway if given); tracks every receipt and reports whether
//                 they landed in one block at consecutive positions. A bundle is "ordered and contiguous",
//                 never "atomic": the record says what the network did, nothing more.
//
// Writes docs/compat/live-demo-<profile>-<date>/{demo.json, REPORT.md, transcript.txt}. With --publish it
// also writes apps/web/public/live.json, which the website shows in its "Live on Devnet-3" section.
//
// Exit codes: 0 every step passed, 1 a step or the network check failed, 2 usage error, 3 the demo
// key needs funds. Devnet only: mainnet chain IDs are refused, and plain http needs --rehearsal.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const USAGE =
  "usage: pnpm live-demo --rpc <url> [--gateway <url>] [--explorer <url>] [--chain-id <n>] [--profile newl1-devnet-3] [--key <file>] [--out <dir>] [--publish] [--site-file <file>] [--rehearsal]";
const SITE_FILE = join(root, "apps/web/public/live.json");
const MAINNETS = new Map([[1, "Ethereum"], [56, "BNB Smart Chain"], [204, "opBNB"]]);

let values;
try {
  ({ values } = parseArgs({
    options: {
      rpc: { type: "string" },
      gateway: { type: "string" },
      explorer: { type: "string" },
      "explorer-tx-path": { type: "string", default: "/tx/" },
      "chain-id": { type: "string" },
      profile: { type: "string", default: "newl1-devnet-3" },
      key: { type: "string" },
      out: { type: "string" },
      publish: { type: "boolean", default: false },
      "site-file": { type: "string" },
      rehearsal: { type: "boolean", default: false },
      value: { type: "string", default: "1000000000" },
      "batch-gas": { type: "string", default: "150000" },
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
const errors = [];
if (!values.rpc) errors.push("--rpc is required");
for (const f of ["rpc", "gateway", "explorer"]) {
  const u = values[f];
  if (!u) continue;
  if (badUrl(u, ["http:", "https:"])) errors.push(`--${f} is not an http(s) URL: ${u}`);
  else if (!values.rehearsal && new URL(u).protocol !== "https:") errors.push(`--${f} must use https: (got ${u}); plain http is only for --rehearsal`);
}
const siteFile = values["site-file"] ? resolve(values["site-file"]) : SITE_FILE;
const publishing = values.publish || Boolean(values["site-file"]);
if (values.rehearsal && publishing && siteFile === SITE_FILE) errors.push("--publish would put a rehearsal on the website; pass --site-file <file> to write the record elsewhere");
const chainArg = values["chain-id"] !== undefined ? Number(values["chain-id"]) : null;
if (chainArg !== null && !(Number.isSafeInteger(chainArg) && chainArg > 0)) errors.push(`--chain-id is not a positive integer: ${values["chain-id"]}`);
if (chainArg !== null && MAINNETS.has(chainArg)) errors.push(`--chain-id ${chainArg} is ${MAINNETS.get(chainArg)} mainnet; the live demo runs on devnets only`);
let transferValue, batchGas;
try {
  transferValue = BigInt(values.value);
  batchGas = BigInt(values["batch-gas"]);
  if (transferValue <= 0n || batchGas < 21_000n) throw new Error();
} catch {
  errors.push("--value must be a positive integer (wei) and --batch-gas at least 21000");
}
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 20 || (major === 20 && minor < 19)) errors.push(`Node ${process.versions.node} is too old (the SDK needs 20.19 or later): run it as pnpm live-demo`);
for (const d of ["packages/sdk/dist/index.js", "packages/profiles/dist/index.js"]) if (!existsSync(join(root, d))) errors.push(`${d} is missing: run pnpm build first`);

const sdk = errors.length ? null : await import(pathToFileURL(join(root, "packages/sdk/dist/index.js")).href);
const profiles = errors.length ? null : await import(pathToFileURL(join(root, "packages/profiles/dist/index.js")).href);
let profile = null;
if (profiles) {
  profile = profiles.builtinProfiles?.find?.((p) => p.id === values.profile) ?? (() => {
    try {
      return profiles.getProfile(values.profile);
    } catch {
      return null;
    }
  })();
  if (!profile) errors.push(`unknown profile ${values.profile}`);
  // A rehearsal runs against a mock or local node, so its --chain-id replaces the real network's pins.
  else if (profile.chainId !== null && chainArg !== null && profile.chainId !== chainArg && !values.rehearsal)
    errors.push(`--chain-id ${chainArg} does not match the ${profile.id} profile (${profile.chainId})`);
  else if (profile.chainId === null && chainArg === null)
    errors.push(`${profile.id} has no chain ID yet: run pnpm day-one --write first, or pass --chain-id from BNB's announcement`);
  else if (MAINNETS.has(profile.chainId)) errors.push(`${profile.id} is a mainnet profile; the live demo runs on devnets only`);
}
if (errors.length) {
  console.error(`${errors.join("\n")}\n${USAGE}`);
  process.exit(2);
}

const sdkRequire = createRequire(join(root, "packages/sdk/package.json"));
const { generatePrivateKey, privateKeyToAccount } = await import(pathToFileURL(sdkRequire.resolve("viem/accounts")).href);
const sdkVersion = JSON.parse(readFileSync(join(root, "packages/sdk/package.json"), "utf8")).version;

const startedAt = new Date();
const day = startedAt.toISOString().slice(0, 10);
const outDir = values.out ? resolve(values.out) : join(root, "docs/compat", `live-demo-${values.profile}-${day}`);
const rel = (p) => {
  const r = relative(root, p);
  return r.startsWith("..") ? p : r || ".";
};
const transcript = [];
const log = (s = "") => {
  transcript.push(s);
  process.stderr.write(`${s}\n`);
};
const chainId = values.rehearsal && chainArg !== null ? chainArg : profile.chainId ?? chainArg;
const rpcUrl = values.rpc;
const gatewayUrl = values.gateway ?? profile.gatewayUrl ?? null;
const explorer = (values.explorer ?? profile.explorerUrl ?? "").replace(/\/$/, "") || null;
const txUrl = (h) => (explorer ? `${explorer}${values["explorer-tx-path"]}${h}` : null);
const fmt = (wei) => {
  const s = wei.toString().padStart(19, "0");
  const whole = s.slice(0, -18);
  const frac = s.slice(-18).replace(/0+$/, "");
  return `${whole}${frac ? `.${frac}` : ""}`;
};
const rpc = (method, params = []) => sdk.rpcCall(rpcUrl, method, params, 20_000);
const balanceOf = async (a) => BigInt(await rpc("eth_getBalance", [a, "latest"]));
const nonceOf = async (a) => BigInt(await rpc("eth_getTransactionCount", [a, "latest"]));

// ---------- the demo key ----------
const keyFile = values.key ? resolve(values.key) : join(root, ".demo", `${values.profile}.key`);
let demoKey;
let keyCreated = false;
if (existsSync(keyFile)) {
  demoKey = JSON.parse(readFileSync(keyFile, "utf8")).privateKey;
} else {
  mkdirSync(dirname(keyFile), { recursive: true });
  demoKey = generatePrivateKey();
  const address = privateKeyToAccount(demoKey).address;
  writeFileSync(keyFile, JSON.stringify({ note: `AtomicKit live-demo key for ${values.profile}. Devnet only: never send real funds here.`, address, privateKey: demoKey, createdAt: startedAt.toISOString() }, null, 2) + "\n", { mode: 0o600 });
  chmodSync(keyFile, 0o600);
  keyCreated = true;
}
const demo = privateKeyToAccount(demoKey);

log(`AtomicKit live demo · ${profile.name} · ${startedAt.toISOString()}`);
log(`  rpc ${rpcUrl}${gatewayUrl ? ` · gateway ${gatewayUrl}` : " · no gateway (bundle goes to the node)"}${values.rehearsal ? " · REHEARSAL" : ""}`);
log(`  demo account ${demo.address}${keyCreated ? ` (new key saved to ${rel(keyFile)})` : ""}`);

const record = {
  schema: 1,
  status: "running",
  rehearsal: values.rehearsal,
  profile: profile.id,
  network: profile.name,
  chainId,
  clientVersion: null,
  genesisHash: null,
  rpc: rpcUrl,
  gateway: gatewayUrl,
  explorer,
  sdk: `@atomickit/newl1-sdk ${sdkVersion}`,
  demoAccount: demo.address,
  startedAt: startedAt.toISOString(),
  finishedAt: null,
  steps: [],
  summary: null,
};

function finish(code, status) {
  record.status = status;
  record.finishedAt = new Date().toISOString();
  const passed = record.steps.filter((s) => s.ok).length;
  record.summary = { ok: code === 0, passed, total: record.steps.length };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "demo.json"), JSON.stringify(record, null, 2) + "\n");
  writeFileSync(join(outDir, "REPORT.md"), report());
  writeFileSync(join(outDir, "transcript.txt"), transcript.join("\n") + "\n");
  const wrote = [rel(join(outDir, "demo.json")), rel(join(outDir, "REPORT.md")), rel(join(outDir, "transcript.txt"))];
  if (publishing && status === "done") {
    mkdirSync(dirname(siteFile), { recursive: true });
    writeFileSync(siteFile, JSON.stringify(siteRecord(), null, 2) + "\n");
    wrote.push(rel(siteFile));
  } else if (publishing) log(`  not published: the site keeps its last record because this run ${status === "needs-funds" ? "needs funds" : "did not finish"}`);
  log(`\n${status === "done" ? (code === 0 ? "ALL STEPS PASSED" : `${passed}/${record.steps.length} steps passed`) : status.toUpperCase()} · wrote ${wrote.join(", ")}`);
  process.exit(code);
}

// The public record: no RPC internals beyond what the site needs.
function siteRecord() {
  const { schema, status, profile: p, network, chainId: c, clientVersion, genesisHash, gateway, explorer: ex, sdk: s, demoAccount, startedAt: a, finishedAt: b, steps, summary, rehearsal } = record;
  return { schema, status, profile: p, network, chainId: c, clientVersion, genesisHash, gateway: Boolean(gateway), explorer: ex, sdk: s, demoAccount, startedAt: a, finishedAt: b, steps, summary, ...(rehearsal ? { rehearsal: true } : {}) };
}

// ---------- 0. check the network before signing ----------
const pinned = profiles.withOverrides(profile, { chainId, ...(values.rehearsal && chainId !== profile.chainId ? { genesisHash: null } : {}), rpcUrls: [rpcUrl], ...(gatewayUrl ? { gatewayUrl } : {}), ...(explorer ? { explorerUrl: explorer } : {}) });
const client = await sdk.createNewL1Client({ profile: pinned, rpcUrl });
let doctor;
try {
  doctor = await client.doctor();
} catch (e) {
  log(`  network check crashed: ${e.message}`);
  finish(1, "network-check-failed");
}
record.clientVersion = doctor.capabilities.clientVersion;
record.genesisHash = doctor.capabilities.genesisHash;
for (const c of doctor.checks) if (c.status !== "pass" && c.status !== "skip") log(`  doctor ${c.status}: ${c.name}: ${c.detail}`);
const devnet2Genesis = profiles.newl1Devnet2?.genesisHash?.toLowerCase();
if (!doctor.ok) {
  log("  network check FAILED: refusing to sign");
  finish(1, "network-check-failed");
}
if (devnet2Genesis && record.genesisHash?.toLowerCase() === devnet2Genesis && !values.rehearsal) {
  log("  this node has Devnet-2's genesis, not a new network: refusing (use --rehearsal for a dry run)");
  finish(1, "network-check-failed");
}
log(`  network check passed: chain ${doctor.capabilities.chainId} · ${record.clientVersion ?? "unknown client"} · genesis ${record.genesisHash ?? "unknown"}`);

// ---------- funds ----------
const gasPrice = BigInt(await rpc("eth_gasPrice"));
const fees = { maxFeePerGas: gasPrice * 2n, maxPriorityFeePerGas: gasPrice };
const plainGas = 21_000n;
// batch (3 transfers) + sponsored fee + bundle (2 batches with 2 and 1 transfers, 1 plain transfer)
const needed = batchGas * 4n * fees.maxFeePerGas + plainGas * fees.maxFeePerGas + transferValue * 7n;
const have = await balanceOf(demo.address);
if (have < needed) {
  log(`\n  The demo account needs funds: it holds ${fmt(have)}, the demo needs about ${fmt(needed)} (gas at ${gasPrice} wei).`);
  log(`  Fund ${demo.address} (New L1 has no faucet: bridge tBNB from BSC Testnet), then run the same command again.`);
  record.fundsNeeded = { have: have.toString(), needed: needed.toString() };
  finish(3, "needs-funds");
}
log(`  balance ${fmt(have)} (needs about ${fmt(needed)})\n`);

const freshAddress = () => privateKeyToAccount(generatePrivateKey()).address;
const step = (id, title) => {
  const s = { id, title, ok: false, detail: "", txs: [], facts: {} };
  record.steps.push(s);
  log(`▸ ${title}`);
  return s;
};
const txEntry = (kind, hash, r) => ({
  kind,
  hash,
  status: r ? (r.status === "0x1" ? "success" : "reverted") : "pending",
  block: r ? Number(BigInt(r.blockNumber)) : null,
  index: r ? Number(BigInt(r.transactionIndex)) : null,
  gasUsed: r ? Number(BigInt(r.gasUsed)) : null,
  explorerUrl: txUrl(hash),
});
const fail = (s, msg) => {
  s.ok = false;
  s.detail = msg;
  log(`  ✗ ${msg}\n`);
};
const pass = (s, msg) => {
  s.ok = true;
  s.detail = msg;
  log(`  ✓ ${msg}\n`);
};

// ---------- 1. one 0x76 transaction, three calls ----------
{
  const s = step("batch", "One 0x76 transaction, three calls");
  try {
    const recipients = [freshAddress(), freshAddress(), freshAddress()];
    const nonce = await nonceOf(demo.address);
    const tx = sdk.buildBatch({ chainId, nonce, gas: batchGas, ...fees, calls: recipients.map((to) => ({ to, value: transferValue })) });
    const raw = await sdk.signBatchSecp256k1(tx, demoKey);
    const local = sdk.rawTxHash(raw);
    const hash = await sdk.sendRawWithRetry(rpcUrl, raw);
    log(`  sent ${hash}${hash.toLowerCase() === local.toLowerCase() ? " (node's hash matches ours)" : ` (node's hash differs from ours: ${local})`}`);
    const r = await sdk.waitForReceipt(rpcUrl, hash, { timeoutMs: 90_000 });
    s.txs.push(txEntry("0x76", hash, r));
    const got = await Promise.all(recipients.map(balanceOf));
    s.facts = { calls: 3, recipients, received: got.map(String), hashMatches: hash.toLowerCase() === local.toLowerCase() };
    log(`  block ${Number(BigInt(r.blockNumber))} · status ${r.status} · gas used ${Number(BigInt(r.gasUsed))}`);
    if (r.status !== "0x1") fail(s, "the transaction reverted");
    else if (!got.every((b) => b >= transferValue)) fail(s, `not every call executed: balances ${got.map(fmt).join(", ")}`);
    else pass(s, `all 3 calls executed in one transaction (block ${Number(BigInt(r.blockNumber))}); each new address received ${fmt(transferValue)}`);
  } catch (e) {
    fail(s, e.message.split("\n")[0]);
  }
}

// ---------- 2. sponsored: an empty account sends, the demo key pays ----------
{
  const s = step("sponsored", "An empty account sends; another key pays the fee");
  try {
    const senderKey = generatePrivateKey();
    const sender = privateKeyToAccount(senderKey).address;
    const target = freshAddress();
    const before = await balanceOf(sender);
    const sponsorBefore = await balanceOf(demo.address);
    const tx = sdk.buildBatch({ chainId, nonce: await nonceOf(sender), gas: batchGas, ...fees, calls: [{ to: target }], sponsored: true });
    const raw = await sdk.signBatchSecp256k1(await sdk.signFeePayer(tx, sender, demoKey), senderKey);
    const hash = await sdk.sendRawWithRetry(rpcUrl, raw);
    log(`  sender ${sender} (empty) · sent ${hash}`);
    const r = await sdk.waitForReceipt(rpcUrl, hash, { timeoutMs: 90_000 });
    s.txs.push(txEntry("0x76 sponsored", hash, r));
    const [after, nonceAfter, sponsorAfter] = await Promise.all([balanceOf(sender), nonceOf(sender), balanceOf(demo.address)]);
    s.facts = { sender, senderBalanceBefore: before.toString(), senderBalanceAfter: after.toString(), senderNonceAfter: Number(nonceAfter), feePaidBySponsor: (sponsorBefore - sponsorAfter).toString() };
    log(`  block ${Number(BigInt(r.blockNumber))} · status ${r.status} · sender balance ${fmt(after)} · sender nonce ${nonceAfter} · sponsor paid ${fmt(sponsorBefore - sponsorAfter)}`);
    if (r.status !== "0x1") fail(s, "the transaction reverted");
    else if (after !== 0n || before !== 0n) fail(s, `the sender was not empty throughout (before ${fmt(before)}, after ${fmt(after)})`);
    else if (nonceAfter !== 1n) fail(s, `the sender's nonce is ${nonceAfter}, expected 1`);
    else if (sponsorAfter >= sponsorBefore) fail(s, "the sponsor's balance did not go down");
    else pass(s, `an account holding nothing sent a transaction (block ${Number(BigInt(r.blockNumber))}); the demo key paid ${fmt(sponsorBefore - sponsorAfter)} in fees`);
  } catch (e) {
    fail(s, e.message.split("\n")[0]);
  }
}

// ---------- 3. a three-transaction bundle ----------
{
  const s = step("bundle", `A three-transaction bundle through ${gatewayUrl ? "the Gateway" : "the node"}`);
  try {
    const [a, b, c] = [freshAddress(), freshAddress(), freshAddress()];
    const n = await nonceOf(demo.address);
    const txs = [
      await sdk.signBatchSecp256k1(sdk.buildBatch({ chainId, nonce: n, gas: batchGas, ...fees, calls: [{ to: a, value: transferValue }, { to: b, value: transferValue }] }), demoKey),
      await demo.signTransaction({ type: "eip1559", chainId, nonce: Number(n + 1n), gas: plainGas, to: c, value: transferValue, ...fees }),
      await sdk.signBatchSecp256k1(sdk.buildBatch({ chainId, nonce: n + 2n, gas: batchGas, ...fees, calls: [{ to: a, value: transferValue }] }), demoKey),
    ];
    const kinds = ["0x76", "eip1559", "0x76"];
    let sent;
    try {
      sent = await client.sendBundle(txs, { declaredGas: [batchGas, plainGas, batchGas] });
    } catch (e) {
      const code = e.code !== undefined ? ` (${e.code})` : "";
      throw new Error(`newl1_sendBundle at ${gatewayUrl ? "the Gateway" : "the node"} failed${code}: ${e.message.split("\n")[0]}`);
    }
    log(`  submitted to ${sent.submissionPath} · bundle ${sent.bundleId ?? JSON.stringify(sent.raw)}`);
    for (const w of sent.warnings) log(`  warning: ${w.message}`);
    const t = await sdk.trackBundle(rpcUrl, txs, { timeoutMs: 90_000 });
    t.txs.forEach((x, i) => s.txs.push({ kind: kinds[i], hash: x.hash, status: x.status, block: x.blockNumber, index: x.index, gasUsed: null, explorerUrl: txUrl(x.hash) }));
    s.facts = { submittedTo: sent.submissionPath, bundleId: sent.bundleId, guarantee: sent.guarantee, contiguous: t.contiguous, mixedOutcome: t.mixedOutcome, expired: t.expired };
    for (const x of t.txs) log(`  ${x.hash} · ${x.status}${x.blockNumber !== null ? ` · block ${x.blockNumber} index ${x.index}` : ""}`);
    if (t.expired) fail(s, "some transactions never landed (bundles expire after 60 s)");
    else if (t.mixedOutcome || t.txs.some((x) => x.status !== "success")) fail(s, "not every transaction succeeded");
    else
      pass(
        s,
        t.contiguous
          ? `all 3 landed in block ${t.txs[0].blockNumber} at consecutive positions ${t.txs.map((x) => x.index).join(", ")}, in order`
          : `all 3 succeeded, but not at consecutive positions in one block (blocks ${t.txs.map((x) => x.blockNumber).join(", ")})`,
      );
  } catch (e) {
    fail(s, e.message.split("\n")[0]);
  }
}

finish(record.steps.every((s) => s.ok) ? 0 : 1, "done");

// ---------- report ----------
function report() {
  const L = [];
  L.push(`# Live demo: ${record.network}`, "");
  if (record.rehearsal) L.push("> **Rehearsal.** Not a public network: do not publish these results.", "");
  L.push(`Run ${record.startedAt} → ${record.finishedAt ?? "?"} with ${record.sdk}. Status: **${record.status}**${record.summary ? `, ${record.summary.passed}/${record.summary.total} steps passed` : ""}.`, "");
  L.push("| | |", "| --- | --- |");
  L.push(`| Chain ID | ${record.chainId} |`, `| Client | ${record.clientVersion ?? "unknown"} |`, `| Genesis | \`${record.genesisHash ?? "unknown"}\` |`);
  L.push(`| RPC | ${record.rpc} |`, `| Gateway | ${record.gateway ?? "none"} |`, `| Explorer | ${record.explorer ?? "none"} |`, `| Demo account | \`${record.demoAccount}\` |`, "");
  if (record.fundsNeeded) L.push(`The demo account needs funds: it holds ${fmt(BigInt(record.fundsNeeded.have))}, the demo needs about ${fmt(BigInt(record.fundsNeeded.needed))}. Fund \`${record.demoAccount}\` (New L1 has no faucet: bridge tBNB from BSC Testnet) and run again.`, "");
  for (const s of record.steps) {
    L.push(`## ${s.ok ? "✓" : "✗"} ${s.title}`, "", s.detail, "");
    if (s.txs.length) {
      L.push("| Kind | Hash | Status | Block | Index |", "| --- | --- | --- | --- | --- |");
      for (const t of s.txs) L.push(`| ${t.kind} | ${t.explorerUrl ? `[\`${t.hash.slice(0, 12)}…\`](${t.explorerUrl})` : `\`${t.hash}\``} | ${t.status} | ${t.block ?? "–"} | ${t.index ?? "–"} |`);
      L.push("");
    }
    L.push("```json", JSON.stringify(s.facts, null, 2), "```", "");
  }
  const ok = (id) => record.steps.find((s) => s.id === id)?.ok;
  if (ok("batch") && ok("bundle")) {
    const link = (id) => record.steps.find((s) => s.id === id)?.txs[0]?.explorerUrl ?? record.steps.find((s) => s.id === id)?.txs[0]?.hash;
    const b = record.steps.find((s) => s.id === "bundle");
    const net = record.network.replace(/^.*?(Devnet-\d+).*$/, "$1");
    const lines = [
      `AtomicKit is live on BNB Chain New L1 ${net}:`,
      "",
      `- 1 tx, 3 calls (0x76): ${link("batch")}`,
      ...(ok("sponsored") ? [`- empty account, fee paid by another key: ${link("sponsored")}`] : []),
      `- 3-tx ${b.facts.submittedTo === "gateway" ? "Gateway " : ""}bundle${b.facts.contiguous ? ", one block, in order" : ""}: ${link("bundle")}`,
      "",
      "github.com/atomickit-xyz/atomickit",
    ];
    const post = lines.join("\n");
    // X's count: every link is 23; code points outside its light ranges (like "•") count 2.
    const light = (cp) => cp <= 4351 || (cp >= 8192 && cp <= 8205) || (cp >= 8208 && cp <= 8223) || (cp >= 8242 && cp <= 8247);
    const xLen = [...post.replace(/(https?:\/\/\S+|github\.com\/\S+)/g, "x".repeat(23))].reduce((n, ch) => n + (light(ch.codePointAt(0)) ? 1 : 2), 0);
    L.push("## Demo post draft", "", `${xLen} of 280 characters as X counts them (links count 23). Check every link before posting.`, "", "```text", post, "```", "");
  }
  L.push("Raw record: `demo.json`. Console output: `transcript.txt`.", "");
  return L.join("\n");
}
