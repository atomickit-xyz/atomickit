#!/usr/bin/env node
// Automated part of docs/smoke-checklist.md (sections A, B and D).
// Usage: pnpm smoke [--network] [--skip-build]
//   --network        also run live BSC Testnet checks, and Devnet-3 checks if NEWL1_RPC is set
//   NEWL1_RPC        Devnet-3 RPC URL; NEWL1_GATEWAY optional Gateway URL
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = join(root, "packages/cli/dist/index.js");
const args = new Set(process.argv.slice(2));
const network = args.has("--network");
const tmp = mkdtempSync(join(tmpdir(), "newl1-smoke-"));

let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok    ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`  FAIL  ${name}\n        ${String(e.message ?? e).split("\n").slice(0, 4).join("\n        ")}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/** Run the CLI; returns { code, out } without throwing on non-zero exit. */
function cli(...a) {
  const r = spawnSync(process.execPath, [cliPath, ...a], { cwd: root, encoding: "utf8", timeout: 90_000 });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}

function run(cmd, a) {
  execFileSync(cmd, a, { cwd: root, stdio: "pipe", encoding: "utf8" });
}

console.log("A. Build and unit tests");
if (!args.has("--skip-build")) {
  check("build", () => run("pnpm", ["run", "build"]));
  check("unit tests", () => run("pnpm", ["test"]));
} else console.log("  skip  build and tests (--skip-build)");

console.log("B. CLI (offline)");
const pkgVersion = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8")).version;
check("--version prints package version", () => {
  const r = cli("--version");
  assert(r.code === 0 && r.out.trim() === pkgVersion, `got "${r.out.trim()}", want ${pkgVersion}`);
});
check("--help lists every command", () => {
  const r = cli("--help");
  for (const c of ["profiles", "doctor", "scan", "keygen", "limits", "bundle-check"]) assert(r.out.includes(c), `missing ${c}`);
});
check("profiles lists all networks", () => {
  const r = cli("profiles");
  for (const p of ["newl1-devnet-3", "newl1-devnet-2 (deprecated)", "bsc-testnet"]) assert(r.out.includes(p), `missing ${p}`);
});
check("limits shows 0x76 and bundle limits", () => {
  const r = cli("limits");
  for (const s of ["calls 1-64", "131072 B", "16777216", "max 32 txs", "5000000", "260096 B"]) assert(r.out.includes(s), `missing "${s}"`);
});
check("keygen ml-dsa-44 sizes", () => {
  const r = cli("keygen", "--scheme", "ml-dsa-44");
  assert(r.code === 0 && r.out.includes("1312 B") && r.out.includes("2420 B"), r.out);
});
check("keygen slh-dsa-sha2-128s sizes", () => {
  const r = cli("keygen", "--scheme", "slh-dsa-sha2-128s");
  assert(r.code === 0 && r.out.includes("32 B") && r.out.includes("7856 B"), r.out);
});
check("keygen --out writes a mode-600 file", () => {
  const f = join(tmp, "k.json");
  const r = cli("keygen", "--out", f);
  assert(r.code === 0, r.out);
  assert((statSync(f).mode & 0o777) === 0o600, `mode ${(statSync(f).mode & 0o777).toString(8)}`);
});
check("scan examples finds PQ001 PQ002 PQ005 PQ006", () => {
  const r = cli("scan", "examples");
  for (const id of ["PQ001", "PQ002", "PQ005", "PQ006"]) assert(r.out.includes(id), `missing ${id}`);
});
check("scan --fail-on high exits 1", () => {
  const r = cli("scan", "examples", "--fail-on", "high");
  assert(r.code === 1, `exit ${r.code}`);
});
check("scan --format sarif is SARIF 2.1.0", () => {
  const r = cli("scan", "examples", "--format", "sarif");
  const s = JSON.parse(r.out);
  assert(s.version === "2.1.0" && s.runs[0].results.length > 0, "bad SARIF");
});
check("scan --format json summary matches text", () => {
  const j = JSON.parse(cli("scan", "examples", "--format", "json").out);
  const t = cli("scan", "examples").out;
  assert(t.includes(`${j.summary.high} high, ${j.summary.medium} medium`), "summary mismatch");
});
check("bundle-check passes 2 txs, fails 33", () => {
  const ok = join(tmp, "ok.json");
  const bad = join(tmp, "bad.json");
  writeFileSync(ok, JSON.stringify(["0x02f8", "0x02f9"]));
  writeFileSync(bad, JSON.stringify(Array(33).fill("0x02f8")));
  assert(cli("bundle-check", ok).code === 0, "2-tx bundle should pass");
  const r = cli("bundle-check", bad);
  assert(r.code === 1 && r.out.includes("BUNDLE_TOO_MANY_TXS"), r.out);
});
check("doctor on Devnet-3 without RPC exits 1", () => {
  const r = cli("doctor");
  assert(r.code === 1 && r.out.includes("No RPC URL"), r.out);
});
check("codec-probe without --rpc fails", () => {
  const r = cli("codec-probe");
  assert(r.code === 1 && r.out.includes("--rpc"), r.out);
});
check("unknown command exits 2", () => {
  assert(cli("nope").code === 2, "expected exit 2");
});

if (network) {
  console.log("B. CLI (live BSC Testnet)");
  check("doctor bsc-testnet passes with chain 97 and pinned genesis", () => {
    const r = cli("doctor", "--profile", "bsc-testnet", "--json");
    const j = JSON.parse(r.out);
    assert(r.code === 0 && j.capabilities.chainId === 97, r.out.slice(0, 300));
    const g = j.checks.find((c) => c.name === "genesis");
    assert(g?.status === "pass", `genesis ${g?.status}: ${g?.detail}`);
  });
  check("scan --address on BSC Testnet (WBNB) runs", () => {
    const r = cli("scan", "--address", "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd", "--rpc", "https://data-seed-prebsc-1-s1.bnbchain.org:8545", "--format", "json");
    assert(r.code === 0, r.out.slice(0, 300));
    JSON.parse(r.out);
  });

  if (process.env.NEWL1_RPC) {
    console.log("D. Devnet-3 live");
    const extra = process.env.NEWL1_GATEWAY ? ["--gateway", process.env.NEWL1_GATEWAY] : [];
    const r = cli("doctor", "--profile", "newl1-devnet-3", "--rpc", process.env.NEWL1_RPC, ...extra, "--json");
    let j = null;
    check("doctor reaches Devnet-3", () => {
      j = JSON.parse(r.out);
      assert(j.capabilities.chainId !== null, "no chain ID");
    });
    if (j) {
      console.log(`        chainId=${j.capabilities.chainId} genesis=${j.capabilities.genesisHash} client=${j.capabilities.clientVersion}`);
      console.log(`        newl1 methods=${JSON.stringify(j.capabilities.newl1Methods)} gateway=${j.capabilities.gatewayReachable}`);
      check("at least one newl1_* method present", () => assert(Object.values(j.capabilities.newl1Methods).some(Boolean), "none"));
    }
    check("codec-probe: root and access-key 0x76 decode", () => {
      const c = cli("codec-probe", "--rpc", process.env.NEWL1_RPC, "--json");
      const res = JSON.parse(c.out.slice(c.out.indexOf("[")));
      for (const v of ["root-secp256k1", "access-key-secp256k1"]) {
        const x = res.find((y) => y.variant === v);
        assert(x?.verdict === "decoded", `${v}: ${x?.verdict} (${x?.nodeMessage})`);
      }
      const pq = res.find((y) => y.variant === "pq-access-key");
      console.log(`        pq-access-key: ${pq?.verdict} (${pq?.nodeMessage})`);
    });
  } else console.log("D. Devnet-3 live: skipped (set NEWL1_RPC)");
} else console.log("Live checks skipped (pass --network)");

rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log("Failed: " + failures.join("; "));
  process.exit(1);
}
