# Confirmed vs unknown (as of Dec 11, 2026)

Keep this page current. It is the project's main trust signal.

| Fact | Status | Where it lives in code |
| --- | --- | --- |
| Devnet-3 start: Dec 14 02:00 UTC | Confirmed (BNB blog, Dec 10) | `profiles` notes |
| Devnet-3 chain ID, RPC, explorer, Gateway | **Unknown** | `newl1Devnet3` fields are `null` |
| Faucet | None: bridge tBNB from BSC Testnet | `profiles` notes |
| 0x76 batch: 1-64 calls, 128 KiB, gas cap 16,777,216, nonce_key 0 | Confirmed (New L1 docs) | `sdk/limits.ts` `BATCH_0X76` |
| 0x76 wire encoding | **Layout and signing hashes confirmed on Devnet-2** (Dec 11). The node answered `self-sponsored fee payer` when one key signed both the account and sponsor hashes, so both hashes recover correctly. Execution not yet seen (needs funds) | `sdk/tx0x76.ts`, evidence in [0x76-format.md](0x76-format.md) |
| Keychain (access key) signature `0x04 ‖ account ‖ sig` | Confirmed on Devnet-2 | `keychainSignature` |
| Sponsored (fee-payer) 0x76 | Confirmed on Devnet-2: account signs with slot 10 = `0x00`, sponsor signs with slot 10 = sender address | `signFeePayer` |
| Inline key authorization | Field meanings partly confirmed (chain ID, signature kind 0–2, optional fields 5/6). **Not supported on Devnet-2**: rejected by a shape check before any signature check, so the signing hash cannot be tested there | `signKeyAuthorization`; `codec-probe` variant `inline-key-grant` |
| Gateway bundle: 32 txs, 5M gas, 254 KiB, 60 s, per-tx outcomes | Documented, unmerged (PR #983) | `sdk/limits.ts` `GATEWAY_BUNDLE` |
| New L1 PQ signing format | **Announced only**. Our candidate (SLH-DSA-SHAKE-128s access key, Tempo-style) is rejected by Devnet-2, as expected | `sdk/pqAccount.ts`; test with `atomickit codec-probe` on Devnet-3 |
| BEP-736 sizes and gas | Draft | `sdk/pq.ts` `PQ_TABLE` |
| BEP-736 precompile addresses | **Conflict**: 0x71/0x72 vs 0x101/0x102 | `bscTestnet.pqPrecompiles`; `doctor` probes both. Not active on BSC Testnet as of Dec 11. |
| BEP-736 pure vs pre-hash ML-DSA, context string | Pure, empty context: **matches BNB's ERC-4337 demo** (noble 0.6.1, cross-verified Dec 11) | `sdk/pq.ts` `pqSign`, `sdk/bscPq.ts` |
| ML-DSA-44 correctness | Byte-identical to dilithium-py and to the Rust `fips204` crate (independent implementations) | `pnpm kat`; `cargo test` in `rust/` |
| SLH-DSA-128s correctness | Byte-identical to the Rust `fips205` crate (independent implementation) | `cargo test` in `rust/` |
| Devnet-2 genesis hash | Observed Dec 11, pinned | `newl1Devnet2.genesisHash` |
| Browser access to New L1 RPC | Devnet-2 sends no CORS headers (web scanner cannot call it); BSC mainnet and testnet RPCs allow it | `apps/web` (`/scan/`) |
| BSC Testnet genesis hash | Observed live Dec 11 | `bscTestnet.genesisHash` |

## Risks to watch

| Risk | Signal | Response |
| --- | --- | --- |
| Devnet-3 changes the 0x76 layout | `codec-probe` says format-rejected | Re-run `packages/sdk/scripts/discover-0x76.mjs` against Devnet-3 (same method as Dec 11) |
| Gateway semantics differ from PR #983 | The Gateway fixture from day one disagrees | Update `GATEWAY_BUNDLE`, `BundleResult`, README table |
| Devnet reset | `doctor` reports a genesis change | Redo day-one steps 2.1 to 2.3, patch release |
| noble API or behavior change | CI cross-check fails | Pin stays exact; upgrade only with vectors green |
