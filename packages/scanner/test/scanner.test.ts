import { describe, expect, it } from "vitest";
import { scanSource, scanBytecode, disassemble, buildReport, toSarif, toText } from "../src/index.js";

const SOL = `
pragma solidity ^0.8.20;
contract Vault {
  // ecrecover(h, v, r, s) in a comment must not count
  function claim(bytes32 h, bytes calldata signature) external {
    require(signature.length == 65, "bad sig");
    address s = ecrecover(h, 27, bytes32(0), bytes32(0));
    require(tx.origin == msg.sender);
  }
  function permit(address o, address sp, uint256 v, uint256 d, uint8 vv, bytes32 r, bytes32 ss) external {}
}`;

describe("source scanner", () => {
  const f = scanSource("Vault.sol", SOL);
  const ids = f.map((x) => x.id);
  it("finds ecrecover, 65-byte checks, tx.origin, permit and missing EIP-1271", () => {
    expect(ids).toEqual(expect.arrayContaining(["PQ001", "PQ002", "PQ003", "PQ005", "PQ006"]));
  });
  it("ignores comments", () => {
    expect(f.filter((x) => x.id === "PQ001").map((x) => x.location.line)).toEqual([7]);
  });
  it("does not flag missing EIP-1271 when isValidSignature exists", () => {
    const g = scanSource("A.sol", SOL + "\ninterface X { function isValidSignature(bytes32, bytes memory) external view returns (bytes4); }");
    expect(g.map((x) => x.id)).not.toContain("PQ005");
  });
  it("flags off-chain address-from-pubkey and recover helpers", () => {
    const g = scanSource("w.ts", `const a = publicKeyToAddress(pk);\nconst b = await recoverMessageAddress({ message, signature });`);
    expect(g.map((x) => x.id)).toEqual(expect.arrayContaining(["PQ007", "PQ001"]));
  });
});

describe("bytecode scanner", () => {
  // PUSH1 0x01 ; GAS ; STATICCALL ; ORIGIN ; PUSH4 d505accf ; STOP
  const hex = "0x6001" + "5a" + "fa" + "32" + "63d505accf" + "00";
  it("disassembles push data", () => {
    expect(disassemble(Buffer.from(hex.slice(2), "hex")).map((i) => i.op)).toEqual([0x60, 0x5a, 0xfa, 0x32, 0x63, 0x00]);
  });
  it("detects ecrecover, ORIGIN, permit selector and missing EIP-1271", () => {
    expect(scanBytecode("c", hex).map((x) => x.id)).toEqual(expect.arrayContaining(["PQ001", "PQ006", "PQ003", "PQ005"]));
  });
  it("does not treat PUSH data as opcodes", () => {
    // PUSH2 0x32fa contains ORIGIN and STATICCALL bytes as data only
    expect(scanBytecode("c", "0x6132fa00")).toEqual([]);
  });
  it("reports empty code as info", () => {
    expect(scanBytecode("eoa", "0x")[0]?.severity).toBe("info");
  });
});

describe("reports", () => {
  const r = buildReport(["Vault.sol"], scanSource("Vault.sol", SOL));
  it("summarizes and sorts by severity", () => {
    expect(r.summary.high).toBeGreaterThan(0);
    expect(r.findings[0]?.severity).toBe("high");
  });
  it("emits SARIF 2.1.0 and text", () => {
    const s = toSarif(r) as { version: string; runs: { results: unknown[] }[] };
    expect(s.version).toBe("2.1.0");
    expect(s.runs[0]?.results.length).toBe(r.findings.length);
    expect(toText(r)).toContain("PQ readiness:");
  });
});
