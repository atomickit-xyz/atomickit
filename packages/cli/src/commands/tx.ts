import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { bytesToHex, isAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  buildBatch,
  createNewL1Client,
  gasWithMargin,
  getAccessKey,
  pqAccessKey,
  rpcCall,
  signBatchSecp256k1,
  signBatchWithAccessKey,
  signBatchWithPqAccessKey,
  trackBundle,
  waitForReceipt,
  type BatchCall,
  type BatchTx,
} from "@atomickit/newl1-sdk";
import { loadKey } from "../keys.js";
import { BANNER, print, resolveProfile } from "../context.js";

/** Parse "to[:value[:data]]". Value in wei. */
export function parseCall(s: string): BatchCall {
  const [to, value, data] = s.split(":");
  if (!to || !isAddress(to)) throw new Error(`bad call "${s}": expected to[:valueWei[:0xdata]]`);
  if (value && !/^\d+$/.test(value)) throw new Error(`bad value in "${s}"`);
  if (data && !/^0x([0-9a-fA-F]{2})*$/.test(data)) throw new Error(`bad data in "${s}"`);
  return { to: to as Hex, ...(value ? { value: BigInt(value) } : {}), ...(data ? { data: data as Hex } : {}) };
}

/** AA surcharges from the New L1 docs (approximate). */
const SURCHARGE = { keychain: 3_000n, inlineKeyAuth: 27_000n };

interface SimResult {
  perCall: { to: string; ok: boolean; gas: bigint | null; error?: string }[];
  suggestedGas: bigint;
}

async function simulate(url: string, from: Hex, calls: BatchCall[], extra: bigint): Promise<SimResult> {
  const perCall: SimResult["perCall"] = [];
  let sum = 0n;
  for (const c of calls) {
    const req = { from, to: c.to, value: c.value ? `0x${c.value.toString(16)}` : "0x0", data: c.data ?? "0x" };
    try {
      await rpcCall(url, "eth_call", [req, "latest"]);
      const g = BigInt(await rpcCall<string>(url, "eth_estimateGas", [req]));
      perCall.push({ to: c.to!, ok: true, gas: g });
      sum += g > 21_000n ? g - 21_000n : 0n;
    } catch (e) {
      perCall.push({ to: c.to!, ok: false, gas: null, error: (e as Error).message });
    }
  }
  return { perCall, suggestedGas: gasWithMargin(21_000n + sum + extra, 15) };
}

export async function cmdSim(args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { from: { type: "string" }, call: { type: "string", multiple: true }, profile: { type: "string" }, rpc: { type: "string" }, registry: { type: "string" } } });
  if (!values.from || !isAddress(values.from)) throw new Error("sim needs --from 0x..");
  if (!values.call?.length) throw new Error("sim needs at least one --call to[:value[:data]]");
  const profile = await resolveProfile(values);
  const url = profile.rpcUrls[0];
  if (!url) throw new Error(`no RPC for ${profile.id}: pass --rpc`);
  const r = await simulate(url, values.from as Hex, values.call.map(parseCall), 0n);
  for (const c of r.perCall) print(`${c.ok ? "ok  " : "FAIL"} ${c.to}  ${c.ok ? `gas ${c.gas}` : c.error}`);
  print(`suggested 0x76 gas limit: ${r.suggestedGas} (estimate; New L1 charges the declared limit)`);
  return r.perCall.every((c) => c.ok) ? 0 : 1;
}

export async function cmdSend(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      key: { type: "string" },
      "access-key": { type: "string" },
      account: { type: "string" },
      call: { type: "string", multiple: true },
      gas: { type: "string" },
      profile: { type: "string" },
      rpc: { type: "string" },
      registry: { type: "string" },
      "valid-for": { type: "string" },
      "dry-run": { type: "boolean", default: false },
      wait: { type: "boolean", default: false },
    },
  });
  if (!values.call?.length) throw new Error("send needs at least one --call to[:value[:data]]");
  const calls = values.call.map(parseCall);
  const profile = await resolveProfile(values);
  const url = profile.rpcUrls[0];
  if (!url) throw new Error(`no RPC for ${profile.id}: pass --rpc`);

  let from: Hex;
  let sign: (tx: BatchTx) => Hex | Promise<Hex>;
  let extra = 0n;
  const cleanup: Uint8Array[] = [];
  if (values.key) {
    const k = await loadKey(values.key);
    if (k.scheme !== "secp256k1") throw new Error("--key must be a secp256k1 root key; use --access-key for access keys");
    cleanup.push(k.secret);
    const pk = bytesToHex(k.secret) as Hex;
    from = privateKeyToAccount(pk).address;
    sign = (tx) => signBatchSecp256k1(tx, pk);
  } else if (values["access-key"]) {
    if (!values.account || !isAddress(values.account)) throw new Error("--access-key needs --account 0x.. (the account it signs for)");
    const k = await loadKey(values["access-key"]);
    cleanup.push(k.secret);
    from = values.account as Hex;
    extra = SURCHARGE.keychain;
    if (k.scheme === "secp256k1") {
      const pk = bytesToHex(k.secret) as Hex;
      sign = (tx) => signBatchWithAccessKey(tx, from, pk);
    } else if (k.scheme === "slh-dsa-shake-128s") {
      process.stderr.write("warning: PQ access-key signing is an unverified candidate format\n");
      const key = pqAccessKey(k.secret);
      sign = (tx) => signBatchWithPqAccessKey(tx, from, key);
    } else throw new Error(`access key scheme ${k.scheme} is not supported for New L1 signing`);
  } else throw new Error("send needs --key <root keystore> or --access-key <keystore> --account 0x..");

  try {
    let gas: bigint;
    if (values.gas) gas = BigInt(values.gas);
    else {
      const sim = await simulate(url, from, calls, extra);
      const failed = sim.perCall.filter((c) => !c.ok);
      if (failed.length) throw new Error(`simulation failed: ${failed.map((f) => `${f.to}: ${f.error}`).join("; ")}`);
      gas = sim.suggestedGas;
    }
    const validBefore = values["valid-for"] ? Math.floor(Date.now() / 1000) + Number(values["valid-for"]) : undefined;

    if (values["dry-run"]) {
      const chainId = profile.chainId ?? Number.parseInt(await rpcCall<string>(url, "eth_chainId"), 16);
      const nonce = BigInt(await rpcCall<string>(url, "eth_getTransactionCount", [from, "latest"]));
      const gp = BigInt(await rpcCall<string>(url, "eth_gasPrice"));
      const tx = buildBatch({ chainId, nonce, calls, gas, maxPriorityFeePerGas: gp, maxFeePerGas: gp * 2n, ...(validBefore ? { validBefore } : {}) });
      const raw = await sign(tx);
      print(BANNER);
      print(`from ${from}  nonce ${nonce}  gas ${gas}  calls ${calls.length}  size ${(raw.length - 2) / 2} B`);
      print(raw);
      print("dry run: not sent");
      return 0;
    }

    const client = await createNewL1Client({ profile });
    const hash = await client.sendBatch(calls, { from, gas, sign, ...(validBefore ? { validBefore } : {}) });
    print(`sent ${hash}`);
    if (profile.explorerUrl) print(`${profile.explorerUrl.replace(/\/$/, "")}/tx/${hash}`);
    if (values.wait) {
      const r = await waitForReceipt(url, hash);
      print(`status ${r.status === "0x1" ? "success (all calls)" : "reverted (no call took effect)"}  block ${BigInt(r.blockNumber)}  gasUsed ${BigInt(r.gasUsed)}`);
      return r.status === "0x1" ? 0 : 1;
    }
    return 0;
  } finally {
    for (const s of cleanup) s.fill(0);
  }
}

export async function cmdBundle(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { profile: { type: "string" }, rpc: { type: "string" }, gateway: { type: "string" }, registry: { type: "string" }, track: { type: "boolean", default: false } },
  });
  const file = positionals[0];
  if (!file) throw new Error("usage: atomickit bundle <signed-txs.json>");
  const txs = JSON.parse(await readFile(file, "utf8")) as unknown;
  if (!Array.isArray(txs) || !txs.every((t) => typeof t === "string" && t.startsWith("0x"))) throw new Error("file must be a JSON array of 0x-prefixed signed txs");
  const profile = await resolveProfile(values);
  const client = await createNewL1Client({ profile });
  const res = await client.sendBundle(txs as Hex[]);
  print(`submitted via ${res.submissionPath} (${res.submittedTo}); guarantee: ${res.guarantee}`);
  print(`response: ${JSON.stringify(res.raw)}`);
  for (const w of res.warnings) print(`note: ${w.message}`);
  if (values.track) {
    const t = await trackBundle(client.rpcUrl!, txs as Hex[]);
    for (const x of t.txs) print(`${x.status.padEnd(8)} ${x.hash}${x.blockNumber !== null ? `  block ${x.blockNumber} index ${x.index}` : ""}`);
    print(`contiguous: ${t.contiguous}  mixed outcome: ${t.mixedOutcome}  expired: ${t.expired}`);
  }
  return 0;
}

export async function cmdKeys(args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { account: { type: "string" }, "key-id": { type: "string" }, profile: { type: "string" }, rpc: { type: "string" }, registry: { type: "string" }, json: { type: "boolean", default: false } } });
  if (!values.account || !isAddress(values.account) || !values["key-id"] || !isAddress(values["key-id"])) throw new Error("keys needs --account 0x.. --key-id 0x..");
  const profile = await resolveProfile(values);
  const url = profile.rpcUrls[0];
  if (!url) throw new Error(`no RPC for ${profile.id}: pass --rpc`);
  const k = await getAccessKey(url, values.account as Hex, values["key-id"] as Hex);
  if (values.json) print(JSON.stringify(k, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  else if (!k.registered) print("not registered");
  else
    print(
      `${k.sigType}${k.isAdmin ? " admin" : ""}${k.isRevoked ? " REVOKED" : ""}  expiry ${k.expiry === 0n || k.expiry === 0xffffffffffffffffn ? "never" : new Date(Number(k.expiry) * 1000).toISOString()}  scoped ${k.scoped}  spend ${k.spent}/${k.spendLimit} per ${k.spendPeriod}s`,
    );
  return 0;
}
