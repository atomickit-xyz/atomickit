# AtomicKit website

The project's static site at [atomickit.xyz](https://atomickit.xyz), built with Vite. `public/CNAME` tells GitHub
Pages to serve it on that domain (DNS setup: development plan item 1.8c).

- `/` (`index.html`): the landing page: the six-scene story, the live demo, packages and getting started.
  Old links to sections that moved (`#status`, `#notes`, `#doctor`, `#bundles`, `#pq`) redirect to `/status/`.
- `/status/` (`status/index.html`): the status ledger, field notes, network check, bundle types and
  post-quantum section. Its New L1 facts mirror [status.md](../../docs/reference/status.md); update both
  together. The terminal demo is `docs/media/demo.svg`, bundled at build time, so `pnpm record-demo` updates
  the page too.
- `/token/` (`token/index.html`): the token's contract address, settings, tax split, addresses, our rules, what we
  still have to check on chain and the disclosures log. The token's values live in `token.config.json` and fill
  every `{{NAME}}` marker on every page (nav link, home band, footer). `vite build` refuses while any value is
  empty or malformed; `TOKEN_DRAFT=1` previews with `[NAME]` placeholders. Ship only on launch day.
- `/scan/` (`scan/index.html`): the post-quantum readiness scanner as a static page. Paste a contract address
  (BNB Smart Chain, BSC Testnet, New L1, or any RPC that allows browser requests) or Solidity source and get
  the same findings as `atomickit scan`.

Scanner details:

- Runs entirely in the browser. Requests go only to the RPC the user picks (`eth_chainId`, `eth_getCode`,
  `newl1_getKey`). Pasted source never leaves the page.
- Shareable results: `#network=bsc&address=0x…` runs the check on load.
- Downloads JSON and SARIF.
- Uses the scanner's own source (`packages/scanner/src`), so the web page and the CLI cannot drift apart.

```bash
pnpm web          # dev server
pnpm web:build    # static files in apps/web/dist
```

Deploy: run the `site` workflow (GitHub Pages) once the repository is public and Pages is enabled.

Known limit: New L1 Devnet-2's RPC does not send CORS headers, so browsers cannot call it. The page says so and
points to the CLI.
