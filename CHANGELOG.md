# Changelog

## 0.0.1 (unreleased, pre-Devnet-3)

- Network profiles for New L1 Devnet-3 (values pending), Devnet-2 (deprecated) and BSC Testnet.
- `probeNetwork` / `newl1 doctor`: chain ID pinning, client version, genesis reset detection, `newl1_*` method probe, Gateway reachability, BEP-736 precompile known-answer probe.
- ML-DSA-44 and SLH-DSA-SHA2-128s key generation, signing and BEP-736 precompile input encoding.
- 0x76 batch and Gateway bundle limit validators; declared-gas overpay check.
- Gateway `newl1_sendBundle` client (experimental; docs PR #983).
- PQ readiness scanner for Solidity, off-chain code and EVM bytecode with text, JSON and SARIF output.
- Own 0x76 codec: layout found from New L1 Devnet-2 decoder errors; root secp256k1 and keychain V2 access-key signing; inline key authorization (shape only). `client.sendBatch` now builds, signs and sends.
- PQ access-key candidate: SLH-DSA-SHAKE-128s key registered on an existing address, Tempo-style signature. Unverified on chain.
- `newl1 codec-probe`: checks a node against the codec using an empty key.
