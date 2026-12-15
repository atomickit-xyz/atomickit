import { describe, expect, it } from "vitest";
import { fromRlp, recoverAddress, keccak256, concatHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { SlhDsaShake128s } from "ox";
import {
  buildBatch, signBatchSecp256k1, signBatchWithAccessKey, parseBatch, batchSignPayload, batchAccessKeySignPayload,
  BatchValidationError, CODEC_STATUS, signKeyAuthorization, keyAuthorizationHash, signFeePayer, feePayerSignPayload,
  pqAccessKey, buildPqKeyAuthorization, signBatchWithPqAccessKey, verifyPqBatchSignature,
} from "../src/index.js";

const pk = ("0x" + "11".repeat(32)) as Hex;
const ak = ("0x" + "22".repeat(32)) as Hex;
const account = privateKeyToAccount(pk).address;
const akAddr = privateKeyToAccount(ak).address;
const A = ("0x" + "aa".repeat(20)) as Hex;
const B = ("0x" + "bb".repeat(20)) as Hex;
const base = { chainId: 1105, nonce: 0n, gas: 100_000n, maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n };

describe("0x76 codec (layout confirmed on Devnet-2)", () => {
  it("is labelled with its evidence level", () => expect(CODEC_STATUS).toBe("confirmed-devnet-2"));

  it("encodes 0x76 || rlp of 14 fields in the discovered order", async () => {
    const raw = await signBatchSecp256k1(buildBatch({ ...base, calls: [{ to: A, data: "0x1234" }] }), pk);
    expect(raw.startsWith("0x76")).toBe(true);
    const f = fromRlp(`0x${raw.slice(4)}`) as unknown[];
    expect(f).toHaveLength(14);
    expect(f[0]).toBe("0x0451"); // chain_id 1105
    expect(f[1]).toBe("0x"); // nonce_key = 0
    expect(f[5]).toBe("0x0186a0"); // gas_limit 100000
    expect(f[6]).toEqual([[A, "0x", "0x1234"]]); // calls [to, value, input]
    expect(f[10]).toBe("0x"); // fee_payer_signature
    expect(f[11]).toBe("0x"); // key_authorization
    expect(f[12]).toBe("0x"); // token_fee
    expect(((f[13] as string).length - 2) / 2).toBe(65); // r || s || v
  });

  it("round-trips through parseBatch", async () => {
    const tx = buildBatch({ ...base, calls: [{ to: A, data: "0x1234" }, { to: B, value: 5n }], validAfter: 10, validBefore: 2_000_000_000 });
    const back = parseBatch(await signBatchSecp256k1(tx, pk));
    expect(back.calls).toEqual([{ to: A, value: 0n, data: "0x1234" }, { to: B, value: 5n, data: "0x" }]);
    expect(back.validAfter).toBe(10);
    expect(back.validBefore).toBe(2_000_000_000);
    expect(back.chainId).toBe(1105);
    expect(back.gas).toBe(100_000n);
  });

  it("is deterministic", async () => {
    const tx = buildBatch({ ...base, calls: [{ to: A }] });
    expect(await signBatchSecp256k1(tx, pk)).toBe(await signBatchSecp256k1(tx, pk));
  });

  it("root signature recovers to the account", async () => {
    const tx = buildBatch({ ...base, calls: [{ to: A }] });
    const sig = parseBatch(await signBatchSecp256k1(tx, pk)).signature!;
    expect(await recoverAddress({ hash: batchSignPayload(tx), signature: sig })).toBe(account);
  });

  it("access-key signature is 0x04 || account || sig over keccak(0x04 || hash || account)", async () => {
    const tx = buildBatch({ ...base, calls: [{ to: A }] });
    const sig = parseBatch(await signBatchWithAccessKey(tx, account, ak)).signature!;
    expect(sig.slice(0, 4)).toBe("0x04");
    expect(`0x${sig.slice(4, 44)}`.toLowerCase()).toBe(account.toLowerCase());
    const inner = `0x${sig.slice(44)}` as Hex;
    expect(await recoverAddress({ hash: batchAccessKeySignPayload(tx, account), signature: inner })).toBe(akAddr);
  });

  it("encodes an inline key grant as [8-field list, root signature]", async () => {
    const grant = await signKeyAuthorization({ chainId: 1105, keyType: 0, keyId: akAddr, account }, pk);
    expect(await recoverAddress({ hash: keyAuthorizationHash(grant), signature: grant.signature! })).toBe(account);
    const raw = await signBatchWithAccessKey(buildBatch({ ...base, calls: [{ to: A }], keyAuthorization: grant }), account, ak);
    const f = fromRlp(`0x${raw.slice(4)}`) as unknown[];
    const [inner, sig] = f[11] as [unknown[], string];
    expect(inner).toHaveLength(8);
    expect(String(inner[2]).toLowerCase()).toBe(akAddr.toLowerCase());
    expect((sig.length - 2) / 2).toBe(65);
    expect(parseBatch(raw).keyAuthorization?.keyId.toLowerCase()).toBe(akAddr.toLowerCase());
  });

  it("sponsored: account hash ignores the sponsor signature; sponsor hash binds the sender", async () => {
    const sponsorPk = ("0x" + "44".repeat(32)) as Hex;
    const sponsor = privateKeyToAccount(sponsorPk).address;
    const unsigned = buildBatch({ ...base, calls: [{ to: A }], sponsored: true });
    const signed = await signFeePayer(unsigned, account, sponsorPk);
    expect(batchSignPayload(signed)).toBe(batchSignPayload(unsigned)); // order-independent
    expect(batchSignPayload(unsigned)).not.toBe(batchSignPayload(buildBatch({ ...base, calls: [{ to: A }] })));
    expect(await recoverAddress({ hash: feePayerSignPayload(unsigned, account), signature: signed.feePayerSignature! })).toBe(sponsor);
    expect(feePayerSignPayload(unsigned, account)).not.toBe(feePayerSignPayload(unsigned, B));
    const raw = await signBatchSecp256k1(signed, pk);
    const back = parseBatch(raw);
    expect(back.sponsored).toBe(true);
    expect(back.feePayerSignature).toBe(signed.feePayerSignature);
    await expect(signFeePayer(buildBatch({ ...base, calls: [{ to: A }] }), account, sponsorPk)).rejects.toThrow(/sponsored/);
  });

  it("enforces New L1 limits", () => {
    expect(() => buildBatch({ ...base, calls: [] })).toThrow(BatchValidationError);
    expect(() => buildBatch({ ...base, calls: Array(65).fill({ to: A }) })).toThrow(/max is 64/);
    expect(() => buildBatch({ ...base, calls: [{ to: A }, { to: null, data: "0x60" }] })).toThrow(/first call/);
    expect(() => buildBatch({ ...base, gas: 16_777_217n, calls: [{ to: A }] })).toThrow(/cap/);
    expect(() => buildBatch({ ...base, calls: [{ to: null, data: "0x60" }], keyAuthorization: { chainId: 1, keyType: 0, keyId: A } })).toThrow(/CREATE/);
  });

  it("rejects an encoded batch over 128 KiB", async () => {
    const big = ("0x" + "ab".repeat(70_000)) as Hex;
    await expect(signBatchSecp256k1(buildBatch({ ...base, calls: [{ to: A, data: big }, { to: B, data: big }] }), pk)).rejects.toThrow(/max is 131072/);
  });
});

describe("PQ access key (candidate, unverified on chain)", () => {
  const key = pqAccessKey(new Uint8Array(32).fill(5));

  it("signs a batch for the existing address and verifies locally and with ox", async () => {
    const keyAuthorization = await buildPqKeyAuthorization({ chainId: 1105, account, key, rootPrivateKey: pk });
    const tx = buildBatch({ ...base, gas: 500_000n, calls: [{ to: A }], keyAuthorization });
    const raw = signBatchWithPqAccessKey(tx, account, key);
    const v = verifyPqBatchSignature(raw);
    expect(v).toEqual({ ok: true, account: account.toLowerCase(), keyId: key.keyId });
    const sig = parseBatch(raw).signature!;
    expect(SlhDsaShake128s.verify({ payload: batchAccessKeySignPayload(tx, account), publicKey: key.publicKey, signature: `0x${sig.slice(110)}` })).toBe(true);
    expect((raw.length - 2) / 2).toBeLessThan(10_000);
  });

  it("does not verify for a different account", () => {
    const tx = buildBatch({ ...base, calls: [{ to: A }] });
    const sig = parseBatch(signBatchWithPqAccessKey(tx, account, key)).signature!;
    expect(SlhDsaShake128s.verify({ payload: batchAccessKeySignPayload(tx, B), publicKey: key.publicKey, signature: `0x${sig.slice(110)}` })).toBe(false);
  });
});

describe("0x76 tx hash matches the node (real Devnet-3 txs, Dec 15, 2026)", async () => {
  const { readFileSync } = await import("node:fs");
  const fx = JSON.parse(readFileSync(new URL("../../../rust/newl1/tests/fixtures/devnet3-0x76-hashes.json", import.meta.url), "utf8")) as {
    txs: { name: string; hash: Hex; nodeRaw: Hex; sentRaw: Hex; keccakOfSent: Hex }[];
  };
  const { rawTxHash, batchHash, canonicalBatchRaw } = await import("../src/index.js");
  for (const t of fx.txs) {
    it(`${t.name}: hashes the bytes we sent to the node's hash`, () => {
      expect(keccak256(t.sentRaw)).toBe(t.keccakOfSent); // the old, wrong answer
      expect(rawTxHash(t.sentRaw)).toBe(t.hash);
      expect(batchHash(t.sentRaw)).toBe(t.hash);
      expect(canonicalBatchRaw(t.sentRaw)).toBe(t.nodeRaw);
      expect(rawTxHash(t.nodeRaw)).toBe(t.hash); // already canonical: unchanged
    });
  }
  it("the batch we sent was signed by the demo account with v = 0/1", async () => {
    const t = fx.txs.find((x) => x.name === "batch")!;
    const tx = parseBatch(t.sentRaw);
    expect(tx.signature!.slice(-2)).toBe("00");
    expect(await recoverAddress({ hash: batchSignPayload(tx), signature: tx.signature! })).toBe("0x91c5f26650dAa54534224c92c23ab19eB8dB778C");
  });
  it("other tx types, and input that isn't 0x76, hash as sent", () => {
    for (const raw of ["0x02f86c", "0x01", "0x76c0"] as Hex[]) expect(rawTxHash(raw)).toBe(keccak256(raw));
  });
});
