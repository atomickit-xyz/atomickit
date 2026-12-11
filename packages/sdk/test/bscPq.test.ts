import { describe, expect, it } from "vitest";
import { keccak256, type Hex } from "viem";
import { getUserOperationHash } from "viem/account-abstraction";
import { bscPqOwner, signUserOperationPq, verifyPqUserOpSignature, pqUserOpSignatureBytes, bscUserOpHash, BSC_PQ_ALGORITHM_ID, verifyViaPrecompile, networks } from "../src/index.js";
import { mockRpc } from "./mockRpc.js";

const seed = new Uint8Array(32).fill(9);
const entryPoint = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108" as Hex; // EntryPoint v0.8 canonical address
const userOp = {
  sender: "0x1111111111111111111111111111111111111111" as Hex,
  nonce: 0n,
  callData: "0x" as Hex,
  callGasLimit: 100_000n,
  verificationGasLimit: 490_000n,
  preVerificationGas: 500_000n,
  maxFeePerGas: 1_000_000_000n,
  maxPriorityFeePerGas: 1_000_000_000n,
  signature: "0x" as Hex,
};

describe("BSC ERC-4337 PQ helper (demo-compatible)", () => {
  for (const scheme of ["ml-dsa-44", "slh-dsa-sha2-128s"] as const) {
    it(`${scheme}: owner hash, signature layout and local verification match PQAccount._verify`, async () => {
      const owner = bscPqOwner(scheme, seed);
      expect(owner.algorithmId).toBe(BSC_PQ_ALGORITHM_ID[scheme]);
      expect(owner.ownerKeyHash).toBe(keccak256(owner.publicKey));
      const { hash, userOperation } = await signUserOperationPq(userOp, { owner, entryPointAddress: entryPoint, chainId: 97 });
      expect(hash).toBe(getUserOperationHash({ userOperation: userOp, entryPointAddress: entryPoint, entryPointVersion: "0.8", chainId: 97 }));
      expect((userOperation.signature.length - 2) / 2).toBe(pqUserOpSignatureBytes(scheme));
      expect(userOperation.signature.startsWith(owner.publicKey)).toBe(true);
      expect(verifyPqUserOpSignature(scheme, userOperation.signature, hash, owner.ownerKeyHash)).toBe(true);
      // wrong owner hash, wrong hash, wrong length all fail like the contract
      expect(verifyPqUserOpSignature(scheme, userOperation.signature, hash, keccak256("0x01"))).toBe(false);
      expect(verifyPqUserOpSignature(scheme, userOperation.signature, bscUserOpHash({ ...userOp, nonce: 1n }, entryPoint, 97), owner.ownerKeyHash)).toBe(false);
      expect(verifyPqUserOpSignature(scheme, `${userOperation.signature}00` as Hex, hash, owner.ownerKeyHash)).toBe(false);
    });
  }

  it("hash changes with chain and EntryPoint (replay protection)", () => {
    expect(bscUserOpHash(userOp, entryPoint, 97)).not.toBe(bscUserOpHash(userOp, entryPoint, 56));
  });

  it("verifyViaPrecompile tries configured addresses and accepts a 32-byte 1", async () => {
    const m = await mockRpc({ eth_call: ([req]) => ({ result: (req as { to: string }).to.endsWith("72") ? "0x" + "0".repeat(63) + "1" : "0x" }) });
    const owner = bscPqOwner("slh-dsa-sha2-128s", seed);
    const { hash, userOperation } = await signUserOperationPq(userOp, { owner, entryPointAddress: entryPoint, chainId: 97 });
    expect(await verifyViaPrecompile(networks.bscTestnet, "slh-dsa-sha2-128s", userOperation.signature, hash, { rpcUrl: m.url })).toBe(true);
    expect(await verifyViaPrecompile(networks.bscTestnet, "ml-dsa-44", userOperation.signature, hash, { rpcUrl: m.url })).toBe(false);
    m.close();
  });
});
