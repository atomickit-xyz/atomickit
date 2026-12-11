# Changelog

## 0.0.1 (unreleased, pre-Devnet-3)

- Network profiles for New L1 Devnet-3 (values pending), Devnet-2 (deprecated) and BSC Testnet.
- `probeNetwork` / `newl1 doctor`: chain ID pinning, client version, genesis reset detection, `newl1_*` method probe, Gateway reachability, BEP-736 precompile known-answer probe.
- ML-DSA-44 and SLH-DSA-SHA2-128s key generation, signing and BEP-736 precompile input encoding.
- 0x76 batch and Gateway bundle limit validators; declared-gas overpay check.
- Gateway `newl1_sendBundle` client (experimental; docs PR #983).
- PQ readiness scanner for Solidity, off-chain code and EVM bytecode with text, JSON and SARIF output.
- `sendBatch` validates input but does not encode 0x76 yet (codec not public).
