# @atomickit/newl1-cli

The `atomickit` command: probe networks, check the 0x76 codec, scan for post-quantum blockers, manage keys, send batches and bundles.

> **Independent, devnet only, pre-1.0.** Not affiliated with BNB Chain. Do not use keys that control real value.

Part of [AtomicKit](https://atomickit.xyz) ([GitHub](https://github.com/atomickit-xyz/atomickit), [@atomickit_xyz](https://x.com/atomickit_xyz) on X).

```bash
npm i -g @atomickit/newl1-cli
atomickit --help
atomickit doctor --profile newl1-devnet-3 --rpc <url>
atomickit codec-probe --rpc <url>
atomickit scan ./contracts --format sarif --out pq.sarif --fail-on high
atomickit keygen --scheme secp256k1 --out me.keystore.json
```

Passwords come from a hidden prompt, or `NEWL1_PASSWORD` for CI. Run `atomickit --help` for every command.
