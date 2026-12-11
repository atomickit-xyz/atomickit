import { RULES, type RuleKey } from "./rules.js";
import type { Finding } from "./report.js";
import { isSuppressed, parseSuppressions } from "./suppress.js";

interface Pattern {
  rule: RuleKey;
  re: RegExp;
  /** Only apply to these file extensions. */
  ext?: string[];
}

const SOL = [".sol"];
const OFFCHAIN = [".ts", ".js", ".mjs", ".cjs", ".tsx", ".jsx", ".py", ".go", ".rs"];

const PATTERNS: Pattern[] = [
  { rule: "ECRECOVER", re: /\becrecover\s*\(/, ext: SOL },
  { rule: "ECRECOVER", re: /\bECDSA\s*\.\s*(recover|tryRecover)\s*\(/, ext: SOL },
  { rule: "ECRECOVER", re: /\b(recoverAddress|recoverMessageAddress|recoverTypedDataAddress|verifyMessage|ecrecover)\s*\(/, ext: OFFCHAIN },
  { rule: "SIG_LEN_65", re: /\b(signature|sig)\s*\.\s*length\s*(==|!=|<|>|<=|>=|===|!==)\s*6[45]\b/i },
  { rule: "SIG_LEN_65", re: /\bbytes65\b/ },
  { rule: "SIG_LEN_65", re: /\b(signature|sig)\w*\s*\.\s*slice\s*\(\s*0\s*,\s*6[45]\s*\)/i, ext: OFFCHAIN },
  { rule: "PERMIT", re: /\bfunction\s+permit\s*\(|\bDOMAIN_SEPARATOR\b|\bERC20Permit\b|\bEIP712\b/, ext: SOL },
  { rule: "PERMIT", re: /\bsignTypedData\s*\(/, ext: OFFCHAIN },
  { rule: "PERMIT2", re: /\bPermit2\b|\bIAllowanceTransfer\b|\bISignatureTransfer\b|0x000000000022D473030F116dDEE9F6B43aC78BA3/i },
  { rule: "TX_ORIGIN", re: /\btx\.origin\b/, ext: SOL },
  { rule: "TX_ORIGIN", re: /\.code\.length\s*==\s*0|\bextcodesize\b|\bisContract\s*\(/, ext: SOL },
  { rule: "ADDR_FROM_PUBKEY", re: /\b(publicKeyToAddress|computeAddress|pubToAddress|publicToAddress)\s*\(/, ext: OFFCHAIN },
  { rule: "ADDR_FROM_PUBKEY", re: /keccak256\s*\(\s*(pub|publicKey|pubkey)\w*.*\)\s*\.\s*slice\s*\(\s*-\s*20|\[\s*12\s*:\s*\]/i, ext: OFFCHAIN },
  { rule: "GAS_3000", re: /\b3_?000\b.*\b(ecrecover|precompile|gas)\b|\b(ecrecover|precompile)\b.*\b3_?000\b/i },
  { rule: "SECP_ONLY_KEYS", re: /\bsecp256k1\b/, ext: OFFCHAIN },
];

const EIP1271_RE = /\bisValidSignature\b|\bSignatureChecker\b|\bIERC1271\b|0x1626ba7e/i;

export function scanSource(path: string, text: string): Finding[] {
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  const findings: Finding[] = [];
  const lines = text.split(/\r?\n/);
  let inBlockComment = false;
  lines.forEach((rawLine, i) => {
    let line = rawLine;
    // Strip comments cheaply so commented-out code does not count.
    if (inBlockComment) {
      const end = line.indexOf("*/");
      if (end === -1) return;
      line = line.slice(end + 2);
      inBlockComment = false;
    }
    line = line.replace(/\/\*.*?\*\//g, "");
    const open = line.indexOf("/*");
    if (open !== -1) {
      line = line.slice(0, open);
      inBlockComment = true;
    }
    line = line.replace(/\/\/.*$/, "");
    if (ext === ".py") line = line.replace(/#.*$/, "");
    for (const p of PATTERNS) {
      if (p.ext && !p.ext.includes(ext)) continue;
      if (p.re.test(line)) findings.push({ ...RULES[p.rule], location: { path, line: i + 1 }, evidence: rawLine.trim().slice(0, 200) });
    }
  });

  // File-level: Solidity that verifies signatures but has no EIP-1271 path.
  if (ext === ".sol" && findings.some((f) => f.id === RULES.ECRECOVER.id) && !EIP1271_RE.test(text)) {
    findings.push({ ...RULES.NO_EIP1271, location: { path, line: 1 }, evidence: "ecrecover used, no isValidSignature / SignatureChecker found" });
  }
  const sup = parseSuppressions(text);
  return dedupe(findings).filter((f) => !isSuppressed(sup, f.id, f.location.line));
}

function dedupe(f: Finding[]): Finding[] {
  const seen = new Set<string>();
  return f.filter((x) => {
    const k = `${x.id}:${x.location.path}:${x.location.line}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
