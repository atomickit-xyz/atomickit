// Decoder-guided discovery of the New L1 0x76 layout.
// Sends candidate encodings from a fresh, EMPTY key and prints each node error.
// "insufficient funds" (or a sender-related error) means the node decoded the tx.
// Usage (from repo root): pnpm exec node packages/sdk/scripts/discover-0x76.mjs <rpc-url>
// Stage 1 of the Dec 11, 2026 discovery (outer layout + signature form). See docs/reference/0x76-format.md.
import { toRlp, keccak256, concatHex, numberToHex, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount, sign as viemSign } from "viem/accounts";

const rpc = process.argv[2];
let id = 1;
async function call(method, params = []) {
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: id++, method, params }) });
  const j = await r.json();
  return j.error ? { error: `${j.error.code}: ${j.error.message}` } : { result: j.result };
}
const q = (n) => (n === 0n || n === 0 ? "0x" : numberToHex(n));
const chainId = BigInt((await call("eth_chainId")).result);
const gasPrice = BigInt((await call("eth_gasPrice")).result ?? "0x3b9aca00");
const pk = generatePrivateKey();
const me = privateKeyToAccount(pk).address;
const target = "0x000000000000000000000000000000000000dead";
console.log(`chain ${chainId} sender ${me}`);

async function sign(hash) {
  const o = await viemSign({ hash, privateKey: pk, to: "object" });
  return { v: o.yParity, r: o.r, s: o.s };
}

const calls = [[target, "0x", "0x"]];
// Body per docs table order.
const body = (o = {}) => {
  const f = [q(chainId), "0x" /*nonce_key*/, "0x" /*nonce*/, q(gasPrice), q(gasPrice * 2n), q(100000n), o.calls ?? calls, [] /*access_list*/];
  if (o.validAsList) f.push([]);
  else f.push("0x", "0x"); // valid_after, valid_before
  f.push(o.keyAuth ?? "0x"); // key_authorization
  f.push(o.feePayer ?? "0x"); // fee_payer_signature
  if (o.tokenFee !== undefined) f.push(o.tokenFee);
  return f;
};

const variants = [];
for (const tokenFee of [undefined, "0x", []])
  for (const keyAuth of ["0x", []])
    for (const feePayer of ["0x", []])
      for (const sigForm of ["bytes65", "vrs", "bytes65-typed", "list-vrs"])
        variants.push({ tokenFee, keyAuth, feePayer, sigForm });

const seen = new Map();
for (const v of variants) {
  const b = body(v);
  const hash = keccak256(concatHex(["0x76", toRlp(b)]));
  const { v: yp, r, s } = await sign(hash);
  let fields;
  const rs = concatHex([r, s, toHex(yp, { size: 1 })]);
  if (v.sigForm === "bytes65") fields = [...b, rs];
  else if (v.sigForm === "bytes65-typed") fields = [...b, concatHex(["0x00", rs])];
  else if (v.sigForm === "vrs") fields = [...b, q(yp), r, s];
  else fields = [...b, [q(yp), r, s]];
  const raw = concatHex(["0x76", toRlp(fields)]);
  const res = await call("eth_sendRawTransaction", [raw]);
  const msg = res.error ?? `ACCEPTED ${res.result}`;
  const label = `tokenFee=${JSON.stringify(v.tokenFee)} keyAuth=${JSON.stringify(v.keyAuth)} feePayer=${JSON.stringify(v.feePayer)} sig=${v.sigForm}`;
  console.log(`${label}\n    -> ${msg}`);
  if (!seen.has(msg)) seen.set(msg, label);
}
console.log("\nDistinct responses:");
for (const [m, l] of seen) console.log(`  ${m}\n      first: ${l}`);
