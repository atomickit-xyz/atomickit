# newl1 web scanner

The post-quantum readiness scanner as a static web page: paste a contract address (BNB Smart Chain, BSC Testnet,
New L1, or any RPC that allows browser requests) or Solidity source and get the same findings as `newl1 scan`.

- Runs entirely in the browser. Requests go only to the RPC the user picks (`eth_chainId`, `eth_getCode`,
  `newl1_getKey`). Pasted source never leaves the page.
- Shareable results: `#network=bsc&address=0x…` runs the check on load.
- Downloads JSON and SARIF.
- Uses the scanner's own source (`packages/scanner/src`), so the web page and the CLI cannot drift apart.

```bash
pnpm web          # dev server
pnpm web:build    # static files in apps/web-scanner/dist
```

Deploy: run the `web-scanner` workflow (GitHub Pages) once the repository is public and Pages is enabled.

Known limit: New L1 Devnet-2's RPC does not send CORS headers, so browsers cannot call it. The page says so and
points to the CLI.
