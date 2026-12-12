import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { RpcError, rpcCall } from "../src/rpc.js";

// A busy loop stands in for synchronous post-quantum signing: it blocks the event loop past the
// server's keep-alive timeout, so the next request goes out on a socket the server then closes.
const block = (ms: number) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    /* busy */
  }
};

describe("rpcCall", () => {
  it("survives a keep-alive socket closed while the event loop was blocked", { timeout: 40_000 }, async () => {
    const server = createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => res.end(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(b).id, result: "0x1" })));
    });
    server.keepAliveTimeout = 5000; // Node's default; shorter values are expired early by fetch and hide the race
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      for (let i = 0; i < 2; i++) {
        await rpcCall(url, "eth_chainId");
        block(6000);
        expect(await rpcCall(url, "eth_chainId")).toBe("0x1");
      }
    } finally {
      server.close();
    }
  });

  it("does not retry a JSON-RPC error", async () => {
    let calls = 0;
    const server = createServer((req, res) => {
      calls++;
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => res.end(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(b).id, error: { code: -32000, message: "nonce too low" } })));
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      await expect(rpcCall(url, "eth_sendRawTransaction", ["0x00"])).rejects.toBeInstanceOf(RpcError);
      expect(calls).toBe(1);
    } finally {
      server.close();
    }
  });
});
