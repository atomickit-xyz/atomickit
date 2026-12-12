export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = "RpcError";
  }
  /** New L1: -38004 is retryable, -38001 must not be retried (design doc, nonce section). */
  get retryable(): boolean {
    return this.code === -38004;
  }
}

let nextId = 1;

const STALE_SOCKET = new Set(["ECONNRESET", "EPIPE", "UND_ERR_SOCKET"]);

/** True when fetch failed because a reused keep-alive socket was already closed, before any reply. */
function staleSocket(e: unknown): boolean {
  const cause = (e as { cause?: { code?: string } })?.cause;
  return e instanceof TypeError && STALE_SOCKET.has(cause?.code ?? "");
}

/**
 * Minimal JSON-RPC over fetch. Kept dependency-free so probing works without viem chain config.
 *
 * Retries once if the connection was reset before any reply. Post-quantum signing is synchronous and
 * can block the event loop past the server's keep-alive timeout; the next request then goes out on a
 * socket the server is closing. Resending the same body is safe: a signed transaction keeps its hash.
 */
export async function rpcCall<T = unknown>(url: string, method: string, params: unknown[] = [], timeoutMs = 10_000): Promise<T> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params });
  const post = () => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(timeoutMs) });
  let res: Response;
  try {
    res = await post();
  } catch (e) {
    if (!staleSocket(e)) throw e;
    res = await post();
  }
  if (!res.ok) throw new RpcError(-32000 - res.status, `HTTP ${res.status} from ${url}`);
  const reply = (await res.json()) as { result?: T; error?: { code: number; message: string; data?: unknown } };
  if (reply.error) throw new RpcError(reply.error.code, reply.error.message, reply.error.data);
  return reply.result as T;
}
