import { describe, expect, it } from "vitest";
import {
  PQ_TABLE, pqKeygen, pqSign, pqVerify, deriveSchemeSeed, encodePrecompileInput,
  checkBatch, checkBundle, checkDeclaredGas, gasWithMargin, mldsa44Signer, secp256k1Signer,
  newl1PqSigner, UnsupportedSchemeError, assertSafeToSign, probeNetwork, networks, createNewL1Client,
} from "../src/index.js";

const seed = new Uint8Array(32).fill(1);
const digest = new Uint8Array(32).fill(9);

describe("pq", () => {
  for (const scheme of ["ml-dsa-44", "slh-dsa-sha2-128s"] as const) {
    it(`${scheme} sizes match BEP-736 and sign/verify round-trips`, () => {
      const kp = pqKeygen(scheme, seed);
      expect(kp.publicKey.length).toBe(PQ_TABLE[scheme].publicKey);
      expect(kp.secretKey.length).toBe(PQ_TABLE[scheme].secretKey);
      const sig = pqSign(scheme, kp.secretKey, digest);
      expect(sig.length).toBe(PQ_TABLE[scheme].signature);
      expect(pqVerify(scheme, kp.publicKey, digest, sig)).toBe(true);
      const bad = digest.slice(); bad[0] ^= 1;
      expect(pqVerify(scheme, kp.publicKey, bad, sig)).toBe(false);
    });
  }
  it("derives keys deterministically from the master seed", () => {
    expect(pqKeygen("ml-dsa-44", seed).publicKey).toEqual(pqKeygen("ml-dsa-44", seed).publicKey);
    expect(deriveSchemeSeed(seed, "ml-dsa-44")).not.toEqual(deriveSchemeSeed(seed, "slh-dsa-sha2-128s").slice(0, 32));
    expect(() => deriveSchemeSeed(new Uint8Array(31), "ml-dsa-44")).toThrow();
  });
  it("encodes BEP-736 precompile input as pk || msg || sig", () => {
    const out = encodePrecompileInput(new Uint8Array([1, 2]), digest, new Uint8Array([3]));
    expect(out.length).toBe(2 + 32 + 1);
    expect(out[0]).toBe(1); expect(out[2]).toBe(9); expect(out[34]).toBe(3);
    expect(() => encodePrecompileInput(new Uint8Array(1), new Uint8Array(31), new Uint8Array(1))).toThrow();
  });
});

describe("signers", () => {
  it("ml-dsa-44 signer signs digests", async () => {
    const s = mldsa44Signer(seed);
    const sig = await s.signDigest(digest);
    expect(s.verify(digest, sig)).toBe(true);
  });
  it("secp256k1 signer returns 65-byte sigs and an address", async () => {
    const s = secp256k1Signer(("0x" + "11".repeat(32)) as `0x${string}`);
    expect((await s.signDigest(digest)).length).toBe(65);
    expect(s.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });
  it("New L1 native PQ signer is a stub until the format is published", () => {
    expect(() => newl1PqSigner(seed)).toThrow(UnsupportedSchemeError);
  });
});

describe("limits", () => {
  it("checks 0x76 batches", () => {
    expect(checkBatch([])[0]?.code).toBe("BATCH_EMPTY");
    expect(checkBatch(Array(65).fill({ to: "0x1" })).map((i) => i.code)).toContain("BATCH_TOO_MANY_CALLS");
    expect(checkBatch([{ to: "0x1" }, { to: null }]).map((i) => i.code)).toContain("BATCH_CREATE_NOT_FIRST");
    expect(checkBatch([{ to: null }, { to: "0x1" }])).toEqual([]);
    expect(checkBatch([{ to: "0x1" }], { gas: 16_777_217n })[0]?.code).toBe("BATCH_GAS_CAP");
  });
  it("checks Gateway bundles and always warns about semantics", () => {
    expect(checkBundle(Array(33).fill("0x00")).map((i) => i.code)).toContain("BUNDLE_TOO_MANY_TXS");
    expect(checkBundle(["0x" + "00".repeat(255 * 1024)]).map((i) => i.code)).toContain("BUNDLE_TOO_LARGE");
    expect(checkBundle(["0x00"], { declaredGas: [3_000_000n, 3_000_000n] }).map((i) => i.code)).toContain("BUNDLE_GAS");
    const ok = checkBundle(["0x00"]);
    expect(ok.every((i) => i.severity === "warning")).toBe(true);
  });
  it("warns when declared gas overpays", () => {
    expect(checkDeclaredGas(100_000n, 200_000n)[0]?.code).toBe("GAS_OVERPAY");
    expect(checkDeclaredGas(100_000n, 90_000n)[0]?.code).toBe("GAS_BELOW_ESTIMATE");
    expect(checkDeclaredGas(100_000n, gasWithMargin(100_000n))).toEqual([]);
  });
});

// Devnet-3 as it was before its values were published; the built-in gets filled on day one.
const unfilled = { ...networks.newl1Devnet3, chainId: null, rpcUrls: [], genesisHash: null };

describe("probe and client", () => {
  it("fails doctor when a profile has no RPC yet", async () => {
    const r = await probeNetwork(unfilled);
    expect(r.ok).toBe(false);
    expect(() => assertSafeToSign(r, unfilled)).toThrow();
  });
  it("sendBatch refuses to sign when the network is not verified", async () => {
    const c = await createNewL1Client({ profile: unfilled });
    await expect(c.sendBatch([{ to: "0x0000000000000000000000000000000000000001" }], { from: "0x0000000000000000000000000000000000000002", gas: 1n, sign: () => "0x" })).rejects.toThrow(/refusing to sign/);
  });
});
