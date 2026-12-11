import { describe, expect, it } from "vitest";
import type { Hex } from "viem";
import { sendRawWithRetry, NonceManager, trackBundle, rawTxHash, getAccessKey, waitForReceipt, RpcError } from "../src/index.js";
import { mockRpc } from "./mockRpc.js";

const A = "0x00000000000000000000000000000000000000aa" as Hex;

describe("sendRawWithRetry", () => {
  it("retries -38004 then succeeds", async () => {
    let n = 0;
    const m = await mockRpc({ eth_sendRawTransaction: () => (++n < 3 ? { error: { code: -38004, message: "not ready" } } : { result: "0xhash" }) });
    expect(await sendRawWithRetry(m.url, "0x01", { baseDelayMs: 1 })).toBe("0xhash");
    expect(n).toBe(3);
    m.close();
  });
  it("never retries -38001", async () => {
    let n = 0;
    const m = await mockRpc({ eth_sendRawTransaction: () => (n++, { error: { code: -38001, message: "no" } }) });
    await expect(sendRawWithRetry(m.url, "0x01", { baseDelayMs: 1 })).rejects.toBeInstanceOf(RpcError);
    expect(n).toBe(1);
    m.close();
  });
});

describe("NonceManager", () => {
  it("serializes sends per account and waits for ordering", async () => {
    let chainNonce = 0;
    const m = await mockRpc({ eth_getTransactionCount: () => ({ result: `0x${chainNonce.toString(16)}` }) });
    const nm = new NonceManager(m.url, { pollMs: 5 });
    const used: bigint[] = [];
    const send = (nonce: bigint) => {
      used.push(nonce);
      setTimeout(() => (chainNonce = Number(nonce) + 1), 20); // ordered a bit later
      return Promise.resolve(`0x${nonce.toString(16)}` as Hex);
    };
    await Promise.all([nm.run(A, send), nm.run(A, send), nm.run(A, send)]);
    expect(used).toEqual([0n, 1n, 2n]);
    m.close();
  });
  it("a failed send does not block the next one", async () => {
    let chainNonce = 0;
    const m = await mockRpc({ eth_getTransactionCount: () => ({ result: `0x${chainNonce.toString(16)}` }) });
    const nm = new NonceManager(m.url, { pollMs: 5 });
    const bad = nm.run(A, () => Promise.reject(new Error("boom")));
    const good = nm.run(A, (n) => ((chainNonce = Number(n) + 1), Promise.resolve("0x1" as Hex)));
    await expect(bad).rejects.toThrow("boom");
    await expect(good).resolves.toBe("0x1");
    m.close();
  });
});

describe("trackBundle", () => {
  const raws = ["0x01", "0x02"] as Hex[];
  const [h1, h2] = raws.map(rawTxHash);
  const rcpt = (hash: Hex, status: string, idx: number, block = "0x10") => ({ transactionHash: hash, status, blockNumber: block, transactionIndex: `0x${idx.toString(16)}`, gasUsed: "0x5208" });

  it("reports contiguous mixed outcomes (the non-atomic case)", async () => {
    const m = await mockRpc({ eth_getTransactionReceipt: ([h]) => ({ result: h === h1 ? rcpt(h1!, "0x1", 3) : rcpt(h2!, "0x0", 4) }) });
    const t = await trackBundle(m.url, raws, { pollMs: 1 });
    expect(t.contiguous).toBe(true);
    expect(t.mixedOutcome).toBe(true);
    expect(t.txs.map((x) => x.status)).toEqual(["success", "reverted"]);
    m.close();
  });
  it("detects non-contiguous placement and expiry", async () => {
    const m = await mockRpc({ eth_getTransactionReceipt: ([h]) => ({ result: h === h1 ? rcpt(h1!, "0x1", 3) : null }) });
    const t = await trackBundle(m.url, raws, { pollMs: 1, timeoutMs: 20 });
    expect(t.expired).toBe(true);
    expect(t.contiguous).toBe(null);
    m.close();
    const m2 = await mockRpc({ eth_getTransactionReceipt: ([h]) => ({ result: h === h1 ? rcpt(h1!, "0x1", 3) : rcpt(h2!, "0x1", 7) }) });
    expect((await trackBundle(m2.url, raws, { pollMs: 1 })).contiguous).toBe(false);
    m2.close();
  });
});

describe("receipts and keys", () => {
  it("waitForReceipt polls until found and times out", async () => {
    let n = 0;
    const m = await mockRpc({ eth_getTransactionReceipt: () => ({ result: ++n < 3 ? null : { status: "0x1" } }) });
    expect((await waitForReceipt(m.url, "0x1", { pollMs: 1 })).status).toBe("0x1");
    m.close();
    const m2 = await mockRpc({ eth_getTransactionReceipt: () => ({ result: null }) });
    await expect(waitForReceipt(m2.url, "0x1", { pollMs: 1, timeoutMs: 10 })).rejects.toThrow(/no receipt/);
    m2.close();
  });
  it("getAccessKey parses and detects unregistered keys", async () => {
    const zero = { sigType: "0x0", expiry: "0x0", isRevoked: false, isAdmin: false, scoped: false, spendLimit: "0x0", spendPeriod: "0x0", spent: "0x0" };
    const m = await mockRpc({ newl1_getKey: ([, k]) => ({ result: k === A ? { ...zero, sigType: "0x1", expiry: "0xffffffffffffffff", scoped: true } : zero }) });
    expect((await getAccessKey(m.url, A, "0x00000000000000000000000000000000000000bb")).registered).toBe(false);
    const k = await getAccessKey(m.url, A, A);
    expect(k).toMatchObject({ registered: true, sigType: "p256", scoped: true, expiry: 0xffffffffffffffffn });
    m.close();
  });
});
