# BSC post-quantum smart accounts (ERC-4337)

`@onchain-nomad/newl1-sdk` signs UserOperations for accounts built like BNB's
[erc4337-pqc-wallet-demo](https://github.com/bnb-chain/erc4337-pqc-wallet-demo) (`PQAccount.sol`, EntryPoint v0.8).

```ts
import { bscPqOwner, signUserOperationPq, verifyPqUserOpSignature } from "@onchain-nomad/newl1-sdk";

const owner = bscPqOwner("ml-dsa-44", seed32);         // owner.ownerKeyHash -> PQAccountFactory.createAccount
const { hash, userOperation } = await signUserOperationPq(op, { owner, entryPointAddress, chainId: 97 });
verifyPqUserOpSignature("ml-dsa-44", userOperation.signature, hash, owner.ownerKeyHash); // same checks as the contract
```

## Compatibility evidence (Dec 11, 2026)

| Check | Result |
| --- | --- |
| Signature layout `publicKey ‖ signature`, owner `keccak256(publicKey)`, algorithm ids 0 / 1 | Matches `PQAccount.sol` |
| Signing mode: pure FIPS 204/205, empty context, over the 32-byte userOpHash | Matches the demo's `@noble/post-quantum` 0.6.1 calls |
| SDK signatures verify in noble 0.6.1, and 0.6.1 signatures verify in the SDK | ✅ all three schemes |
| ML-DSA-44 vs **dilithium-py** (independent implementation) | ✅ byte-identical keys and deterministic signatures (`pnpm kat`, CI job `kat`) |
| SLH-DSA vs an independent implementation | ✅ SHA2-128s and SHAKE-128s keys and deterministic signatures byte-identical to the Rust `fips205` crate (`cargo test` in `rust/`, CI job `rust`) |
| userOpHash | viem `getUserOperationHash` v0.8 (EIP-712), computed locally |
| Precompile verification on BSC Testnet | ⚠️ precompiles not active yet (`newl1 doctor --profile bsc-testnet`) |

## Bundler compatibility notes

| | ML-DSA-44 | SLH-DSA-SHA2-128s | ECDSA (reference) |
| --- | --- | --- | --- |
| `userOp.signature` bytes | 3,732 (1,312 + 2,420) | 7,888 (32 + 7,856) | 65 |
| Calldata gas for the signature (16 gas per non-zero byte, upper bound) | ≈ 60,000 | ≈ 126,000 | ≈ 1,040 |
| Precompile verify gas (BEP-736 draft) | 10,000 | 60,000 | 3,000 (`ecrecover`) |
| Demo's starting gas values | `verificationGasLimit` 490,000, `preVerificationGas` 500,000, then bundler estimate + margins (10k / 10k / 16k) | same | — |

- **Size limits.** Some bundlers cap UserOperation size or `preVerificationGas`. SLH-DSA operations are about 8 KB before calldata: check the bundler's limits first (`pqUserOpSignatureBytes(scheme)`).
- **Estimation needs a valid-length signature.** Estimate with a real signature (the demo signs a draft first), not a 65-byte dummy, or `preVerificationGas` comes out far too low.
- **Precompile addresses are config.** BEP-736 text says 0x101/0x102; the BSC client PR and the demo use 0x71/0x72. The SDK reads them from the profile (`verifyViaPrecompile`), and `doctor` probes both with a known-answer call.
- **Hybrid safety.** The account is only post-quantum if every control path is: an ECDSA admin or recovery key defeats it. `newl1 scan --key-id` reports classical keys on New L1 accounts (PQ010).
