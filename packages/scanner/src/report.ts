import { RULES, type Rule, type Severity } from "./rules.js";

export interface Finding extends Rule {
  location: { path: string; line: number; pc?: number };
  evidence: string;
}

export interface ScanReport {
  tool: { name: string; version: string };
  scannedAt: string;
  targets: string[];
  findings: Finding[];
  summary: Record<Severity, number>;
  disclaimer: string;
}

export const DISCLAIMER =
  "Advisory only. Checks rely on facts that hold regardless of the unpublished New L1 PQ format (BEP-736 sizes, EVM behavior, ERC standards). Heuristic: expect false positives.";

export function buildReport(targets: string[], findings: Finding[], version = "0.0.1"): ScanReport {
  const summary: Record<Severity, number> = { high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) summary[f.severity]++;
  const order: Severity[] = ["high", "medium", "low", "info"];
  findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity) || a.location.path.localeCompare(b.location.path) || a.location.line - b.location.line);
  return { tool: { name: "newl1-scanner", version }, scannedAt: new Date().toISOString(), targets, findings, summary, disclaimer: DISCLAIMER };
}

const SARIF_LEVEL: Record<Severity, "error" | "warning" | "note"> = { high: "error", medium: "warning", low: "note", info: "note" };

/** SARIF 2.1.0 for GitHub code scanning. */
export function toSarif(r: ScanReport): object {
  const rules = Object.values(RULES).map((x) => ({
    id: x.id,
    name: x.title,
    shortDescription: { text: x.title },
    fullDescription: { text: x.why },
    defaultConfiguration: { level: SARIF_LEVEL[x.severity] },
  }));
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: { driver: { name: r.tool.name, version: r.tool.version, informationUri: "https://github.com/knoxpqc/newl1-sdk", rules } },
        results: r.findings.map((f) => ({
          ruleId: f.id,
          level: SARIF_LEVEL[f.severity],
          message: { text: `${f.title}: ${f.why} Evidence: ${f.evidence}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: f.location.path },
                region: { startLine: Math.max(1, f.location.line) },
              },
            },
          ],
        })),
      },
    ],
  };
}

export function toText(r: ScanReport): string {
  const out: string[] = [];
  out.push(`PQ readiness: ${r.summary.high} high, ${r.summary.medium} medium, ${r.summary.low} low, ${r.summary.info} info`);
  out.push("");
  for (const f of r.findings) {
    const loc = f.location.pc !== undefined ? `${f.location.path} @pc ${f.location.pc}` : `${f.location.path}:${f.location.line}`;
    out.push(`[${f.severity.toUpperCase()}] ${f.id} ${f.title}`);
    out.push(`  ${loc}`);
    out.push(`  ${f.evidence}`);
    out.push(`  why: ${f.why}`);
  }
  if (r.findings.length === 0) out.push("No findings.");
  out.push("");
  out.push(r.disclaimer);
  return out.join("\n");
}
