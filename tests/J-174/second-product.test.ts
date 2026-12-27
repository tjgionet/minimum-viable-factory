// J-174 (ADR-0022, ADR-0032, ADR-0033): the factory can hold more than one product. It has built one, and three places
// assumed it: the evidence sweep recorded tictactoe only; a new product's outcome, merged before its first jobs, would
// have failed the factory's CI, whose deferral check could not read a graph.md that does not exist yet; and the files a
// new product repository needs were written down nowhere.
//   src/outcomes/products.ts
//     productRepositories(outcomeTexts) -> the products the outcomes name, once each (GitHub's names are
//       case-insensitive), in order, first spelling kept.
//     productStarted({ fetch, repository, token? }) -> whether its main has a graph.md yet. false only when GitHub says
//       the repository is there and the file is not; anything else it cannot tell throws, naming the repository.
//   src/outcomes/products-cli.ts prints, one a line, every product that has started, and any it could not tell.
//   src/consistency/deferrals-cli.ts counts a product that has not started as none, and still fails on one it cannot read.
//   .github/workflows/product-main-evidence.yml records and posts proof for PRODUCT when the owner names one, or for each
//     product products-cli.ts prints. One product's failure does not stop the next, and fails the run at the end.
//   product-template/ holds the files the owner starts a product repository with (SETUP.md 5.3): its CI with the checks
//     and reports the gate reads, pinned dependencies, and the type check and browser test settings. No code, no jobs.
// No network calls: GitHub is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRODUCT_CHECK_TYPES } from "../../src/build-job/product-jobs.ts";
import { childrenOf, directKeys, readLines } from "../../src/consistency/workflow-yaml.ts";
import { MANDATE_CHECKS } from "../../src/enterprise/mandates.ts";
import { productRepositories, productStarted } from "../../src/outcomes/products.ts";

const ROOT = new URL("../../", import.meta.url);
const text = (p: string) => readFileSync(new URL(p, ROOT), "utf8");

test("the products are the repositories the outcomes name, once each", () => {
  const outcome = (r: string) => `# A\n\nPersonas: a child\nRepository: ${r}\n\nWhy.\n\n## Done when\n- It works\n`;
  assert.deepEqual(productRepositories([outcome("acme/One"), outcome("acme/two"), outcome("ACME/one"), "# no repository\n"]), ["acme/One", "acme/two"]);
  assert.deepEqual(productRepositories([]), []);
});

test("a product has started once its main has a graph.md, and a failed read is never taken for not started", async () => {
  const started = (graph: number, repo: number) => productStarted({
    repository: "acme/new",
    fetch: async (url: string) => new Response("x", { status: url === "https://raw.githubusercontent.com/acme/new/HEAD/graph.md" ? graph : url === "https://api.github.com/repos/acme/new" ? repo : 500 }),
  });
  assert.equal(await started(200, 200), true);
  assert.equal(await started(404, 200), false);
  for (const [graph, repo] of [[404, 404], [404, 403], [404, 503], [503, 200], [429, 200]] as const) {
    await assert.rejects(started(graph, repo), /acme\/new/, `${graph}, ${repo}`);
  }
  const cli = text("src/consistency/deferrals-cli.ts");
  assert.match(cli, /productRepositories\(/);
  assert.match(cli, /productStarted\(/);
});

/** The shell of the sweep's steps that call the gate, run with a stand-in for node that logs each call. */
function sweep(product: string, listed: string[], exits: Record<string, number>) {
  const steps = text(".github/workflows/product-main-evidence.yml").split(/\n(?= {6}- )/).filter((s) => /node src\/gate\//.test(s));
  const dir = mkdtempSync(join(tmpdir(), "j174-"));
  const log = join(dir, "log");
  writeFileSync(log, "");
  const cases = Object.entries(exits).map(([k, v]) => `  "${k}") exit ${v};;`).join("\n");
  writeFileSync(join(dir, "node"), `#!/bin/bash\nif [ "$1" = src/outcomes/products-cli.ts ]; then printf '%s\\n' ${listed.join(" ")}; exit 0; fi\nc="$(basename "$1" -cli.ts) $PRODUCT"\necho "$c" >> ${log}\ncase "$c" in\n${cases}\n  *) exit 0;;\nesac\n`);
  chmodSync(join(dir, "node"), 0o755);
  let status = 0;
  for (const s of steps) {
    const script = /\n {8}run: \|\n([\s\S]*)$/.exec(s)?.[1]?.replace(/^ {10}/gm, "") ?? /\n {8}run: (.*)/.exec(s)![1]!;
    status = spawnSync("bash", ["-e", "-c", script], { env: { PATH: `${dir}:/usr/bin:/bin`, PRODUCT: product }, encoding: "utf8" }).status ?? 1;
    if (status !== 0) break;
  }
  return { status, calls: readFileSync(log, "utf8").trim().split("\n").filter(Boolean) };
}

test("the evidence sweep covers every product, and one product's failure does not stop the next", () => {
  const both = ["main-evidence acme/one", "proof-post acme/one", "main-evidence acme/two", "proof-post acme/two"];
  assert.deepEqual(sweep("", ["acme/one", "acme/two"], {}), { status: 0, calls: both });
  assert.deepEqual(sweep("acme/two", ["acme/one", "acme/two"], {}), { status: 0, calls: both.slice(2) }, "the one the owner names");
  assert.deepEqual(sweep("", ["acme/one", "acme/two"], { "main-evidence acme/one": 2 }), { status: 0, calls: both }, "checks not finished: the next sweep records them");
  assert.deepEqual(sweep("", ["acme/one", "acme/two"], { "main-evidence acme/one": 1 }), { status: 1, calls: [both[0], ...both.slice(2)] });
  assert.deepEqual(sweep("", ["acme/one", "acme/two"], { "proof-post acme/one": 1 }), { status: 1, calls: both });
  assert.doesNotMatch(text(".github/workflows/product-main-evidence.yml"), /(?:default:|\|\|) *'?tjgionet\/tictactoe/);
});

test("a product repository started from the template has what the gate reads, and no code of its own", () => {
  const dir = new URL("product-template/", ROOT);
  const paths = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.pathname.length)).filter((p) => !p.startsWith("node_modules/")).sort();
  assert.deepEqual(paths, [".github/workflows/ci.yml", ".gitignore", "README.md", "package-lock.json", "package.json", "playwright.config.ts", "tsconfig.json"]);
  const files = paths.map((path) => ({ path, text: readFileSync(new URL(path, dir), "utf8") }));
  for (const check of ["no-secrets", "dependencies-pinned", "no-agentic-workflow", "type-check"]) {
    const r = MANDATE_CHECKS[check]!(files);
    assert.equal(r.passed, true, `${check}: ${r.detail}`);
  }
  const page = MANDATE_CHECKS["browser-tests"]!([...files, { path: "index.html", text: "" }, { path: "tests/J-1/a.spec.ts", text: "" }]);
  assert.equal(page.passed, true, page.detail);
  const ci = files[0]!.text, lines = readLines(ci);
  const jobs = childrenOf(lines, directKeys(lines).find((k) => k.key === "jobs")!.index);
  assert.deepEqual(directKeys(jobs).map((k) => k.key).sort(), Object.keys(PRODUCT_CHECK_TYPES).sort(), "the checks the gate requires");
  for (const artifact of ["ui-screenshots", "test-report", "typecheck-report"]) assert.match(ci, new RegExp(`name: ${artifact}\\n`), artifact);
  for (const f of files) assert.doesNotMatch(f.text, /tic.?tac.?toe/i, f.path);
  assert.match(text("SETUP.md"), /product-template\//);
  assert.ok(!existsSync(new URL("graph.md", dir)), "its graph comes from its first outcome");
});
