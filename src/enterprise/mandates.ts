// J-137 (ADR-0045 point 5, ADR-0047; kit 0.15.0): an enterprise mandate is made of criteria, which code checks on each
// product's main, and concepts, guidance. Read from enterprise/ER-n/requirement.json; the checks run over a product's
// files as the gate reads them at a commit. Tests: tests/J-137.
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseRequirement, type EnterpriseMandate } from "./mandate-text.ts";
import { PRODUCT_FILE_CHECKS } from "./product-checks.ts";
import { findSecrets } from "./secrets.ts";
import { checkInfrastructure } from "./templates.ts";

export type { EnterpriseMandate, MandateConcept, MandateCriterion } from "./mandate-text.ts";
export interface ProductFile { path: string; text: string }
export interface CheckResult { passed: boolean; detail: string }

const ENTRYPOINTS = new URL("../../enterprise/ER-003/public-entrypoints.json", import.meta.url);

/** The checks a mandate's criterion may name; each reads a product's files and never prints a secret. */
export const MANDATE_CHECKS: Readonly<Record<string, (files: readonly ProductFile[]) => CheckResult>> = {
  ...PRODUCT_FILE_CHECKS, // J-165
  "no-secrets": (files) => {
    // findSecrets reads the lines a patch adds: each file is given as one added file.
    const patch = files.map((f) => [`+++ b/${f.path}`, `@@ -0,0 +1,${f.text.split("\n").length} @@`, ...f.text.split("\n").map((l) => `+${l}`)].join("\n")).join("\n");
    const found = findSecrets(patch);
    return found.length === 0
      ? { passed: true, detail: `no secret-shaped string in ${files.length} file(s)` }
      : { passed: false, detail: `secret-shaped strings: ${found.map((f) => `${f.kind} at ${f.file}:${f.line}`).join(", ")}` };
  },
  "infrastructure-templates": (files) => {
    const infra = files.filter((f) => f.path.startsWith("infra/"));
    if (infra.length === 0) return { passed: true, detail: "the product defines no infrastructure" };
    const dir = mkdtempSync(join(tmpdir(), "er-003-"));
    try {
      for (const f of infra) {
        const to = join(dir, f.path);
        mkdirSync(dirname(to), { recursive: true });
        writeFileSync(to, f.text);
      }
      const problems = checkInfrastructure(join(dir, "infra"), JSON.parse(readFileSync(ENTRYPOINTS, "utf8")) as string[]);
      return problems.length === 0 ? { passed: true, detail: "every template passes" } : { passed: false, detail: problems.map((p) => `${p.rule}: ${p.resource}`).join("; ") };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
};

/** Every enterprise mandate under dir, with its criteria and concepts; a malformed one throws. */
export function readEnterpriseMandates(dir: string): EnterpriseMandate[] {
  if (!existsSync(dir)) return [];
  const out: EnterpriseMandate[] = [];
  const known = new Set(Object.keys(MANDATE_CHECKS));
  for (const folder of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
    const file = join(dir, folder, "requirement.json");
    if (!existsSync(file)) continue;
    out.push(parseRequirement(folder, readFileSync(file, "utf8"), known));
  }
  return out;
}

/** Runs each in-force mandate's criteria checks over a product's files. */
export function runMandateChecks(mandates: readonly EnterpriseMandate[], files: readonly ProductFile[]): { criterion: string; mandate: string; passed: boolean; detail: string }[] {
  const out: { criterion: string; mandate: string; passed: boolean; detail: string }[] = [];
  for (const m of mandates) {
    if (m.status !== "in-force") continue;
    for (const c of m.criteria) out.push({ criterion: c.id, mandate: m.id, ...MANDATE_CHECKS[c.check]!(files) });
  }
  return out;
}
