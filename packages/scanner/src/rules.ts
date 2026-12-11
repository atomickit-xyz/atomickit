export type Severity = "high" | "medium" | "low" | "info";

export interface Rule {
  id: string;
  title: string;
  severity: Severity;
  /** Why it matters once accounts sign with post-quantum keys. */
  why: string;
}

/** Checks from the design doc. Severity is advisory. */
export const RULES = {
  ECRECOVER: {
    id: "PQ001",
    title: "ecrecover / ECDSA.recover",
    severity: "high",
    why: "A PQ signature cannot be recovered to an address. Verify against a registered key or EIP-1271 instead.",
  },
  SIG_LEN_65: {
    id: "PQ002",
    title: "Fixed 64/65-byte signature assumption",
    severity: "high",
    why: "ML-DSA-44 signatures are 2,420 B and SLH-DSA-SHA2-128s 7,856 B.",
  },
  PERMIT: {
    id: "PQ003",
    title: "EIP-2612 permit / EIP-712 off-chain approvals",
    severity: "medium",
    why: "Off-chain approvals are ECDSA-signed; PQ accounts need EIP-1271 paths.",
  },
  PERMIT2: {
    id: "PQ004",
    title: "Permit2 usage",
    severity: "medium",
    why: "Permit2 signatures are ECDSA unless the owner is an EIP-1271 contract.",
  },
  NO_EIP1271: {
    id: "PQ005",
    title: "Signature checks without EIP-1271 support",
    severity: "medium",
    why: "PQ smart accounts on BSC verify through isValidSignature (0x1626ba7e). Without it they are locked out.",
  },
  TX_ORIGIN: {
    id: "PQ006",
    title: "tx.origin / EOA-only gate",
    severity: "medium",
    why: "Delegated or PQ-keyed accounts may fail EOA-only checks (tx.origin == msg.sender, extcodesize == 0).",
  },
  ADDR_FROM_PUBKEY: {
    id: "PQ007",
    title: "Address derived from public key",
    severity: "high",
    why: "On New L1, PQ keys keep the old address, so address = keccak(pubkey)[12:] no longer holds.",
  },
  GAS_3000: {
    id: "PQ008",
    title: "Hardcoded ecrecover gas or small signature budgets",
    severity: "low",
    why: "ML-DSA-44 verify costs 10,000 gas, SLH-DSA 60,000; a PQ tx is ~2.5 KB vs ~110 B.",
  },
  SECP_ONLY_KEYS: {
    id: "PQ009",
    title: "secp256k1-only key handling",
    severity: "low",
    why: "Signer interfaces must carry the scheme and key length.",
  },
  CLASSICAL_KEY: {
    id: "PQ010",
    title: "Classical access key on the account",
    severity: "medium",
    why: "An account stays post-quantum safe only if every key that can sign for it is PQ. A secp256k1, P256 or WebAuthn access key (or admin key) is a classical path in.",
  },
} as const satisfies Record<string, Rule>;

export type RuleKey = keyof typeof RULES;
