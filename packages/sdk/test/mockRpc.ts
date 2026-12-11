import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type Handler = (params: unknown[]) => { result?: unknown; error?: { code: number; message: string } };

/** Tiny JSON-RPC server for tests. Unknown methods return -32601. */
export async function mockRpc(handlers: Record<string, Handler>): Promise<{ url: string; close: () => void; calls: { method: string; params: unknown[] }[] }> {
  const calls: { method: string; params: unknown[] }[] = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { id, method, params } = JSON.parse(body);
      calls.push({ method, params });
      const h = handlers[method];
      const out = h ? h(params ?? []) : { error: { code: -32601, message: "method not found" } };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id, ...out }));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close(), calls };
}
