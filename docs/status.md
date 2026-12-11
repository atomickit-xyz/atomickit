# Confirmed vs unknown (as of Dec 11, 2026)

Keep this page current. It is the project's main trust signal.

| Fact | Status | Where it lives in code |
| --- | --- | --- |
| Devnet-3 start: Dec 14 02:00 UTC | Confirmed (BNB blog, Dec 10) | `profiles` notes |
| Devnet-3 chain ID, RPC, explorer, Gateway | **Unknown** | `newl1Devnet3` fields are `null` |
| Faucet | None: bridge tBNB from BSC Testnet | `profiles` notes |
| 0x76 batch: 1-64 calls, 128 KiB, gas cap 16,777,216, nonce_key 0 | Confirmed (New L1 docs) | `sdk/limits.ts` `BATCH_0X76` |
| 0x76 wire encoding | **Layout confirmed on Devnet-2** (decoder probing, Dec 11); signing hash not yet confirmed with a funded tx | `sdk/tx0x76.ts`, evidence in [0x76-format.md](0x76-format.md) |
| Keychain (access key) signature `0x04 ‖ account ‖ sig` | Confirmed on Devnet-2 | `keychainSignature` |
| Inline key authorization | Shape confirmed (8 fields); signing hash unknown | `signKeyAuthorization` |
| Gateway bundle: 32 txs, 5M gas, 254 KiB, 60 s, per-tx outcomes | Documented, unmerged (PR #983) | `sdk/limits.ts` `GATEWAY_BUNDLE` |
| New L1 PQ signing format | **Announced only**. Our candidate (SLH-DSA-SHAKE-128s access key, Tempo-style) is rejected by Devnet-2, as expected | `sdk/pqAccount.ts`; test with `newl1 codec-probe` on Devnet-3 |
| BEP-736 sizes and gas | Draft | `sdk/pq.ts` `PQ_TABLE` |
| BEP-736 precompile addresses | **Conflict**: 0x71/0x72 vs 0x101/0x102 | `bscTestnet.pqPrecompiles`; `doctor` probes both. Not active on BSC Testnet as of Dec 11. |
| BEP-736 pure vs pre-hash ML-DSA, context string | **Assumed** pure, empty context | `sdk/pq.ts` `pqSign` |
| BSC Testnet genesis hash | Observed live Dec 11 | `bscTestnet.genesisHash` |
