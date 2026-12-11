# Security

This project is pre-1.0 and targets **devnets only**. Do not use it with keys that control real value.

- `newl1 keygen --out` writes an **unencrypted** 32-byte seed (file mode 600). An encrypted keystore is on the roadmap.
- JavaScript cannot reliably wipe secrets from memory. Prefer external or hardware signers through the `DigestSigner` interface.
- `@noble/post-quantum` is pinned to an exact version. Known-answer cross-checks against `circl` / `liboqs` are on the roadmap.

Report vulnerabilities privately through GitHub Security Advisories on this repository, not in public issues.
