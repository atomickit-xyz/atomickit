# Security

This project is pre-1.0 and targets **devnets only**. Do not use it with keys that control real value.

- `atomickit keygen --out` writes an encrypted keystore (scrypt + AES-256-GCM, file mode 600). `--insecure-plaintext` writes an unencrypted seed and warns; use it only for throwaway devnet keys.
- JavaScript cannot reliably wipe secrets from memory. Prefer external or hardware signers through the `DigestSigner` interface.
- `@noble/post-quantum` is pinned to an exact version. Known-answer cross-checks against `circl` / `liboqs` are on the roadmap.

Report vulnerabilities privately through GitHub Security Advisories on this repository, not in public issues.
