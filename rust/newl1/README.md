# newl1 (Rust)

Unofficial Rust port of the TypeScript SDK in [`packages/sdk`](../../packages/sdk). Not on crates.io yet.

## What is ported

| Module | TypeScript source | Contents |
| --- | --- | --- |
| `tx` | `tx0x76.ts` | 0x76 batch: build with limit checks, account / access-key / sponsor signing payloads, inline key grants, serialize, parse |
| `secp` | viem | 65-byte `r ‖ s ‖ yParity` signatures (RFC 6979, low-S), address recovery |
| `pq` | `pq.ts` | HKDF seed derivation for all three schemes; ML-DSA-44 keygen, signing, verification (feature `pq`, on by default) |
| `rlp`, `limits` | viem, `limits.ts` | Strict RLP; the same limit codes as the TypeScript SDK |

Not ported yet: SLH-DSA signing, the PQ access-key flow (`pqAccount.ts`), BSC ERC-4337 helpers (`bscPq.ts`),
RPC client, keystore, bundles and the CLI.

The codec has the same evidence level as the TypeScript one (`CODEC_STATUS = "confirmed-devnet-2"`); see
[0x76-format.md](../../docs/reference/0x76-format.md). The key-grant hash is still an assumption.

## Tests

Every output is checked byte for byte against vectors exported from the TypeScript SDK
(`tests/vectors/*.json`): signing payloads, signed transactions, sponsor signatures, key-grant hashes,
parse round trips, PQ seeds, ML-DSA-44 keys and deterministic signatures.

```bash
cd rust && cargo test
```

After changing the TypeScript codec, regenerate the vectors from the repo root:

```bash
pnpm build && pnpm rust:vectors
```

## Example

```rust
use newl1::tx::{build_batch, sign_batch_secp256k1};
use newl1::{Address, BatchCall, BatchFields, Bytes, Secp256k1Key};

let key = Secp256k1Key::from_slice(&[0x11; 32])?;
let tx = build_batch(BatchFields {
    chain_id: 1105,
    nonce: 0,
    gas: 100_000,
    max_fee_per_gas: 2_000_000_000,
    max_priority_fee_per_gas: 1_000_000_000,
    calls: vec![BatchCall { to: Some(Address::repeat_byte(0xaa)), data: Bytes::from_static(&[0x12, 0x34]), ..Default::default() }],
    ..Default::default()
})?;
let raw = sign_batch_secp256k1(&tx, &key)?; // send with eth_sendRawTransaction
# Ok::<(), newl1::Error>(())
```
