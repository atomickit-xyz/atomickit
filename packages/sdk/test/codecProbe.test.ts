import { afterAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { probeCodec } from "../src/index.js";

/** Fake node: answers eth_sendRawTransaction with a configurable error. */
function fakeNode(sendError: string): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { id, method } = JSON.parse(body);
      const reply = (x: object) => res.end(JSON.stringify({ jsonrpc: "2.0", id, ...x }));
      if (method === "eth_chainId") return reply({ result: "0x451" });
      if (method === "eth_gasPrice") return reply({ result: "0x3b9aca00" });
      if (method === "eth_sendRawTransaction") return reply({ error: { code: -32000, message: sendError } });
      reply({ error: { code: -32601, message: "method not found" } });
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })));
}

describe("codec probe", () => {
  const nodes: Server[] = [];
  afterAll(() => nodes.forEach((s) => s.close()));

  it("reports accepted when the node checks the balance", async () => {
    const { url, server } = await fakeNode("insufficient funds for gas * price + value");
    nodes.push(server);
    const r = await probeCodec(url);
    expect(r.map((x) => x.verdict)).toEqual(["decoded", "decoded", "decoded", "decoded", "decoded"]);
  });

  it("reports format-rejected on a decode error", async () => {
    const { url, server } = await fakeNode("invalid params: decode_2718 failed: unexpected list");
    nodes.push(server);
    expect((await probeCodec(url))[0]?.verdict).toBe("format-rejected");
  });

  it("reports not-supported (not a format failure) for the AA shape rejection", async () => {
    const { url, server } = await fakeNode("invalid AA transaction: AA shape is not executable (self-sponsorship, invalid inline authorization binding, keychain-signed CREATE, or unsupported form)");
    nodes.push(server);
    expect((await probeCodec(url))[3]?.verdict).toBe("not-supported");
  });

  it("reports hash-confirmed on a self-sponsorship rejection", async () => {
    const { url, server } = await fakeNode("self-sponsored fee payer");
    nodes.push(server);
    expect((await probeCodec(url))[2]?.verdict).toBe("hash-confirmed");
  });

  it("reports decoded when the access key is looked up", async () => {
    const { url, server } = await fakeNode("keychain key rejected: aa: signing key is not active");
    nodes.push(server);
    expect((await probeCodec(url))[1]?.verdict).toBe("decoded");
  });

  it("reports signature-rejected when the key authorization is refused", async () => {
    const { url, server } = await fakeNode("invalid key authorization signature");
    nodes.push(server);
    expect((await probeCodec(url))[4]?.verdict).toBe("signature-rejected");
  });
});
