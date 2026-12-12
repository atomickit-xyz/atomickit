# newl1 (Rust)

Part of [AtomicKit](https://atomickit.xyz). Independent Rust port of the TypeScript SDK in [`packages/sdk`](../../packages/sdk). Not on crates.io yet.

## What is ported

| Module | TypeScript source | Contents |
| --- | --- | --- |
| `tx` | `tx0x76.ts` | 0x76 batch: build with limit checks, account / access-key / sponsor signing payloads, inline key grants, serialize, parse |
| `secp` | viem | 65-byte `r ‖ s ‖ yParity` signatures (RFC 6979, low-S), address recovery |
| `pq` | `pq.ts` | HKDF seed derivation; keygen, signing, verification for ML-DSA-44, SLH-DSA-SHA2-128s and SLH-DSA-SHAKE-128s (feature `pq`, on by default) |
| `pq_account` | `pqAccount.ts` | **Candidate, unverified** PQ access key for an existing address: SLH-DSA-SHAKE-128s key, Tempo-style key ID, root-signed grant, batch signing, local verification |
| `erc4337` | viem | EntryPoint v0.8 UserOperation hash (EIP-712), packing as in viem; no EIP-7702 `initCode` or v0.9 paymaster signatures |
| `bsc_pq` | `bscPq.ts` | BSC ERC-4337 PQ owner compatible with BNB's demo: owner hash, `publicKey ‖ signature` user-op signing, local `PQAccount._verify` checks, BEP-736 precompile input (the `eth_call` waits on RPC) |
| `rlp`, `limits` | viem, `limits.ts` | Strict RLP; the same limit codes as the TypeScript SDK, Gateway bundle checks, gas margins |
| `rpc` | `rpc.ts` | Blocking JSON-RPC over HTTP (`ureq`, rustls); HTTP status *n* becomes RPC error `-32000 - n`; `-38004` is retryable |
| `profiles`, `registry` | `newl1-profiles`, `registry.ts` | Built-in network profiles (generated from TypeScript into `src/profiles.json`), registry files, canonical JSON, EIP-191 registry signing and trusted-signer checks |
| `txflow` | `txflow.ts` | Send with retry, receipts, per-account nonce manager that waits for the ordered tip, bundle tracking (contiguity, mixed outcome, expiry), `newl1_getKey` reads |
| `bundle` | `bundle.ts` | `newl1_sendBundle` through Gateway or node RPC, refused when a limit check fails |
| `probe`, `client` | `probe.ts`, `client.ts` | `doctor` checks (chain ID, genesis, `newl1_*` methods, Gateway, PQ precompiles); a client that refuses to sign or send until the probe passes |
| `codec_probe` | `codecProbe.ts` | Sends unexecutable probe txs from a fresh empty key and classifies the node's answer |
| `keystore`, `signer` | `keystore.ts`, `signer.ts` | Encrypted keystores (scrypt, AES-256-GCM, NFKC passwords) readable by the TypeScript CLI and vice versa; one `DigestSigner` trait for secp256k1 and PQ keys |
| `bsc_pq::verify_via_precompile` | `bscPq.ts` | Checks a signature with the BEP-736 precompile through `eth_call`, trying each configured address |

Not ported: the viem glue (`viem.ts`) and the scanner. The CLI is in [`../newl1-cli`](../newl1-cli): the
same commands, output and exit codes as the TypeScript CLI, except `scan`.

The codec has the same evidence level as the TypeScript one (`CODEC_STATUS = "confirmed-devnet-2"`); see
[0x76-format.md](../../docs/reference/0x76-format.md). The key-grant hash is still an assumption.

## Tests

Every output is checked byte for byte against vectors exported from the TypeScript SDK
(`tests/vectors/*.json`): signing payloads, signed transactions, sponsor signatures, key-grant hashes,
parse round trips, PQ seeds, keys and deterministic signatures for all three PQ schemes, a PQ access-key batch, EntryPoint v0.8
user-op hashes, BSC PQ user-op signatures, profiles, canonical JSON and registry signatures, probe
classification, bundle checks and gas margins. Keystores made by the TypeScript CLI decrypt in Rust
(`tests/fixtures/keystore-ts.json`). Network code runs against a local mock node (`tests/net.rs`). The Rust PQ code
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
