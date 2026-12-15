#!/usr/bin/env node
// A tiny in-memory New L1 node for rehearsing `pnpm live-demo` and for the smoke test. It is NOT a
// model of New L1's rules: it decodes EIP-1559 and 0x76 transactions with the SDK's own codec,
// recovers the sender (and sponsor), checks nonces and balances, moves value, and "mines" every
// submission into its own block at once. A Gateway bundle lands in one block at consecutive indexes.
//
//   node scripts/mock-newl1.mjs [--port 18545] [--chain-id 7777] [--no-bundle] [--fund 0xaddr=wei]...
//
// Extra method for rehearsals: mock_fund [address, weiHex] (the stand-in for a faucet).
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  options: {
    port: { type: "string", default: "18545" },
    "chain-id": { type: "string", default: "7777" },
    "no-bundle": { type: "boolean", default: false },
    fund: { type: "string", multiple: true, default: [] },
  },
});
const sdk = await import(pathToFileURL(join(root, "packages/sdk/dist/index.js")).href);
const viemPath = createRequire(join(root, "packages/sdk/package.json")).resolve("viem");
const viem = await import(pathToFileURL(viemPath).href);

const chainId = Number(values["chain-id"]);
const GAS_PRICE = 1_000_000_000n;
const GENESIS = viem.keccak256(viem.toHex(`atomickit-mock-${chainId}`));
const balances = new Map();
const nonces = new Map();
const receipts = new Map();
let blockNumber = 0;

const k = (a) => a.toLowerCase();
const bal = (a) => balances.get(k(a)) ?? 0n;
const credit = (a, v) => balances.set(k(a), bal(a) + v);
for (const f of values.fund) {
  const [a, w] = f.split("=");
  credit(a, BigInt(w));
}

class RpcFail extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Decode, recover and check one raw transaction without changing state. Returns an apply() closure.
async function prepare(raw, pending) {
  const nonceOf = (a) => (pending.nonces.get(k(a)) ?? nonces.get(k(a)) ?? 0n);
  const balOf = (a) => (pending.balances.get(k(a)) ?? bal(a));
  let from, payer, nonce, gas, price, transfers, type;
  if (raw.toLowerCase().startsWith("0x76")) {
    let tx;
    try {
      tx = sdk.parseBatch(raw);
    } catch (e) {
      throw new RpcFail(-32602, `invalid params: decode_2718 failed: ${e.message}`);
    }
    if (tx.signature?.length !== 132) throw new RpcFail(-32602, "invalid params: decode_2718 failed: invalid NewL1 signature kind");
    from = await viem.recoverAddress({ hash: sdk.batchSignPayload(tx), signature: tx.signature });
    payer = from;
    if (tx.sponsored) {
      if (!tx.feePayerSignature) throw new RpcFail(-32000, "invalid AA transaction: missing fee payer signature");
      payer = await viem.recoverAddress({ hash: sdk.feePayerSignPayload(tx, from), signature: tx.feePayerSignature });
      if (k(payer) === k(from)) throw new RpcFail(-32000, "self-sponsored fee payer");
    }
    if (tx.chainId !== chainId) throw new RpcFail(-32000, `invalid chain id ${tx.chainId}`);
    ({ nonce, gas } = tx);
    price = tx.maxFeePerGas < GAS_PRICE ? tx.maxFeePerGas : GAS_PRICE;
    transfers = tx.calls.map((c) => [c.to, c.value ?? 0n]);
    type = "0x76";
  } else {
    const tx = viem.parseTransaction(raw);
    if (tx.type !== "eip1559") throw new RpcFail(-32602, `mock only takes eip1559 and 0x76, got ${tx.type}`);
    if (tx.chainId !== chainId) throw new RpcFail(-32000, `invalid chain id ${tx.chainId}`);
    from = await viem.recoverTransactionAddress({ serializedTransaction: raw });
    payer = from;
    nonce = BigInt(tx.nonce);
    gas = tx.gas;
    price = tx.maxFeePerGas < GAS_PRICE ? tx.maxFeePerGas : GAS_PRICE;
    transfers = [[tx.to, tx.value ?? 0n]];
    type = "0x2";
  }
  if (price < GAS_PRICE) throw new RpcFail(-32000, "max fee per gas less than block base fee");
  const expected = nonceOf(from);
  if (nonce < expected) throw new RpcFail(-32000, "nonce too low");
  if (nonce > expected) throw new RpcFail(-32000, `nonce too high: expected ${expected}, got ${nonce}`);
  const fee = gas * price; // New L1 charges the declared limit
  const value = transfers.reduce((s, [, v]) => s + v, 0n);
  const need = k(payer) === k(from) ? fee + value : value;
  if (balOf(from) < need) throw new RpcFail(-32000, `insufficient funds for gas * price + value: insufficient effective balance: available ${balOf(from)} < needed ${need}`);
  if (k(payer) !== k(from) && balOf(payer) < fee) throw new RpcFail(-32000, `insufficient funds for gas * price + value: fee payer available ${balOf(payer)} < needed ${fee}`);
  // Stage the effects so a bundle's later txs see the earlier ones.
  pending.nonces.set(k(from), nonce + 1n);
  pending.balances.set(k(from), balOf(from) - need);
  if (k(payer) !== k(from)) pending.balances.set(k(payer), balOf(payer) - fee);
  for (const [to, v] of transfers) if (to) pending.balances.set(k(to), balOf(to) + v);
  const hash = sdk.rawTxHash(raw); // like the node: 0x76 hashes with v = 27/28
  return { hash, from, payer, gas, price, type, to: transfers[0]?.[0] ?? null };
}

function commit(pending, prepared) {
  blockNumber++;
  for (const [a, n] of pending.nonces) nonces.set(a, n);
  for (const [a, b] of pending.balances) balances.set(a, b);
  prepared.forEach((p, i) =>
    receipts.set(p.hash, {
      transactionHash: p.hash,
      status: "0x1",
      blockNumber: viem.toHex(blockNumber),
      blockHash: viem.keccak256(viem.toHex(`block-${blockNumber}`)),
      transactionIndex: viem.toHex(i),
      gasUsed: viem.toHex(p.gas),
      effectiveGasPrice: viem.toHex(p.price),
      from: p.from,
      to: p.to,
      type: p.type,
      logs: [],
    }),
  );
}

const fresh = () => ({ nonces: new Map(), balances: new Map() });

const methods = {
  eth_chainId: () => viem.toHex(chainId),
  net_version: () => String(chainId),
  web3_clientVersion: () => "newl1/mock-0.0.1 (atomickit rehearsal node)",
  eth_blockNumber: () => viem.toHex(blockNumber),
  eth_gasPrice: () => viem.toHex(GAS_PRICE),
  eth_maxPriorityFeePerGas: () => "0x0",
  eth_getBalance: ([a]) => viem.toHex(bal(a)),
  eth_getTransactionCount: ([a]) => viem.toHex(nonces.get(k(a)) ?? 0n),
  eth_getCode: () => "0x",
  eth_call: () => "0x",
  eth_estimateGas: () => viem.toHex(21_000),
  eth_getBlockByNumber: ([tag]) => {
    const n = tag === "latest" || tag === "pending" ? blockNumber : Number(BigInt(tag));
    if (n > blockNumber) return null;
    return { number: viem.toHex(n), hash: n === 0 ? GENESIS : viem.keccak256(viem.toHex(`block-${n}`)), timestamp: viem.toHex(Math.floor(Date.now() / 1000)), baseFeePerGas: viem.toHex(GAS_PRICE), transactions: [] };
  },
  eth_getTransactionReceipt: ([h]) => receipts.get(h) ?? null,
  eth_sendRawTransaction: async ([raw]) => {
    if (typeof raw !== "string") throw new RpcFail(-32602, "invalid params");
    const pending = fresh();
    const p = await prepare(raw, pending);
    commit(pending, [p]);
    return p.hash;
  },
  newl1_sendBundle: async (params) => {
    if (values["no-bundle"]) throw new RpcFail(-32601, "Method not found");
    const txs = params?.[0]?.transactions;
    if (!Array.isArray(txs) || txs.length === 0) throw new RpcFail(-32602, "invalid params: expected [{ transactions }]");
    const pending = fresh();
    const prepared = [];
    for (const raw of txs) prepared.push(await prepare(raw, pending));
    commit(pending, prepared);
    return { bundleHash: viem.keccak256(viem.concatHex(prepared.map((p) => p.hash))) };
  },
  newl1_getKey: () => null,
  mock_fund: ([a, w]) => {
    credit(a, BigInt(w));
    return viem.toHex(bal(a));
  },
};

const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    let id = null;
    let out;
    try {
      const msg = JSON.parse(body);
      id = msg.id ?? null;
      const fn = methods[msg.method];
      if (!fn) throw new RpcFail(-32601, "Method not found");
      out = { jsonrpc: "2.0", id, result: await fn(msg.params ?? []) };
    } catch (e) {
      out = { jsonrpc: "2.0", id, error: { code: e.code ?? -32603, message: e.message } };
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(out));
  });
});
server.listen(Number(values.port), "127.0.0.1", () => process.stderr.write(`mock New L1 node: chain ${chainId} on http://127.0.0.1:${values.port}\n`));
