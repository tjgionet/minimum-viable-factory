// J-212 (ADR-0052 points 2 and 3; kit E10): a pattern of a fault that the owner accepted as a check, in
// verification/patterns.json, which only a change the owner merges can add to. A line it matches fails the check, unless
// the entry says why that line is right. Nothing a search finds becomes a check by itself. Tests: tests/J-212.
import type { Match } from "../search/variant-search.ts";

export const PATTERNS_PATH = "verification/patterns.json";
export interface KnownPattern { pattern: string; why: string; fault: string; except: { path: string; text: string; why: string }[] }

export function parsePatterns(text: string): KnownPattern[] {
  const list: unknown = JSON.parse(text);
  const words = (v: unknown) => typeof v === "string" && v.trim() !== "";
  if (!Array.isArray(list)) throw new Error(`${PATTERNS_PATH} is not a list`);
  return list.map((p) => {
    if (!words(p?.pattern) || !words(p.why) || !words(p.fault) || !Array.isArray(p.except) || !p.except.every((e: any) => words(e?.path) && words(e.text) && words(e.why))) throw new Error(`${PATTERNS_PATH} has an entry that is not whole`);
    return p as KnownPattern;
  });
}

/** One finding for each line that has a known fault's pattern and no reason to. */
export async function patternFindings(known: readonly KnownPattern[], grep: (pattern: string) => Promise<Match[] | undefined>): Promise<string[]> {
  const out: string[] = [];
  for (const k of known) {
    const found = await grep(k.pattern);
    if (found === undefined) { out.push(`${PATTERNS_PATH}: ${JSON.stringify(k.pattern)} cannot be searched for`); continue; }
    for (const m of found) {
      if (m.path === PATTERNS_PATH || k.except.some((e) => e.path === m.path && e.text === m.text.trim())) continue;
      out.push(`${m.path}:${m.line} has the pattern of a known fault (${k.fault}): ${k.why}`);
    }
  }
  return out;
}
