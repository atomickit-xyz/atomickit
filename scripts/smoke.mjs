#!/usr/bin/env node
// Automated part of docs/smoke-checklist.md.
// Usage: pnpm smoke [--network] [--skip-build] [--skip-rust] [--full]
//   --network        live BSC Testnet checks, E's dependency audit, and D if NEWL1_RPC is set
//   --skip-rust      skip F (the Rust port; also skipped when cargo is not installed)
//   --full           also C (pnpm pack-test) and the ML-DSA known-answer check (pnpm kat, needs dilithium-py)
//   NEWL1_RPC        New L1 RPC URL for section D; NEWL1_GATEWAY optional Gateway URL
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync, rmSync } from "node:fs";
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

function run(cmd, a, env = {}) {
  return execFileSync(cmd, a, { cwd: root, stdio: "pipe", encoding: "utf8", env: { ...process.env, ...env } });
}

function cliEnv(env, ...a) {
  const r = spawnSync(process.execPath, [cliPath, ...a], { cwd: root, encoding: "utf8", timeout: 90_000, env: { ...process.env, ...env } });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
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
  for (const c of ["profiles", "doctor", "scan", "keygen", "limits", "bundle-check", "codec-probe", "registry", "send", "sim", "bundle", "keys"]) assert(r.out.includes(c), `missing ${c}`);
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
check("keygen without a password and no TTY fails instead of writing plaintext", () => {
  const f = join(tmp, "nopw.json");
  const r = cliEnv({ NEWL1_PASSWORD: "" }, "keygen", "--out", f);
  assert(r.code !== 0, "wrote a key without a password");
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
check("doctor on a profile without RPC exits 1", () => {
  // Devnet-3 as it was before its values were published (the built-in gets filled on day one).
  const f = join(tmp, "unfilled.json");
  const profilesUrl = new URL(`file://${join(root, "packages/profiles/dist/index.js")}`).href;
  const p = JSON.parse(execFileSync(process.execPath, ["-e", `import(${JSON.stringify(profilesUrl)}).then((m) => console.log(JSON.stringify(m.newl1Devnet3)))`], { encoding: "utf8" }));
  writeFileSync(f, JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), profiles: [{ ...p, chainId: null, rpcUrls: [], genesisHash: null }] }));
  const r = cli("doctor", "--registry", f);
  assert(r.code === 1 && r.out.includes("No RPC URL"), r.out);
});
const PW = { NEWL1_PASSWORD: "smoke-test-password" };
check("keygen --out writes an encrypted keystore (no plaintext secret)", () => {
  const f = join(tmp, "enc.json");
  const r = cliEnv(PW, "keygen", "--scheme", "secp256k1", "--out", f);
  assert(r.code === 0, r.out);
  const ks = JSON.parse(readFileSync(f, "utf8"));
  assert(ks.kind === "newl1-keystore" && ks.kdf.name === "scrypt" && ks.cipher.name === "aes-256-gcm", "bad keystore");
  assert(!("seed" in ks), "plaintext seed present");
  assert((statSync(f).mode & 0o777) === 0o600, "mode not 600");
});
check("keygen --insecure-plaintext is opt-in", () => {
  const f = join(tmp, "plain.json");
  assert(cli("keygen", "--out", f, "--insecure-plaintext").out.includes("UNENCRYPTED"), "no warning");
});
check("registry sign / verify; untrusted signer rejected on load", () => {
  const key = join(tmp, "enc.json");
  const reg = join(tmp, "reg.json");
  writeFileSync(reg, JSON.stringify({ version: 1, updatedAt: "2026-12-14T00:00:00Z", profiles: [{ id: "newl1-devnet-3", name: "New L1 Devnet-3", kind: "newl1", deprecated: false, chainId: 4242, rpcUrls: ["https://rpc.example"], wsUrls: [], explorerUrl: null, gatewayUrl: null, genesisHash: null, nativeCurrency: { name: "BNB", symbol: "tBNB", decimals: 18 }, pqPrecompiles: null, status: {}, notes: [], sources: [] }] }));
  assert(cliEnv(PW, "registry", "sign", reg, "--key", key).code === 0, "sign failed");
  const signer = JSON.parse(readFileSync(reg, "utf8")).signature.signer;
  assert(cli("registry", "verify", reg, "--signer", signer).code === 0, "verify failed");
  assert(cli("registry", "verify", reg, "--signer", "0x0000000000000000000000000000000000000001").code === 1, "untrusted accepted");
  assert(cliEnv({ NEWL1_TRUSTED_SIGNERS: signer }, "profiles", "--registry", reg).out.includes("4242"), "registry not applied");
  assert(cliEnv({ NEWL1_TRUSTED_SIGNERS: "0x0000000000000000000000000000000000000001" }, "profiles", "--registry", reg).code !== 0, "untrusted registry loaded");
});
check("scan --ignore and inline suppression", () => {
  const all = JSON.parse(cli("scan", "examples", "--format", "json").out).findings.length;
  const none = JSON.parse(cli("scan", "examples", "--format", "json", "--ignore", "**/LegacyVault.sol").out).findings.length;
  assert(all > 0 && none === 0, `all=${all} ignored=${none}`);
});
check("send / sim / keys / bundle validate their arguments", () => {
  assert(cli("send", "--call", "nope").code === 1, "send accepted a bad call");
  assert(cli("sim", "--from", "0x1").code === 1, "sim accepted a bad address");
  assert(cli("keys").code === 1, "keys without args");
  assert(cli("bundle").code === 1, "bundle without file");
});
check("website (landing, status, token and scanner pages) type-checks and builds", () => {
  // The token page's values come from apps/web/token.config.json. A real build needs TICKER and CA; until
  // they are filled it must refuse, and smoke checks the pages with TOKEN_DRAFT=1 placeholders.
  const tokenCfg = JSON.parse(readFileSync(join(root, "apps/web/token.config.json"), "utf8"));
  const filled = Boolean(tokenCfg.TICKER && tokenCfg.CA);
  if (!filled) assert(spawnSync("pnpm", ["web:build"], { cwd: root, encoding: "utf8" }).status !== 0, "the site built without TICKER and CA");
  run("pnpm", ["web:build"], filled ? {} : { TOKEN_DRAFT: "1" });
  const dist = join(root, "apps/web/dist");
  for (const f of ["index.html", "status/index.html", "token/index.html", "scan/index.html"]) assert(existsSync(join(dist, f)), `missing ${f}`);
  const html = readFileSync(join(dist, "index.html"), "utf8");
  for (const s of ["Independent community project", "Devnet only, pre-1.0", 'href="./scan/"']) assert(html.includes(s), `landing page lost "${s}"`);
  const status = readFileSync(join(dist, "status/index.html"), "utf8");
  const token = readFileSync(join(dist, "token/index.html"), "utf8");
  for (const page of [html, status, token]) assert(!/\{\{[A-Z_]+\}\}/.test(page), "a {{MARKER}} was left unfilled");
  if (filled) for (const page of [html, status, token]) assert(!/\[[A-Z_]{3,}\]|<!--(if:|else|end)/.test(page), "a [PLACEHOLDER] or if-block reached a real build");
  for (const page of [html, token]) assert(/not financial advice/i.test(page) && /can go to zero/i.test(page), "token text lost its risk line");
  assert(!/\b(dividends?|yield|passive income|guaranteed)\b/i.test(token.replace(/not guaranteed/gi, "")), "token page uses banned wording");
  for (const page of [html, status]) assert(!/Gateway bundle[^<]{0,40}atomic/i.test(page.replace("never calls a bundle atomic", "")), "a page calls a Gateway bundle atomic");
  const assets = run("ls", [join(dist, "assets")]);
  assert(/demo-[\w-]+\.svg/.test(assets), "demo recording not bundled");
});
check("day-one runner: usage errors exit 2, an unreachable RPC exits 1 with a record", () => {
  const dayOne = (...a) => spawnSync(process.execPath, [join(root, "scripts/day-one.mjs"), ...a], { cwd: root, encoding: "utf8", timeout: 60_000 });
  assert(dayOne().status === 2, "no --rpc should exit 2");
  assert(dayOne("--rpc", "http://127.0.0.1:1/", "--write").status === 2, "--write with plain http should exit 2");
  const out = join(tmp, "day-one");
  const r = dayOne("--rpc", "http://127.0.0.1:1/", "--out", out);
  assert(r.status === 1 && existsSync(join(out, "rpc.json")), `${r.status}: ${r.stderr}`);
});
check("live demo: refuses mainnet and plain http, asks for funds, then passes all 3 steps on a mock node", () => {
  const demo = (...a) => spawnSync(process.execPath, [join(root, "scripts/live-demo.mjs"), ...a], { cwd: root, encoding: "utf8", timeout: 120_000 });
  assert(demo("--rpc", "https://127.0.0.1:1/", "--chain-id", "56").status === 2, "BSC mainnet chain ID should exit 2");
  assert(demo("--rpc", "http://127.0.0.1:1/", "--chain-id", "7777").status === 2, "plain http without --rehearsal should exit 2");
  const port = String(18700 + Math.floor(Math.random() * 200));
  const mock = spawn(process.execPath, [join(root, "scripts/mock-newl1.mjs"), "--port", port], { stdio: "ignore" });
  try {
    const url = `http://127.0.0.1:${port}`;
    const key = join(tmp, "live-demo.key");
    const out = join(tmp, "live-demo");
    const site = join(tmp, "live.json");
    const args = ["--rpc", url, "--gateway", url, "--chain-id", "7777", "--rehearsal", "--key", key, "--out", out, "--site-file", site];
    let first;
    for (let i = 0; i < 40; i++) {
      first = demo(...args);
      if (first.status !== 1 || !/ECONNREFUSED|fetch failed/.test(first.stderr)) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
    assert(first.status === 3, `an unfunded key should exit 3, got ${first.status}: ${first.stderr.slice(-400)}`);
    const address = JSON.parse(readFileSync(key, "utf8")).address;
    const fund = spawnSync("curl", ["-s", "-X", "POST", "-H", "content-type: application/json", "-d", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "mock_fund", params: [address, "1000000000000000000"] }), url], { encoding: "utf8" });
    assert(fund.status === 0 && fund.stdout.includes("result"), `mock_fund failed: ${fund.stdout}${fund.stderr}`);
    const second = demo(...args);
    assert(second.status === 0, `funded run should pass, got ${second.status}: ${second.stderr.slice(-600)}`);
    const rec = JSON.parse(readFileSync(site, "utf8"));
    assert(rec.summary.ok && rec.steps.length === 3 && rec.steps.every((x) => x.ok), "every step should pass");
    assert(rec.steps.find((x) => x.id === "bundle").facts.contiguous === true, "bundle should land contiguous on the mock");
    assert(!JSON.stringify(rec).includes(JSON.parse(readFileSync(key, "utf8")).privateKey.slice(2)), "the site record must not contain the key");
    assert(!/atomic/i.test(rec.steps.find((x) => x.id === "bundle").detail), "the bundle result must not be called atomic");
    assert(rec.rehearsal === true, "a rehearsal record must say so, so the site never shows it");
    const toSite = demo("--rpc", url, "--chain-id", "7777", "--rehearsal", "--key", key, "--out", out, "--publish");
    assert(toSite.status === 2 && /rehearsal on the website/.test(toSite.stderr + toSite.stdout), `a rehearsal must not publish to the real site file, got ${toSite.status}`);
  } finally {
    mock.kill();
  }
});
check("codec-probe without --rpc fails", () => {
  const r = cli("codec-probe");
  assert(r.code === 1 && r.out.includes("--rpc"), r.out);
});
check("unknown command exits 2", () => {
  assert(cli("nope").code === 2, "expected exit 2");
});

// ---------- F. Rust port ----------
const cargoBin = join(process.env.HOME ?? "", ".cargo/bin");
const rustEnv = { PATH: `${cargoBin}:${process.env.PATH}` };
const hasCargo = spawnSync("cargo", ["--version"], { env: { ...process.env, ...rustEnv } }).status === 0;
if (args.has("--skip-rust")) console.log("F. Rust port: skipped (--skip-rust)");
else if (!hasCargo) console.log("F. Rust port: skipped (cargo not installed)");
else {
  console.log("F. Rust port");
  const cargo = (...a) => execFileSync("cargo", a, { cwd: join(root, "rust"), stdio: "pipe", encoding: "utf8", env: { ...process.env, ...rustEnv } });
  check("cargo fmt and clippy, with and without pq", () => {
    cargo("fmt", "--check");
    cargo("clippy", "--all-targets", "--", "-D", "warnings");
    cargo("clippy", "--all-targets", "--no-default-features", "--", "-D", "warnings");
  });
  check("cargo test, with and without pq", () => {
    cargo("test");
    cargo("test", "--no-default-features");
  });
  check("Rust test vectors regenerate unchanged from the TypeScript SDK", () => {
    run("pnpm", ["rust:vectors"]);
    const r = spawnSync("git", ["diff", "--stat", "--exit-code", "rust/newl1/tests/vectors", "rust/newl1/src/profiles.json"], { cwd: root, encoding: "utf8" });
    assert(r.status === 0, `vectors changed:\n${r.stdout}`);
  });
  cargo("build", "-p", "newl1-cli");
  const rustCli = join(root, "rust/target/debug/atomickit");
  const rs = (env, ...a) => {
    const r = spawnSync(rustCli, a, { cwd: root, encoding: "utf8", timeout: 90_000, env: { ...process.env, ...env } });
    return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
  };
  check("Rust CLI gives the same output and exit code as the TypeScript CLI", () => {
    const ok = join(tmp, "ok.json");
    const bad = join(tmp, "bad.json");
    const cases = [["--version"], ["limits"], ["profiles"], ["bundle-check", ok], ["bundle-check", bad], ["doctor"], ["doctor", "--json"], ["doctor", "--profile", "nope"], ["nope"]];
    // Help text differs on purpose in one way: `scan` stays in the TypeScript CLI, and the Rust help says so.
    const noScan = (out) => out.split("\n").filter((l) => l.trim() !== "" && !/scan/.test(l)).join("\n");
    for (const c of cases) {
      const t = cli(...c);
      const r = rs({}, ...c);
      if (c[0] === "nope") {
        t.out = noScan(t.out);
        r.out = noScan(r.out);
      }
      assert(t.code === r.code && t.out === r.out, `atomickit ${c.join(" ")}: exit ${t.code} vs ${r.code}${t.out === r.out ? "" : ", output differs"}`);
    }
  });
  check("keystores work across the TypeScript and Rust CLIs", () => {
    const rk = join(tmp, "rust.json");
    assert(rs(PW, "keygen", "--scheme", "secp256k1", "--out", rk).code === 0, "Rust keygen failed");
    assert((statSync(rk).mode & 0o777) === 0o600, "Rust keystore mode not 600");
    const reg = (name) => {
      const f = join(tmp, name);
      writeFileSync(f, JSON.stringify({ version: 1, updatedAt: "2026-12-14T00:00:00Z", profiles: [{ id: "x", chainId: 5 }] }));
      return f;
    };
    const a = reg("reg-a.json");
    assert(cliEnv(PW, "registry", "sign", a, "--key", rk).code === 0, "TS CLI could not use the Rust keystore");
    const signerA = JSON.parse(readFileSync(a, "utf8")).signature.signer;
    assert(rs({}, "registry", "verify", a, "--signer", signerA).code === 0, "Rust CLI rejected the TS signature");
    const b = reg("reg-b.json");
    assert(rs(PW, "registry", "sign", b, "--key", join(tmp, "enc.json")).code === 0, "Rust CLI could not use the TS keystore");
    const signerB = JSON.parse(readFileSync(b, "utf8")).signature.signer;
    assert(cli("registry", "verify", b, "--signer", signerB).code === 0, "TS CLI rejected the Rust signature");
  });
}

if (args.has("--full")) {
  console.log("C. Packaging and known-answer tests");
  check("pnpm pack-test (pack, inspect, install, run)", () => run("pnpm", ["pack-test"]));
  check("pnpm kat (ML-DSA-44 vs dilithium-py)", () => run("pnpm", ["kat"]));
} else console.log("C. skipped (pass --full)");

console.log("E. Security spot-check");
check("no env, keystore or seed files tracked by git", () => {
  const tracked = run("git", ["ls-files"]).split("\n").filter((f) => /(^|\/)\.env$|\.keystore\.json$|seed[^/]*\.json$|\.pem$/i.test(f));
  assert(tracked.length === 0, tracked.join(", "));
});
check("no private keys or tokens in tracked text files", () => {
  const hits = spawnSync("git", ["grep", "-nIE", "ghp_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{30,}|BEGIN (EC |RSA )?PRIVATE KEY"], { cwd: root, encoding: "utf8" }).stdout.trim();
  assert(hits === "", hits.slice(0, 300));
});
check("@noble/post-quantum and ox pinned to exact versions", () => {
  const deps = JSON.parse(readFileSync(join(root, "packages/sdk/package.json"), "utf8")).dependencies;
  for (const d of ["@noble/post-quantum", "@noble/hashes", "ox"]) assert(/^\d+\.\d+\.\d+$/.test(deps[d] ?? ""), `${d} = ${deps[d]}`);
});
if (network)
  check("pnpm audit --prod: no high or critical", () => {
    const r = spawnSync("pnpm", ["audit", "--prod", "--audit-level", "high", "--json"], { cwd: root, encoding: "utf8" });
    let j;
    try {
      j = JSON.parse(r.stdout);
    } catch {
      throw new Error(`audit output not JSON: ${(r.stdout + r.stderr).slice(0, 200)}`);
    }
    const m = j.metadata?.vulnerabilities ?? {};
    assert(!(m.high > 0 || m.critical > 0), JSON.stringify(m));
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
      const kg = res.find((y) => y.variant === "inline-key-grant");
      console.log(`        inline-key-grant: ${kg?.verdict} (${kg?.nodeMessage?.slice(0, 80)})`);
      const sp = res.find((y) => y.variant === "self-sponsored");
      assert(sp?.verdict === "hash-confirmed", `self-sponsored: ${sp?.verdict} (${sp?.nodeMessage})`);
    });
    const rpcArgs = ["--profile", process.env.NEWL1_PROFILE ?? "newl1-devnet-3", "--rpc", process.env.NEWL1_RPC];
    check("keys: newl1_getKey answers (unregistered key)", () => {
      const r = cli("keys", ...rpcArgs, "--account", "0x000000000000000000000000000000000000dEaD", "--key-id", "0x0000000000000000000000000000000000000001");
      assert(r.code === 0 && r.out.includes("not registered"), r.out.slice(0, 200));
    });
    check("sim: eth_call + estimate for two calls", () => {
      const r = cli("sim", ...rpcArgs, "--from", "0x000000000000000000000000000000000000dEaD", "--call", "0x000000000000000000000000000000000000dEaD", "--call", "0x000000000000000000000000000000000000dEaD:0:0x1234");
      assert(r.code === 0 && r.out.includes("suggested 0x76 gas limit"), r.out.slice(0, 200));
    });
    check("send --dry-run builds and signs a 0x76 tx from an encrypted keystore", () => {
      const r = cliEnv(PW, "send", ...rpcArgs, "--key", join(tmp, "enc.json"), "--call", "0x000000000000000000000000000000000000dEaD", "--gas", "60000", "--dry-run");
      assert(r.code === 0 && /\n0x76[0-9a-f]+\n/.test(r.out), r.out.slice(0, 300));
    });
    check("send (unfunded) goes through doctor, nonce and signing and is refused only for funds", () => {
      const r = cliEnv(PW, "send", ...rpcArgs, "--key", join(tmp, "enc.json"), "--call", "0x000000000000000000000000000000000000dEaD", "--gas", "60000");
      assert(/insufficient funds/i.test(r.out), r.out.slice(0, 300));
    });
  } else console.log("D. Devnet-3 live: skipped (set NEWL1_RPC)");
} else console.log("Live checks skipped (pass --network)");

rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log("Failed: " + failures.join("; "));
  process.exit(1);
}
