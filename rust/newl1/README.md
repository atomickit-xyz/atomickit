# newl1 (Rust)

Unofficial Rust port of the TypeScript SDK in [`packages/sdk`](../../packages/sdk). Not on crates.io yet.

## What is ported

| Module | TypeScript source | Contents |
| --- | --- | --- |
| `tx` | `tx0x76.ts` | 0x76 batch: build with limit checks, account / access-key / sponsor signing payloads, inline key grants, serialize, parse |
| `secp` | viem | 65-byte `r ‖ s ‖ yParity` signatures (RFC 6979, low-S), address recovery |
| `pq` | `pq.ts` | HKDF seed derivation; keygen, signing, verification for ML-DSA-44, SLH-DSA-SHA2-128s and SLH-DSA-SHAKE-128s (feature `pq`, on by default) |
| `pq_account` | `pqAccount.ts` | **Candidate, unverified** PQ access key for an existing address: SLH-DSA-SHAKE-128s key, Tempo-style key ID, root-signed grant, batch signing, local verification |
| `erc4337` | viem | EntryPoint v0.8 UserOperation hash (EIP-712), packing as in viem; no EIP-7702 `initCode` or v0.9 paymaster signatures |
| `bsc_pq` | `bscPq.ts` | BSC ERC-4337 PQ owner compatible with BNB's demo: owner hash, `publicKey ‖ signature` user-op signing, local `PQAccount._verify` checks, BEP-736 precompile input (the `eth_call` waits on RPC) |
| `rlp`, `limits` | viem, `limits.ts` | Strict RLP; the same limit codes as the TypeScript SDK |

Not ported yet: the RPC client (and with it `verifyViaPrecompile`), keystore, bundles and the CLI.

The codec has the same evidence level as the TypeScript one (`CODEC_STATUS = "confirmed-devnet-2"`); see
[0x76-format.md](../../docs/reference/0x76-format.md). The key-grant hash is still an assumption.

## Tests

Every output is checked byte for byte against vectors exported from the TypeScript SDK
(`tests/vectors/*.json`): signing payloads, signed transactions, sponsor signatures, key-grant hashes,
parse round trips, PQ seeds, keys and deterministic signatures for all three PQ schemes, a PQ access-key batch, EntryPoint v0.8
user-op hashes and BSC PQ user-op signatures. The Rust PQ code
uses `fips204` / `fips205`, written independently of noble, so these tests also cross-check noble.
SLH-DSA-128s signing is slow; dependencies are optimized in test builds to keep `cargo test` near 5 s.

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
