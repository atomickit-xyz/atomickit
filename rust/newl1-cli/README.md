# newl1-cli (Rust)

The [AtomicKit](https://atomickit.xyz) command, `atomickit`, in Rust: a port of the TypeScript CLI in [`packages/cli`](../../packages/cli). Independent, devnet only, pre-1.0.

```bash
cd rust && cargo build --release -p newl1-cli   # binary: target/release/atomickit
```

Or install it with `cargo install --git https://github.com/atomickit-xyz/atomickit newl1-cli`.

Same commands, options, output and exit codes as the TypeScript CLI: `profiles`, `doctor`, `registry`,
`send`, `sim`, `bundle`, `keys`, `keygen`, `codec-probe`, `limits`, `bundle-check`. `scan` stays in the
TypeScript CLI. Keystores are interchangeable between the two; passwords come from `NEWL1_PASSWORD` or a
hidden prompt. `NEWL1_REGISTRY` and `NEWL1_TRUSTED_SIGNERS` work as in the TypeScript CLI.

Build without `--features pq` (`--no-default-features`) for a smaller binary without PQ keys or precompile checks.

Tests run the binary against a local mock node: `cargo test -p newl1-cli`.
