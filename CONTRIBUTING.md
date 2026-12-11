# Contributing

```bash
pnpm install   # pnpm downloads Node 22 automatically (devEngines)
pnpm build
pnpm test
```

Rules of the road:

- **Label every unpublished fact.** New L1 is a devnet and much of it is undocumented. If a value comes from a draft BEP, an unmerged docs PR or a forum post, say so in code comments and in `docs/reference/status.md`.
- **No hardcoded chain IDs or precompile addresses** outside `packages/profiles`.
- **Never claim atomicity you cannot verify.** 0x76 batches are all-or-nothing; Gateway bundles are only ordered and contiguous.
- Add a test for every scanner rule change, including a false-positive case.
