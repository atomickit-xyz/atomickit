# @onchain-nomad/newl1-cli

The `newl1` command: probe networks, check the 0x76 codec, scan for post-quantum blockers, manage keys, send batches and bundles.

> **Unofficial, devnet only, pre-1.0.** Not affiliated with BNB Chain. Do not use keys that control real value.

```bash
npm i -g @onchain-nomad/newl1-cli
newl1 --help
newl1 doctor --profile newl1-devnet-3 --rpc <url>
newl1 codec-probe --rpc <url>
newl1 scan ./contracts --format sarif --out pq.sarif --fail-on high
newl1 keygen --scheme secp256k1 --out me.keystore.json
```

Passwords come from a hidden prompt, or `NEWL1_PASSWORD` for CI. Run `newl1 --help` for every command.
