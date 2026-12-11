# Devnet-3 day-one runbook (Dec 14, 2026)

Before (Dec 12 to 13)
- [ ] Bridge tBNB from Devnet-2 back to BSC Testnet (balances don't carry over)
- [ ] Have tBNB on BSC Testnet ready to bridge to Devnet-3
- [ ] Reserve the npm scope and publish 0.0.x with the devnet warning
- [ ] Record a terminal demo of `doctor` and `scan`

At launch (from 02:00 UTC)
- [ ] Get chain ID, RPC, WS, explorer and Gateway URL from docs.bnbchain.org/newl1/get-started/network-info
- [ ] `atomickit doctor --profile newl1-devnet-3 --rpc <url> --gateway <url>`
- [ ] Fill `newl1Devnet3` in `packages/profiles/src/index.ts`, set statuses to `confirmed`, pin `genesisHash` from doctor output
- [ ] Check whether `newl1_sendBundle`, `newl1_getKey`, `newl1_subscribe` exist; send a 2-tx bundle and record the response shape
- [ ] Look for the 0x76 codec / test vectors in the client release; if present, start the encoder
- [ ] Look for the PQ scheme and key registration spec
- [ ] Update `docs/reference/status.md`, CHANGELOG, bump to 0.0.2, publish, post the launch thread

Open questions to answer (from the design doc)
1. Devnet-3 endpoints, and is the Gateway public adapter enabled?
2. Which PQ scheme, how is the key registered, what's the encoding and gas?
3. Is PQ a new 0x76 signature scheme, a new tx type or a keychain feature?
4. Where are the 0x76 codec and test vectors?
5. Is a Gateway bundle all-or-nothing at execution? What does admission return?
6. BSC Testnet precompile addresses: 0x71/0x72 or 0x101/0x102?
7. Does EVM2 change gas, opcodes or precompiles vs Devnet-2?
8. Do devnets keep chain ID across resets?
9. How does the shielded 0x77 path handle PQ signatures?
