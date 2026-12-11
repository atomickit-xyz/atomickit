/**
 * Inline suppression: a comment `atomickit-scan-ignore` (all rules) or
 * `atomickit-scan-ignore PQ001 PQ006` (listed rules) silences findings on the same
 * line, or on the next line when the comment stands alone.
 * `atomickit-scan-ignore-file` anywhere in a file silences the whole file (optionally per rule).
 */
const MARK = /atomickit-scan-ignore(-file)?\b([^\n*]*)/;

export interface Suppressions {
  file: Set<string> | "all" | null;
  lines: Map<number, Set<string> | "all">;
}

function parseIds(rest: string): Set<string> | "all" {
  const ids = rest.match(/PQ\d{3}/g);
  return ids && ids.length ? new Set(ids) : "all";
}

export function parseSuppressions(text: string): Suppressions {
  const out: Suppressions = { file: null, lines: new Map() };
  text.split(/\r?\n/).forEach((line, i) => {
    const m = MARK.exec(line);
    if (!m) return;
    const ids = parseIds(m[2] ?? "");
    if (m[1]) {
      out.file = out.file === "all" || ids === "all" ? "all" : new Set([...(out.file ?? []), ...ids]);
      return;
    }
    const before = line.slice(0, m.index).replace(/\/\/|\/\*|#|--/g, "").trim();
    const target = before.length === 0 ? i + 2 : i + 1; // 1-based line numbers
    const prev = out.lines.get(target);
    out.lines.set(target, prev === "all" || ids === "all" ? "all" : new Set([...(prev ?? []), ...ids]));
  });
  return out;
}

export function isSuppressed(s: Suppressions, id: string, line: number): boolean {
  if (s.file === "all" || s.file?.has(id)) return true;
  const l = s.lines.get(line);
  return l === "all" || (l?.has(id) ?? false);
}

/** Minimal glob: `**` any path segments, `*` within a segment, `?` one char. Matches against a / path. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
        i += glob[i + 2] === "/" ? 2 : 1;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^(?:.*/)?${re}$`);
}

export function matchesAny(path: string, globs: readonly string[]): boolean {
  const p = path.replace(/\\/g, "/");
  return globs.some((g) => globToRegExp(g).test(p));
}
