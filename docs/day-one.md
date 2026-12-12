# Devnet-3 day-one runbook (Dec 14, 2026)

The full launch schedule (demo Sunday night PT, demo post Monday morning, launch Monday 6:00 PM PT,
go/no-go at 2:00 PM) is in [launch-runbook.md](launch-runbook.md). This page covers the network check.

Before (Dec 12 to 13)
- [ ] Bridge tBNB from Devnet-2 back to BSC Testnet (balances don't carry over)
- [ ] Have tBNB on BSC Testnet ready to bridge to Devnet-3
- [ ] Reserve the npm scope and publish 0.0.x with the devnet warning
- [ ] Record a terminal demo of `doctor` and `scan`

At launch (from 02:00 UTC)
- [ ] Get chain ID, RPC, WS, explorer and Gateway URL from docs.bnbchain.org/newl1/get-started/network-info
- [ ] Run the day-one runner (no funds needed; every transaction comes from a fresh empty key):

  ```bash
  pnpm build
  pnpm day-one --rpc <rpc> --gateway <gateway> --ws <wss> --explorer <explorer> \
    --source https://docs.bnbchain.org/newl1/get-started/network-info/ --write
  ```

  It checks the RPC, WS and explorer; runs `doctor`, `codec-probe`, `newl1_getKey` and `sim` (`pnpm compat`);
  sends two unfunded 2-tx bundles (0x76 and EIP-1559) to the Gateway and the node; and writes
  `docs/compat/day-one-newl1-devnet-3-<date>/REPORT.md` with every result compared with Devnet-2 and the
  open questions below answered where a run can answer them. `--write` fills `newl1Devnet3` in
  `packages/profiles/src/index.ts` (statuses `confirmed`, genesis pinned) and saves the Gateway response as
  `packages/sdk/test/fixtures/gateway-bundle-newl1-devnet-3.json`. It refuses to write if the node still
  has Devnet-2's genesis (BNB may reuse the hostname) or if an endpoint is not https/wss.
  Exit code 0 means our codec is compatible. Rehearsed against Devnet-2 and a mock Devnet-3 on Dec 12
  (`--rehearsal` allows a dry-run write; revert it afterwards).
- [ ] Review `git diff`, then `pnpm build && pnpm test`, `pnpm rust:vectors`, `cargo test` in `rust/`
- [ ] Look for the 0x76 codec / test vectors in the client release; if present, start the encoder
- [ ] Look for the PQ scheme and key registration spec
- [ ] Fund the demo key and run `pnpm live-demo … --publish` ([launch-runbook.md](launch-runbook.md), step 3)
- [ ] Update `docs/reference/status.md`, CHANGELOG, bump to 0.0.2, publish; the launch thread waits for the go/no-go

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
