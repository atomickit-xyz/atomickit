import { scanBytecode } from "../../../packages/scanner/src/bytecode.ts";
import { scanSource } from "../../../packages/scanner/src/source.ts";
import { RULES } from "../../../packages/scanner/src/rules.ts";
import { buildReport, toSarif, type Finding, type ScanReport } from "../../../packages/scanner/src/report.ts";
import exampleSource from "../../../examples/contracts/LegacyVault.sol?raw";

type NetworkId = "bsc" | "bsc-testnet" | "newl1-devnet-3" | "custom";
interface Network {
  name: string;
  rpc: string;
  chainId: number | null;
  newl1: boolean;
  explorer?: string;
}
// Same endpoints as packages/profiles (BSC mainnet added for the web page).
const NETWORKS: Record<Exclude<NetworkId, "custom">, Network> = {
  bsc: { name: "BNB Smart Chain", rpc: "https://bsc-dataseed.bnbchain.org", chainId: 56, newl1: false, explorer: "https://bscscan.com/address/" },
  "bsc-testnet": { name: "BSC Testnet", rpc: "https://data-seed-prebsc-1-s1.bnbchain.org:8545", chainId: 97, newl1: false, explorer: "https://testnet.bscscan.com/address/" },
  "newl1-devnet-3": { name: "New L1 Devnet-3", rpc: "https://newl1-devnet-rpc.bnbchain.org/", chainId: 1105, newl1: true },
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const tabs = [$("tab-address"), $("tab-source")] as HTMLButtonElement[];
const panels = [$("panel-address"), $("panel-source")] as HTMLFormElement[];
const address = $<HTMLInputElement>("address");
const network = $<HTMLSelectElement>("network");
const rpc = $<HTMLInputElement>("rpc");
const keys = $<HTMLTextAreaElement>("keys");
const source = $<HTMLTextAreaElement>("source");
const results = $<HTMLElement>("results");

// ---------- tabs (WAI-ARIA tabs pattern) ----------
function selectTab(i: number, focus = false) {
  tabs.forEach((t, j) => {
    t.setAttribute("aria-selected", String(i === j));
    t.tabIndex = i === j ? 0 : -1;
    panels[j]!.hidden = i !== j;
  });
  if (focus) tabs[i]!.focus();
}
tabs.forEach((t, i) => {
  t.addEventListener("click", () => selectTab(i));
  t.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      selectTab((i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length, true);
    }
  });
});

function syncNetworkFields() {
  const id = network.value as NetworkId;
  $("rpc-field").hidden = id !== "custom";
  $("keys-field").hidden = !(id === "custom" || NETWORKS[id as Exclude<NetworkId, "custom">]?.newl1);
}
network.addEventListener("change", syncNetworkFields);

// ---------- RPC ----------
class RpcProblem extends Error {}

async function rpcCall<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: ctrl.signal });
  } catch (e) {
    const host = new URL(url).host;
    throw new RpcProblem(
      ctrl.signal.aborted
        ? `${host} did not answer within 15 seconds. Try again, or pick another RPC URL.`
        : `The browser could not reach ${host}. The node may not accept requests from web pages (New L1 Devnet-3 does not). Use the CLI instead: atomickit scan --address <address> --rpc ${url}`,
    );
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new RpcProblem(`${new URL(url).host} answered HTTP ${res.status}.`);
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error) throw new RpcProblem(`${method} failed: ${body.error.message}`);
  return body.result as T;
}

async function keyFindings(url: string, account: string, ids: string[]): Promise<Finding[]> {
  const out: Finding[] = [];
  for (const keyId of ids) {
    const r = await rpcCall<Record<string, string | boolean>>(url, "newl1_getKey", [account, keyId, "latest"]);
    const n = (k: string) => BigInt((r[k] as string) ?? "0x0");
    const t = Number(n("sigType"));
    const type = t === 0 ? "secp256k1" : t === 1 ? "P256" : t === 2 ? "WebAuthn" : `type ${t}`;
    const registered = n("expiry") !== 0n || r.isAdmin === true || r.scoped === true || r.isRevoked === true || n("spendLimit") !== 0n || t !== 0;
    if (!registered || r.isRevoked === true || t > 2) continue;
    out.push({
      ...RULES.CLASSICAL_KEY,
      severity: r.isAdmin === true ? "high" : "medium",
      location: { path: account, line: 0 },
      evidence: `${r.isAdmin === true ? "Admin" : "Access"} key ${keyId} is ${type}`,
    });
  }
  return out;
}

// ---------- rendering ----------
const SEVERITY_NAME = { high: "High", medium: "Medium", low: "Low", info: "Note" } as const;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function summaryLine(r: ScanReport): string {
  const problems = r.summary.high + r.summary.medium + r.summary.low;
  if (problems === 0) return "No post-quantum blockers found.";
  const parts = (["high", "medium", "low"] as const).filter((k) => r.summary[k] > 0).map((k) => `${r.summary[k]} ${SEVERITY_NAME[k].toLowerCase()}`);
  return `${problems} possible ${problems === 1 ? "blocker" : "blockers"} found: ${parts.join(", ")}.`;
}

function locationText(f: Finding, kind: "address" | "source"): string {
  if (kind === "source") return f.location.line ? `Line ${f.location.line}` : "";
  return f.location.pc !== undefined ? `Bytecode offset ${f.location.pc}` : "";
}

function render(r: ScanReport, kind: "address" | "source", context: string) {
  const empty = r.findings.length === 1 && r.findings[0]!.id === "PQ000";
  results.hidden = false;
  if (empty) {
    results.innerHTML = `<h2>${esc(context)}</h2><p class="summary">No contract code at this address. It is a wallet (externally owned account) or the contract is not deployed on this network.</p>`;
    results.focus();
    return;
  }
  const items = r.findings
    .map(
      (f) => `<li class="finding sev-${f.severity}">
        <p class="sev">${SEVERITY_NAME[f.severity]} <span class="rule">${esc(f.id)}</span></p>
        <h3>${esc(f.title)}</h3>
        <p class="why">${esc(f.why)}</p>
        <p class="evidence"><code>${esc(f.evidence)}</code>${locationText(f, kind) ? ` <span class="where">${esc(locationText(f, kind))}</span>` : ""}</p>
      </li>`,
    )
    .join("");
  results.innerHTML = `<h2>${esc(context)}</h2>
    <p class="summary">${esc(summaryLine(r))}</p>
    ${items ? `<ol class="findings">${items}</ol>` : `<p class="clear">${kind === "address" ? "The bytecode has no ecrecover calls, fixed 65-byte signature checks, permit-style approvals or EOA-only gates that the scanner recognises." : "The source has no ecrecover calls, fixed 65-byte signature checks, permit-style approvals or EOA-only gates that the scanner recognises."} That is a good sign, not a guarantee.</p>`}
    <div class="row actions">
      <button type="button" class="quiet" id="dl-json">Download JSON</button>
      <button type="button" class="quiet" id="dl-sarif">Download SARIF</button>
      ${kind === "address" ? `<button type="button" class="quiet" id="copy-link">Copy link to this result</button>` : ""}
    </div>`;
  $("dl-json").addEventListener("click", () => download("pq-readiness.json", r));
  $("dl-sarif").addEventListener("click", () => download("pq-readiness.sarif", toSarif(r)));
  document.getElementById("copy-link")?.addEventListener("click", async (e) => {
    await navigator.clipboard.writeText(location.href);
    (e.target as HTMLButtonElement).textContent = "Link copied";
  });
  results.focus();
}

function renderError(message: string) {
  results.hidden = false;
  results.innerHTML = `<h2>Check did not run</h2><p class="error">${esc(message)}</p>`;
  results.focus();
}

function busy(form: HTMLFormElement, on: boolean, label: string) {
  const b = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  b.disabled = on;
  b.textContent = on ? "Checking…" : label;
  results.setAttribute("aria-busy", String(on));
}

// ---------- actions ----------
async function checkAddress() {
  const addr = address.value.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) {
    address.setAttribute("aria-invalid", "true");
    return renderError("Enter a contract address: 0x followed by 40 hexadecimal characters.");
  }
  address.removeAttribute("aria-invalid");
  const id = network.value as NetworkId;
  const net: Network =
    id === "custom" ? { name: "Custom RPC", rpc: rpc.value.trim(), chainId: null, newl1: true } : NETWORKS[id];
  if (!/^https?:\/\//.test(net.rpc)) return renderError("Enter the RPC URL, starting with https://.");
  const keyIds = keys.value.split(/\s+/).filter(Boolean);
  const bad = keyIds.find((k) => !/^0x[0-9a-fA-F]{40}$/.test(k));
  if (bad) return renderError(`"${bad}" is not a key ID. Key IDs are 20-byte hex values (0x + 40 characters).`);

  history.replaceState(null, "", `#network=${id}&address=${addr}${id === "custom" ? `&rpc=${encodeURIComponent(net.rpc)}` : ""}`);
  busy(panels[0]!, true, "Check address");
  try {
    if (net.chainId !== null) {
      const chain = Number.parseInt(await rpcCall<string>(net.rpc, "eth_chainId", []), 16);
      if (chain !== net.chainId) throw new RpcProblem(`${net.name} should be chain ${net.chainId}, but the RPC reports chain ${chain}. Results would be for the wrong network.`);
    }
    const code = await rpcCall<string>(net.rpc, "eth_getCode", [addr, "latest"]);
    const findings = scanBytecode(addr, code);
    if (keyIds.length) findings.push(...(await keyFindings(net.rpc, addr, keyIds)));
    // A New L1 account is usually a wallet with no code: when key IDs were given, the key check is the result.
    if (code === "0x" && keyIds.length) findings.splice(findings.findIndex((f) => f.id === "PQ000"), 1);
    render(buildReport([addr], findings), "address", `${addr.slice(0, 6)}…${addr.slice(-4)} on ${net.name}`);
  } catch (e) {
    renderError(e instanceof RpcProblem ? e.message : `Unexpected error: ${(e as Error).message}`);
  } finally {
    busy(panels[0]!, false, "Check address");
  }
}

function checkSource() {
  const text = source.value;
  if (!text.trim()) return renderError("Paste Solidity source first, or use the example contract.");
  const r = buildReport(["pasted source"], scanSource("pasted.sol", text));
  render(r, "source", "Pasted source");
}

panels[0]!.addEventListener("submit", (e) => {
  e.preventDefault();
  void checkAddress();
});
panels[1]!.addEventListener("submit", (e) => {
  e.preventDefault();
  checkSource();
});
$("load-example").addEventListener("click", () => {
  source.value = exampleSource;
  source.scrollTop = 0;
  source.focus();
});

// ---------- shared links: #network=bsc&address=0x… ----------
function fromHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const a = p.get("address");
  // Devnet-2 links still open: Devnet-3 replaced it at the same RPC address.
  const n = p.get("network") === "newl1-devnet-2" ? "newl1-devnet-3" : p.get("network");
  if (n && [...network.options].some((o) => o.value === n)) network.value = n;
  if (p.get("rpc")) rpc.value = p.get("rpc")!;
  syncNetworkFields();
  if (a) {
    address.value = a;
    void checkAddress();
  }
}
fromHash();
