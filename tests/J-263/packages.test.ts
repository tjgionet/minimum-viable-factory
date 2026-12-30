// J-263 (ADR-0009, kit H4): the packages a product uses are asked of npm each time its main is recorded. What led to it: the check
// of J-305 was built for an agent's request, which no agent can make, so no run used it. No network: npm and GitHub are
// faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { npmRegistry } from "../../src/deps/npm-registry.ts";
import { checkProductPackages } from "../../src/deps/product-packages.ts";
import { readPolicy } from "../../src/deps/verify.ts";
import { readArchitectureMandates } from "../../src/enterprise/architecture.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { jobEvidence } from "../../src/gate/job-evidence.ts";
import { appOptions, BASE, github, GRAPH, PRD, PRD_PATH, PRODUCT, reader, T0, TEST_CHECK, TYPECHECK_CHECK, writes } from "../J-106/records-fake.ts";

const ROOT = new URL("../../", import.meta.url), NOW = new Date("2026-12-30T00:00:00Z");
const POLICY = readPolicy(new URL("verification/dependency-policy.json", ROOT).pathname);
const old = "2020-01-01T00:00:00Z";
interface Pkg { created?: string; published?: string; license?: string; critical?: string }
/** npm with these packages, each at 1.0.0; `down` answers 503. */
function npm(packages: Record<string, Pkg>, down = false) {
  const asked: Record<string, string[]>[] = [];
  const fetch = async (url: string, init?: { body?: string }) => {
    if (down) return new Response("no", { status: 503 });
    if (url.endsWith("/advisories/bulk")) {
      const body = JSON.parse(init!.body!) as Record<string, string[]>;
      asked.push(body);
      return Response.json(Object.fromEntries(Object.keys(body).filter((n) => packages[n]?.critical).map((n) => [n, [{ severity: "critical", url: packages[n]!.critical }, { severity: "low", url: "https://x/low" }]])));
    }
    const name = decodeURIComponent(url.slice("https://registry.npmjs.org/".length)), p = packages[name];
    if (p === undefined) return new Response("{}", { status: 404 });
    return Response.json({ name, time: { created: p.created ?? old, "1.0.0": p.published ?? old }, versions: { "1.0.0": { license: p.license ?? "MIT" } } });
  };
  return { asked, registry: npmRegistry(fetch as never) };
}
const files = (named: string[], brought: string[] = []) => [
  { path: "package.json", text: JSON.stringify({ devDependencies: Object.fromEntries(named.map((n) => [n, "1.0.0"])) }) },
  { path: "package-lock.json", text: JSON.stringify({ packages: { "": {}, ...Object.fromEntries([...named, ...brought].map((n) => [`node_modules/a/node_modules/${n}`, { version: "1.0.0" }])) } }) },
];
const check = (named: string[], packages: Record<string, Pkg>, brought: string[] = []) => checkProductPackages(files(named, brought), npm(packages).registry, POLICY, NOW);

test("[J-263#1] a package the product names passes only what ADR-0009 allows, and the answer names it", async () => {
  assert.equal((await check(["left-pad"], { "left-pad": {} })).passed, true);
  assert.equal((await check([], {})).passed, true, "no packages");
  const young = "2026-12-28T00:00:00Z";
  for (const [why, name, p] of [["not there", "gone", undefined], ["a new package", "fresh", { created: young, published: old }], ["a new version", "just-out", { published: young }],
    ["its licence", "closed", { license: "UNLICENSED" }], ["near a popular name", "lodahs", {}], ["a vulnerability", "holed", { critical: "https://x/1" }]] as [string, string, Pkg | undefined][]) {
    const r = await check(["left-pad", name], { "left-pad": {}, ...(p ? { [name]: p } : {}) });
    assert.equal(r.passed, false, why);
    assert.ok(r.detail.includes(name) && !r.detail.includes("left-pad"), `${why}: ${r.detail}`);
  }
});

test("[J-263#2] a package that another one brings is asked about too, and only for a critical vulnerability", async () => {
  const n = npm({ "left-pad": {}, deep: { license: "ODD", critical: "https://x/2" }, "@s/scoped": {} });
  const r = await checkProductPackages(files(["left-pad"], ["deep", "@s/scoped"]), n.registry, POLICY, NOW);
  assert.equal(r.passed, false);
  assert.match(r.detail, /deep@1\.0\.0: https:\/\/x\/2/);
  assert.doesNotMatch(r.detail, /licen|low/);
  assert.deepEqual(n.asked, [{ "left-pad": ["1.0.0"], deep: ["1.0.0"], "@s/scoped": ["1.0.0"] }], "asked for all at once");
  await assert.rejects(checkProductPackages(files(["left-pad"]), npm({}, true).registry, POLICY, NOW), /503/, "an outage is no answer");
  const half = { ...npm({}).registry, packageInfo: async () => { throw new Error("half down"); } };
  await assert.rejects(checkProductPackages(files(["left-pad"]), half, POLICY, NOW), /half down/, "nor is one of a part of npm");
});

const MANDATES = readArchitectureMandates(new URL("adr/", ROOT).pathname).filter((m) => m.id === "ADR-0009");
const NODE = "enterprise/ADR-0009-C3";
const world = () => github({ main: { "graph.md": GRAPH, [PRD_PATH]: PRD, "tests/J-1/scaffold.test.ts": "// J-1\n" },
  checks: { [BASE]: [TEST_CHECK({ html_url: "https://github.com/x/y/actions/runs/1/job/1" }), TYPECHECK_CHECK({ html_url: "https://github.com/x/y/actions/runs/1/job/2" })] } });
const sweep = (g: ReturnType<typeof github>, minutes: number, say: () => Promise<{ passed: boolean; detail: string }>) =>
  jobEvidence(appOptions(g, undefined, new Date(T0.getTime() + minutes * 60_000))).recordMain({ repository: PRODUCT, mandates: MANDATES, packages: say, readReports: async () => ({ ok: true, files: {} }) });
let times: string[] = [];
const answers = async (g: ReturnType<typeof github>) => (times = [], await (await productStore(parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined)), reader(g.recordsFiles()))).listEvidence(NODE)).sort((a, b) => a.runAt.getTime() - b.runAt.getTime()).map((e) => (times.push(e.runAt.toISOString()), e.passed));
const yes = async () => ({ passed: true, detail: "fine" }), no = async () => ({ passed: false, detail: "holed@1.0.0" }), down = async () => { throw new Error("503"); };

test("[J-263#3] npm's answer is recorded when it changes, though the code did not", async () => {
  const g = world();
  assert.ok((await sweep(g, 0, yes)).ok);
  assert.deepEqual(await answers(g), [true]);
  const before = writes(g).length;
  assert.ok((await sweep(g, 30, yes)).ok);
  assert.equal(writes(g).length, before, "the same answer writes nothing");
  await sweep(g, 60, no);
  await sweep(g, 90, no);
  assert.deepEqual(await answers(g), [true, false]);
  await sweep(g, 120, yes);
  assert.deepEqual(await answers(g), [true, false, true]);
  assert.deepEqual(times, [0, 60, 120].map((m) => new Date(T0.getTime() + m * 60_000).toISOString()), "each from when npm was asked, so the last one counts");
});

test("[J-263#4] when npm cannot be asked, new code does not pass, and code already checked keeps its answer", async () => {
  const fresh = world();
  assert.ok((await sweep(fresh, 0, down)).ok);
  assert.deepEqual(await answers(fresh), [false]);
  await sweep(fresh, 30, yes);
  assert.deepEqual(await answers(fresh), [false, true]);
  await sweep(fresh, 60, down);
  assert.deepEqual(await answers(fresh), [false, true]);
});

test("[J-263#5] the gate asks npm itself on each product's main, with the owner's policy", () => {
  const cli = readFileSync(new URL("src/gate/main-evidence-cli.ts", ROOT), "utf8");
  assert.match(cli, /packages: \(files\) => checkProductPackages\(files, npmRegistry\(\), readPolicy\(new URL\("\.\.\/\.\.\/verification\/dependency-policy\.json"/);
  assert.deepEqual(MANDATES[0]!.criteria.map((c) => c.check), ["dependencies-pinned", "packages-verified"]);
});
