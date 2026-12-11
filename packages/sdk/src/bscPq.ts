/**
 * BSC ERC-4337 post-quantum account helper, compatible with bnb-chain/erc4337-pqc-wallet-demo
 * (PQAccount.sol, EntryPoint v0.8, Dec 11 2026). Ported, not forked:
 *  - owner = keccak256(publicKey), algorithm id 0 = ML-DSA-44, 1 = SLH-DSA-SHA2-128s;
 *  - UserOperation signature = publicKey || signature over the 32-byte userOpHash
 *    (pure FIPS 204/205, empty context; matches the demo's @noble/post-quantum 0.6.1 calls);
 *  - the account verifies through the BEP-736 precompile (address from the profile, never hardcoded).
 */
import { concatHex, keccak256, hexToBytes, bytesToHex, type Hex } from "viem";
import { getUserOperationHash, type UserOperation } from "viem/account-abstraction";
import type { NetworkProfile } from "@onchain-nomad/newl1-profiles";
import { PQ_TABLE, encodePrecompileInput, pqKeygen, pqSign, pqVerify } from "./pq.js";
import { rpcCall } from "./rpc.js";

export type BscPqScheme = "ml-dsa-44" | "slh-dsa-sha2-128s";
export const BSC_PQ_ALGORITHM_ID: Record<BscPqScheme, number> = { "ml-dsa-44": 0, "slh-dsa-sha2-128s": 1 };

export interface BscPqOwner {
  scheme: BscPqScheme;
  algorithmId: number;
  publicKey: Hex;
  /** Constructor argument for PQAccount / PQAccountFactory. */
  ownerKeyHash: Hex;
  /** publicKey || signature, ready for userOp.signature. */
  signUserOpHash(userOpHash: Hex): Hex;
}

export function bscPqOwner(scheme: BscPqScheme, masterSeed: Uint8Array): BscPqOwner {
  const kp = pqKeygen(scheme, masterSeed);
  const publicKey = bytesToHex(kp.publicKey);
  return {
    scheme,
    algorithmId: BSC_PQ_ALGORITHM_ID[scheme],
    publicKey,
    ownerKeyHash: keccak256(publicKey),
    signUserOpHash(userOpHash) {
      return concatHex([publicKey, bytesToHex(pqSign(scheme, kp.secretKey, hexToBytes(userOpHash)))]);
    },
  };
}

/** EntryPoint v0.8 userOpHash (EIP-712), computed locally. */
export function bscUserOpHash(userOperation: UserOperation<"0.8">, entryPointAddress: Hex, chainId: number): Hex {
  return getUserOperationHash({ userOperation, entryPointAddress, entryPointVersion: "0.8", chainId });
}

export async function signUserOperationPq(
  userOperation: UserOperation<"0.8">,
  o: { owner: BscPqOwner; entryPointAddress: Hex; chainId: number },
): Promise<{ hash: Hex; userOperation: UserOperation<"0.8"> }> {
  const hash = bscUserOpHash({ ...userOperation, signature: "0x" }, o.entryPointAddress, o.chainId);
  return { hash, userOperation: { ...userOperation, signature: o.owner.signUserOpHash(hash) } };
}

/** Same checks as PQAccount._verify, done locally: length, owner hash, signature. */
export function verifyPqUserOpSignature(scheme: BscPqScheme, signature: Hex, userOpHash: Hex, ownerKeyHash: Hex): boolean {
  const pkLen = PQ_TABLE[scheme].publicKey;
  const sigLen = PQ_TABLE[scheme].signature;
  const bytes = hexToBytes(signature);
  if (bytes.length !== pkLen + sigLen) return false;
  const pk = bytes.subarray(0, pkLen);
  if (keccak256(pk) !== ownerKeyHash) return false;
  return pqVerify(scheme, pk, hexToBytes(userOpHash), bytes.subarray(pkLen));
}

/** Ask the chain's BEP-736 precompile to verify (eth_call). Address comes from the profile. */
export async function verifyViaPrecompile(profile: NetworkProfile, scheme: BscPqScheme, signature: Hex, userOpHash: Hex, opts: { rpcUrl?: string; address?: Hex } = {}): Promise<boolean> {
  const url = opts.rpcUrl ?? profile.rpcUrls[0];
  if (!url) throw new Error(`no RPC for ${profile.id}`);
  const candidates = opts.address ? [opts.address] : ((scheme === "ml-dsa-44" ? profile.pqPrecompiles?.mldsa44 : profile.pqPrecompiles?.slhdsaSha2_128s) ?? []);
  if (!candidates.length) throw new Error(`${profile.id} has no ${scheme} precompile configured`);
  const pkLen = PQ_TABLE[scheme].publicKey;
  const bytes = hexToBytes(signature);
  const input = bytesToHex(encodePrecompileInput(bytes.subarray(0, pkLen), hexToBytes(userOpHash), bytes.subarray(pkLen)));
  for (const to of candidates) {
    try {
      const out = await rpcCall<string>(url, "eth_call", [{ to, data: input }, "latest"]);
      if (/^0x0*1$/.test(out)) return true;
    } catch {
      /* try next */
    }
  }
  return false;
}

/**
 * UserOperation size budget. SLH-DSA signatures (7,888 B with the key) exceed some bundlers'
 * default limits; check before sending.
 */
export function pqUserOpSignatureBytes(scheme: BscPqScheme): number {
  return PQ_TABLE[scheme].publicKey + PQ_TABLE[scheme].signature;
}
