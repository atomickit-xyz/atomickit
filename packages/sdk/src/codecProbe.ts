import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { rpcCall, RpcError } from "./rpc.js";
import { buildBatch, signBatchSecp256k1, signBatchWithAccessKey, signFeePayer, signKeyAuthorization } from "./tx0x76.js";
import { pqAccessKey, buildPqKeyAuthorization, signBatchWithPqAccessKey } from "./pqAccount.js";

export type ProbeVerdict = "hash-confirmed" | "decoded" | "not-supported" | "format-rejected" | "signature-rejected" | "unknown";
export type ProbeVariant = "root-secp256k1" | "access-key-secp256k1" | "self-sponsored" | "inline-key-grant" | "pq-access-key";

export interface CodecProbeResult {
  variant: ProbeVariant;
  verdict: ProbeVerdict;
  sender: Hex;
  nodeMessage: string;
  explanation: string;
}

const FUNDS_RE = /insufficient|balance|funds|cannot afford/i;
const KEY_INACTIVE_RE = /signing key is not active|key not (found|active)|unknown key/i;
const FORMAT_RE = /decode|rlp|unexpected|input too short|overflow|trailing|unsupported|malformed/i;
const SIG_RE = /signature|keychain|authorization|recover|shape is not executable/i;

export function classifyProbe(variant: ProbeVariant, sender: Hex, msg: string, sent: boolean): CodecProbeResult {
  const r = (verdict: ProbeVerdict, explanation: string) => ({ variant, verdict, sender, nodeMessage: msg, explanation });
  if (sent) return r("decoded", "Node accepted the tx into the pool.");
  if (/self-sponsored/i.test(msg))
    return r("hash-confirmed", "Node recovered the same address from the account hash and the sponsor hash: both signing hashes are correct.");
  if (FUNDS_RE.test(msg)) return r("decoded", "Node decoded the tx and checked the sender's balance.");
  if (KEY_INACTIVE_RE.test(msg)) return r("decoded", "Node decoded the keychain signature and looked up the access key (expected: the key is not registered).");
  if (/shape is not executable/i.test(msg))
    return r("not-supported", "Node rejects this transaction shape before checking signatures. Devnet-2 and Devnet-3 refuse every inline key grant this way, whatever its contents.");
  if (/invalid NewL1 signature/i.test(msg)) return r("signature-rejected", "Node parsed the tx but does not accept this signature encoding (expected while New L1's post-quantum format is unpublished).");
  if (FORMAT_RE.test(msg)) return r("format-rejected", "Node could not decode the tx: the 0x76 layout changed. Re-run packages/sdk/scripts/discover-0x76.mjs.");
  if (SIG_RE.test(msg)) return r("signature-rejected", "Node decoded the tx but rejected the signature or key authorization.");
  return r("unknown", "Unrecognized response. Read nodeMessage and update the classifier.");
}

/**
 * Check a node against our 0x76 codec without funds: every tx comes from a fresh,
 * empty key, so nothing can execute. "decoded" means the node understood the bytes.
 */
export async function probeCodec(rpcUrl: string): Promise<CodecProbeResult[]> {
  const chainId = Number.parseInt(await rpcCall<string>(rpcUrl, "eth_chainId"), 16);
  let gasPrice = 1_000_000_000n;
  try {
    gasPrice = BigInt(await rpcCall<string>(rpcUrl, "eth_gasPrice"));
  } catch {
    /* keep default */
  }
  const pk = generatePrivateKey();
  const sender = privateKeyToAccount(pk).address;
  const target = "0x000000000000000000000000000000000000dEaD" as Hex;
  const fees = { maxFeePerGas: gasPrice * 2n, maxPriorityFeePerGas: gasPrice };

  const send = async (variant: ProbeVariant, raw: Hex) => {
    try {
      const hash = await rpcCall<string>(rpcUrl, "eth_sendRawTransaction", [raw]);
      return classifyProbe(variant, sender, `tx hash ${hash}`, true);
    } catch (e) {
      const msg = e instanceof RpcError ? `${e.code}: ${e.message}` : (e as Error).message;
      return classifyProbe(variant, sender, msg, false);
    }
  };

  const results: CodecProbeResult[] = [];
  const tx1 = buildBatch({ chainId, nonce: 0n, gas: 100_000n, ...fees, calls: [{ to: target }, { to: target, data: "0x" }] });
  results.push(await send("root-secp256k1", await signBatchSecp256k1(tx1, pk)));
  results.push(await send("access-key-secp256k1", await signBatchWithAccessKey(tx1, sender, generatePrivateKey())));

  // Same key as sender and sponsor: a node that recovers both correctly answers "self-sponsored".
  const txS = await signFeePayer(buildBatch({ chainId, nonce: 0n, gas: 100_000n, ...fees, calls: [{ to: target }], sponsored: true }), sender, pk);
  results.push(await send("self-sponsored", await signBatchSecp256k1(txS, pk)));

  // Inline grant of a new secp256k1 access key, used in the same tx (keychain-signed by that key).
  const grantKey = generatePrivateKey();
  const grant = await signKeyAuthorization({ chainId, keyType: 0, keyId: privateKeyToAccount(grantKey).address, account: sender }, pk);
  const txG = buildBatch({ chainId, nonce: 0n, gas: 300_000n, ...fees, calls: [{ to: target }], keyAuthorization: grant });
  results.push(await send("inline-key-grant", await signBatchWithAccessKey(txG, sender, grantKey)));

  const key = pqAccessKey(crypto.getRandomValues(new Uint8Array(32)));
  const keyAuthorization = await buildPqKeyAuthorization({ chainId, account: sender, key, rootPrivateKey: pk });
  const tx2 = buildBatch({ chainId, nonce: 0n, gas: 500_000n, ...fees, calls: [{ to: target }], keyAuthorization });
  results.push(await send("pq-access-key", signBatchWithPqAccessKey(tx2, sender, key)));
  return results;
}
