// J-144 (ADR-0046 point 1): every change is checked by code for consistency with the repository, on every pull
// request and on main, as a required step of CI.
//   src/consistency/repo.ts
//     citationFindings(texts: { file, text }[], known: { adrs, ers, retired }) -> string[]: every "ADR-nnnn" and
//       "ER-nnn" a text cites exists (an ADR file; an enterprise/ER-n folder or a "### ER-n" draft in a PRD). A retired
//       ADR (deleted, replaced by another) may be cited only by the ADR that replaced it.
//     jobsFindings(graph, prds: { file, text }[]) -> string[]: every job row of graph.md has a "### J-n" section in a
//       PRD, and every such section has a row.
//     repoFindings(read, list) -> string[]: all of J-141's and J-144's checks over the factory, from a file reader.
//   src/consistency/repo-cli.ts prints each finding and exits 1 if any; package.json "check:consistency" runs it; CI
//   runs it on every push to main and every pull request.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { citationFindings, jobsFindings, repoFindings, RETIRED_ADRS } from "../../src/consistency/repo.ts";

const known = { adrs: new Set(["ADR-0001", "ADR-0041"]), ers: new Set(["ER-001", "ER-004"]), retired: new Map([["ADR-0028", "ADR-0041"]]) };

test("every cited ADR and ER exists; a retired ADR is cited only by the one that replaced it", () => {
  assert.deepEqual(citationFindings([{ file: "a.md", text: "See ADR-0001 and ER-001, and the draft ER-004." }], known), []);
  const f = citationFindings([{ file: "src/x.ts", text: "// per ADR-0099 and ER-009" }], known);
  assert.ok(f.some((x) => /src\/x\.ts/.test(x) && /ADR-0099/.test(x)));
  assert.ok(f.some((x) => /ER-009/.test(x)));
  assert.deepEqual(citationFindings([{ file: "adr/ADR-0041-a.md", text: "ADR-0028 is deleted" }], known), []);
  assert.ok(citationFindings([{ file: "src/gate/early-pass.ts", text: "replaces the tests (ADR-0028)" }], known).some((x) => /retired/.test(x) && /ADR-0041/.test(x)));
  assert.equal(RETIRED_ADRS.get("ADR-0028"), "ADR-0041");
});

test("graph.md's job rows and the PRDs' job sections agree", () => {
  const graph = "## Jobs\n\n| Job | Title | Requires | Constrained by | Status |\n|---|---|---|---|---|\n| J-1 | One |  | x | open |\n| J-2 | Two | J-1 | x | open |\n";
  assert.deepEqual(jobsFindings(graph, [{ file: "prd/P.md", text: "### J-1 One\n- a\n\n### J-2 Two\n- b\n" }]), []);
  const f = jobsFindings(graph, [{ file: "prd/P.md", text: "### J-1 One\n- a\n\n### J-3 Three\n- c\n" }]);
  assert.ok(f.some((x) => /J-2/.test(x) && /no section/.test(x)));
  assert.ok(f.some((x) => /J-3/.test(x) && /no row/.test(x)));
});

test("the factory passes every check, and CI runs them on pull requests and on main", () => {
  const root = new URL("../../", import.meta.url);
  const read = (p: string) => readFileSync(new URL(p, root), "utf8");
  const list = (dir: string): string[] => readdirSync(new URL(dir, root)).flatMap((f) => {
    const p = `${dir}${f}`;
    return statSync(new URL(p, root)).isDirectory() ? list(`${p}/`) : [p];
  });
  assert.deepEqual(repoFindings(read, list), []);
  assert.match(read("package.json"), /"check:consistency":\s*"node src\/consistency\/repo-cli\.ts"/);
  assert.match(read(".github/workflows/ci.yml"), /run: npm run check:consistency/);
});
