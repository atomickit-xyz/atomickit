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

import { parseSuppressions, isSuppressed, matchesAny, scanPath } from "../src/index.js";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("suppression", () => {
  it("same-line and next-line comments, all or listed rules", () => {
    const src = [
      "contract C {",
      "  function a(bytes32 h) external { ecrecover(h, 27, 0, 0); } // atomickit-scan-ignore PQ001",
      "  // atomickit-scan-ignore",
      "  function b() external { require(tx.origin == msg.sender); }",
      "  function c(bytes32 h) external { ecrecover(h, 27, 0, 0); } // atomickit-scan-ignore PQ006",
      "}",
    ].join("\n");
    const ids = scanSource("C.sol", src).map((f) => `${f.id}@${f.location.line}`);
    expect(ids).not.toContain("PQ001@2");
    expect(ids).not.toContain("PQ006@4");
    expect(ids).toContain("PQ001@5"); // only PQ006 suppressed on line 5
  });
  it("file-level suppression", () => {
    const s = parseSuppressions("// atomickit-scan-ignore-file PQ006\nx");
    expect(isSuppressed(s, "PQ006", 99)).toBe(true);
    expect(isSuppressed(s, "PQ001", 99)).toBe(false);
    expect(scanSource("D.sol", "// atomickit-scan-ignore-file\nfunction f(bytes32 h){ecrecover(h,27,0,0);}")).toEqual([]);
  });
  it("glob matching", () => {
    expect(matchesAny("a/test/X.sol", ["**/test/**"])).toBe(true);
    expect(matchesAny("a/src/X.sol", ["**/test/**"])).toBe(false);
    expect(matchesAny("src/Mock.sol", ["*Mock*.sol"])).toBe(true);
    expect(matchesAny("src/Vault.sol", ["src/?ault.sol"])).toBe(true);
  });
  it("--ignore skips matching files", async () => {
    const d = mkdtempSync(join(tmpdir(), "scan-"));
    mkdirSync(join(d, "mocks"));
    writeFileSync(join(d, "mocks", "M.sol"), "function f(bytes32 h){ecrecover(h,27,0,0);}");
    writeFileSync(join(d, "V.sol"), "function f(bytes32 h){ecrecover(h,27,0,0);}");
    const all = await scanPath(d);
    const some = await scanPath(d, { ignore: ["**/mocks/**"] });
    expect(all.length).toBeGreaterThan(some.length);
    expect(some.every((f) => !f.location.path.includes("mocks"))).toBe(true);
  });
});

import { scanAccountKeys } from "../src/index.js";
import { createServer } from "node:http";

describe("onchain key check (PQ010)", () => {
  it("flags classical keys, admin as high, ignores unregistered and revoked", async () => {
    const zero = { sigType: "0x0", expiry: "0x0", isRevoked: false, isAdmin: false, scoped: false, spendLimit: "0x0", spendPeriod: "0x0", spent: "0x0" };
    const keys: Record<string, object> = {
      "0x00000000000000000000000000000000000000a1": { ...zero, sigType: "0x1", expiry: "0xffffffffffffffff", scoped: true },
      "0x00000000000000000000000000000000000000a2": { ...zero, isAdmin: true },
      "0x00000000000000000000000000000000000000a3": { ...zero, sigType: "0x2", isRevoked: true },
    };
    const server = createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        const { id, params } = JSON.parse(b);
        res.end(JSON.stringify({ jsonrpc: "2.0", id, result: keys[params[1]] ?? zero }));
      });
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const f = await scanAccountKeys(url, "0x00000000000000000000000000000000000000ff", [...Object.keys(keys), "0x00000000000000000000000000000000000000a4"]);
    server.close();
    expect(f.map((x) => [x.id, x.severity])).toEqual([["PQ010", "medium"], ["PQ010", "high"]]);
    expect(f[0]!.evidence).toContain("p256");
  });
});

describe("bytecode selector forms", () => {
  // PUSH1 0x01 ... STATICCALL = ecrecover; then the EIP-1271 magic value in the given form.
  const ecrecover = "6001" + "5a" + "fa";
  it("finds isValidSignature as PUSH4", () => {
    const f = scanBytecode("c", "0x" + ecrecover + "631626ba7e");
    expect(f.map((x) => x.id)).not.toContain("PQ005");
  });
  it("finds isValidSignature as a left-aligned PUSH32 bytes4 constant (Permit2 style)", () => {
    const f = scanBytecode("c", "0x" + ecrecover + "7f1626ba7e" + "00".repeat(28));
    expect(f.map((x) => x.id)).not.toContain("PQ005");
  });
  it("still reports PQ005 when the constant is not a padded selector", () => {
    const f = scanBytecode("c", "0x" + ecrecover + "7f1626ba7e" + "11".repeat(28));
    expect(f.map((x) => x.id)).toContain("PQ005");
  });
});
