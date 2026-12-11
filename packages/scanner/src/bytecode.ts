import { RULES, type Rule } from "./rules.js";
import type { Finding } from "./report.js";

const OP = { STATICCALL: 0xfa, ORIGIN: 0x32, EXTCODESIZE: 0x3b, PUSH0: 0x5f, PUSH1: 0x60, PUSH4: 0x63, PUSH32: 0x7f } as const;

/** Function selectors that point at ECDSA-based approval flows or EIP-1271. */
const SELECTORS: Record<string, { label: string; kind: "permit" | "eip1271" }> = {
  d505accf: { label: "permit(address,address,uint256,uint256,uint8,bytes32,bytes32)", kind: "permit" },
  "7ecebe00": { label: "nonces(address)", kind: "permit" },
  "3644e515": { label: "DOMAIN_SEPARATOR()", kind: "permit" },
  "1626ba7e": { label: "isValidSignature(bytes32,bytes)", kind: "eip1271" },
};

interface Instr {
  pc: number;
  op: number;
  push?: string;
}

/** Disassemble runtime bytecode, skipping PUSH data and the trailing CBOR metadata. */
export function disassemble(code: Uint8Array): Instr[] {
  const out: Instr[] = [];
  let end = code.length;
  // Solidity appends CBOR metadata; its length is in the last 2 bytes.
  if (code.length > 2) {
    const metaLen = (code[code.length - 2]! << 8) | code[code.length - 1]!;
    if (metaLen + 2 <= code.length && code[code.length - 2 - metaLen] === 0xa2) end = code.length - 2 - metaLen;
  }
  for (let pc = 0; pc < end; pc++) {
    const op = code[pc]!;
    if (op >= OP.PUSH1 && op <= OP.PUSH32) {
      const n = op - OP.PUSH1 + 1;
      const data = code.subarray(pc + 1, pc + 1 + n);
      out.push({ pc, op, push: Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("") });
      pc += n;
    } else out.push({ pc, op });
  }
  return out;
}

/**
 * Heuristic bytecode scan. STATICCALL to precompile 0x01 shows up as a PUSH of 0x01
 * shortly before STATICCALL (the address is usually the second stack arg).
 */
export function scanBytecode(label: string, hex: string): Finding[] {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (h.length === 0)
    return [{ id: "PQ000", title: "No code at address", severity: "info", why: "EOA or not deployed; nothing to scan.", location: { path: label, line: 0 }, evidence: "eth_getCode returned 0x" }];
  if (h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) throw new Error(`${label}: bytecode is not valid hex`);
  const code = new Uint8Array(h.length / 2);
  for (let i = 0; i < code.length; i++) code[i] = Number.parseInt(h.slice(i * 2, i * 2 + 2), 16);
  const ins = disassemble(code);
  const findings: Finding[] = [];
  const at = (pc: number, evidence: string, rule: Rule) =>
    findings.push({ ...rule, location: { path: label, line: 0, pc }, evidence });

  let sawEcrecover = false;
  let has1271 = false;
  let hasPermit = false;
  ins.forEach((x, i) => {
    if (x.op === OP.STATICCALL) {
      const window = ins.slice(Math.max(0, i - 8), i);
      if (window.some((w) => w.push !== undefined && /^0*1$/.test(w.push) && w.op === OP.PUSH1)) {
        if (!sawEcrecover) at(x.pc, "STATICCALL to precompile 0x01 (ecrecover)", RULES.ECRECOVER);
        sawEcrecover = true;
      }
    }
    if (x.op === OP.ORIGIN) at(x.pc, "ORIGIN opcode (tx.origin)", RULES.TX_ORIGIN);
    if (x.op === OP.EXTCODESIZE) at(x.pc, "EXTCODESIZE (possible isContract / EOA gate)", { ...RULES.TX_ORIGIN, severity: "low" });
    // Selectors appear as PUSH4, or as a left-aligned bytes4 constant (PUSH32 selector || 28 zero bytes).
    const sel = x.push === undefined ? undefined : x.push.length === 8 ? x.push : /^[0-9a-f]{8}0{56}$/.test(x.push) ? x.push.slice(0, 8) : undefined;
    if (sel && SELECTORS[sel]) {
      const s = SELECTORS[sel]!;
      if (s.kind === "eip1271") has1271 = true;
      else if (!hasPermit) {
        hasPermit = true;
        at(x.pc, `selector 0x${sel} ${s.label}`, RULES.PERMIT);
      }
    }
  });
  if (sawEcrecover && !has1271) at(0, "ecrecover used; no isValidSignature selector found", RULES.NO_EIP1271);
  // Collapse repeated ORIGIN / EXTCODESIZE hits to the first of each.
  const seen = new Set<string>();
  return findings.filter((f) => {
    const k = f.id + f.evidence;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
