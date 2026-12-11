/**
 * viem integration: a chain definition from a profile, and wallet-client actions.
 *
 *   const wallet = createWalletClient({ chain: newl1Chain(profile), transport: http(), account })
 *     .extend(newl1Actions());
 *   await wallet.sendBatch({ calls: [...], gas: 120_000n });
 */
import { defineChain, type Account, type Chain, type Client, type Hex, type LocalAccount, type Transport } from "viem";
import type { NetworkProfile } from "@onchain-nomad/newl1-profiles";
import { batchSignPayload, buildBatch, serializeSignedBatch, type BatchCall, type BatchTx, type KeyAuthorizationFields } from "./tx0x76.js";

export function newl1Chain(p: NetworkProfile): Chain {
  if (p.chainId === null) throw new Error(`${p.id} has no chain ID yet`);
  return defineChain({
    id: p.chainId,
    name: p.name,
    nativeCurrency: p.nativeCurrency,
    rpcUrls: { default: { http: p.rpcUrls, ...(p.wsUrls.length ? { webSocket: p.wsUrls } : {}) } },
    ...(p.explorerUrl ? { blockExplorers: { default: { name: "Explorer", url: p.explorerUrl } } } : {}),
    testnet: true,
  });
}

/** Sign a batch with any viem LocalAccount (privateKeyToAccount, mnemonicToAccount, ...). */
export async function signBatchWithAccount(tx: BatchTx, account: LocalAccount): Promise<Hex> {
  if (!account.sign) throw new Error("account cannot sign raw hashes (needs a LocalAccount with sign())");
  return serializeSignedBatch(tx, await account.sign({ hash: batchSignPayload(tx) }));
}

export interface SendBatchParameters {
  calls: BatchCall[];
  gas: bigint;
  account?: LocalAccount;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  validAfter?: number;
  validBefore?: number;
  keyAuthorization?: KeyAuthorizationFields;
}

type AnyRequest = (args: { method: string; params?: unknown[] }) => Promise<unknown>;

export function newl1Actions() {
  return <T extends Transport, C extends Chain | undefined, A extends Account | undefined>(client: Client<T, C, A>) => {
    const request = client.request as unknown as AnyRequest;
    return {
      /** Build, sign (with the client's local account) and send a 0x76 batch. Returns the tx hash. */
      async sendBatch(p: SendBatchParameters): Promise<Hex> {
        const account = (p.account ?? client.account) as LocalAccount | undefined;
        if (!account || account.type !== "local") throw new Error("sendBatch needs a local account (privateKeyToAccount, ...)");
        const chainId = client.chain?.id ?? Number.parseInt((await request({ method: "eth_chainId" })) as string, 16);
        const nodeChain = Number.parseInt((await request({ method: "eth_chainId" })) as string, 16);
        if (nodeChain !== chainId) throw new Error(`chain mismatch: client ${chainId}, node ${nodeChain}; refusing to sign`);
        const nonce = BigInt((await request({ method: "eth_getTransactionCount", params: [account.address, "latest"] })) as string);
        const gasPrice = BigInt((await request({ method: "eth_gasPrice" })) as string);
        const tx = buildBatch({
          chainId,
          nonce,
          calls: p.calls,
          gas: p.gas,
          maxFeePerGas: p.maxFeePerGas ?? gasPrice * 2n,
          maxPriorityFeePerGas: p.maxPriorityFeePerGas ?? gasPrice,
          ...(p.validAfter !== undefined ? { validAfter: p.validAfter } : {}),
          ...(p.validBefore !== undefined ? { validBefore: p.validBefore } : {}),
          ...(p.keyAuthorization ? { keyAuthorization: p.keyAuthorization } : {}),
        });
        return (await request({ method: "eth_sendRawTransaction", params: [await signBatchWithAccount(tx, account)] })) as Hex;
      },
      /** newl1_getKey(account, keyId) raw result. */
      getKey(account: Hex, keyId: Hex, block: string = "latest") {
        return request({ method: "newl1_getKey", params: [account, keyId, block] }) as Promise<Record<string, unknown>>;
      },
      /** newl1_sendBundle on the client's transport (use a Gateway transport for the Gateway). */
      sendBundle(transactions: Hex[]) {
        return request({ method: "newl1_sendBundle", params: [{ transactions }] });
      },
    };
  };
}
