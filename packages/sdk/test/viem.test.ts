import { describe, expect, it } from "vitest";
import { createWalletClient, http, recoverAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { newl1Chain, newl1Actions, parseBatch, batchSignPayload, withOverrides, networks } from "../src/index.js";
import { mockRpc } from "./mockRpc.js";

const account = privateKeyToAccount(("0x" + "55".repeat(32)) as Hex);

describe("viem extension", () => {
  it("builds a chain from a profile", () => {
    const c = newl1Chain(withOverrides(networks.newl1Devnet3, { chainId: 777, rpcUrls: ["https://r.example"] }));
    expect(c.id).toBe(777);
    expect(c.rpcUrls.default.http[0]).toBe("https://r.example");
    expect(() => newl1Chain({ ...networks.newl1Devnet3, chainId: null })).toThrow(/no chain ID/);
  });

  it("wallet.sendBatch signs with the local account and sends a valid 0x76 tx", async () => {
    let sent: Hex | null = null;
    const m = await mockRpc({
      eth_chainId: () => ({ result: "0x309" }),
      eth_getTransactionCount: () => ({ result: "0x7" }),
      eth_gasPrice: () => ({ result: "0x3b9aca00" }),
      eth_sendRawTransaction: ([raw]) => ((sent = raw as Hex), { result: "0xabc" }),
    });
    const chain = newl1Chain(withOverrides(networks.newl1Devnet3, { chainId: 0x309, rpcUrls: [m.url] }));
    const wallet = createWalletClient({ chain, transport: http(m.url), account }).extend(newl1Actions());
    expect(await wallet.sendBatch({ calls: [{ to: "0x000000000000000000000000000000000000dEaD" }], gas: 50_000n })).toBe("0xabc");
    const tx = parseBatch(sent!);
    expect(tx.nonce).toBe(7n);
    expect(tx.chainId).toBe(0x309);
    const { signature, ...unsigned } = tx;
    expect(await recoverAddress({ hash: batchSignPayload(unsigned), signature: signature! })).toBe(account.address);
    m.close();
  });

  it("refuses to sign when the node is on another chain", async () => {
    const m = await mockRpc({ eth_chainId: () => ({ result: "0x1" }) });
    const chain = newl1Chain(withOverrides(networks.newl1Devnet3, { chainId: 0x309, rpcUrls: [m.url] }));
    const wallet = createWalletClient({ chain, transport: http(m.url), account }).extend(newl1Actions());
    await expect(wallet.sendBatch({ calls: [{ to: "0x000000000000000000000000000000000000dEaD" }], gas: 50_000n })).rejects.toThrow(/refusing to sign/);
    m.close();
  });
});
