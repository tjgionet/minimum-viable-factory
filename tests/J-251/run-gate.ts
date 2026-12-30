// J-251: the gate's real command, src/gate/job-apply-cli.ts, run as build-job.yml runs it: once to open a job's code, and once more
// with what the runs in between said. GitHub is J-219's fake; the proof verdict is green; no time passes. Prints what came of it.
// Run by gate.test.ts as a program of its own, with a scenario as JSON. Locked once merged (ADR-0005).
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeJobPatch, type JobPatch } from "../../src/build-job/job-patch.ts";
import { testsHash } from "../../src/gate/attempt-fact.ts";
import { jobWriter } from "../../src/gate/job-writer.ts";
import { productRecords } from "../../src/gate/product-records.ts";
import { encode, type Repeated } from "../../src/measure/repeat.ts";
import { heldTests } from "../../src/store/held-tests.ts";
import { refusedAttempts, refusedTests } from "../../src/store/attempts.ts";
import { recordDelivery } from "../../src/store/deliveries.ts";
import { followUps } from "../../src/store/follow-ups.ts";
import { randomFailures } from "../../src/store/random-failures.ts";
import { zip } from "../J-109/fixture.ts";
import { APP_ID, PRIVATE, T0, TEST_CHECK, TYPECHECK_CHECK } from "../J-106/records-fake.ts";
import { BASE, FAILS, J1_FILE, PRODUCT, product, TESTS_TEXT } from "../J-219/fake.ts";

/** checks: how the code's checks end, one time after another: "pass", or the files of the tests that fail. */
export interface Scenario { checks: ("pass" | string[])[]; onMain?: boolean; own?: Repeated[]; main?: Repeated[] }
export const OTHER = "tests/J-5/ball.spec.ts", TITLE = "[J-5#3] the ball crosses in 3 seconds";
const s = JSON.parse(process.argv[2]!) as Scenario;

const dir = mkdtempSync(join(tmpdir(), "j-251-"));
writeFileSync(join(dir, "key"), PRIVATE);
writeFileSync(join(dir, "aws"), `#!/bin/sh\ncat ${join(dir, "key")}\n`); chmodSync(join(dir, "aws"), 0o755);
registerHooks({ load: (url, context, next) => (url.endsWith("/src/proof/product-verdict.ts") ? { format: "module", shortCircuit: true, source: "export const productVerdict = async () => ({ green: true, summary: [], findings: [] });" } : next(url, context)) });

const p = product(s.onMain ? { [J1_FILE]: TESTS_TEXT } : {});
const TESTS: JobPatch = { repository: PRODUCT, job: "J-1", stage: "tests", baseSha: BASE, title: "J-1: tests", files: [{ path: J1_FILE, content: TESTS_TEXT }] };
const CODE: JobPatch = { repository: PRODUCT, job: "J-1", stage: "implementation", baseSha: BASE, title: "J-1: implementation", files: [{ path: "src/main.ts", content: "export const ready = true;\n" }] };
const records = productRecords(p.app);
let heldAt = BASE;
if (!s.onMain) {
  const w = jobWriter({ ...p.app, whole: { updated: async () => {} } }), pr = await w.apply(TESTS), r = await w.merge(pr, TESTS);
  if (r.status !== "merged") throw new Error(JSON.stringify(r));
  heldAt = r.sha;
  await records.append(await records.open(PRODUCT), "tests", (x) => recordDelivery(x, { stage: "tests", job: "J-1", pr, mergedAt: T0, held: { commit: r.sha, sha256: testsHash(TESTS.files) } }));
}

// Each new head of the code's branch has the next result, and a run of its own that holds its report.
const link = (n: number) => `https://github.com/${PRODUCT}/actions/runs/${n}/job/1`, heads: string[] = [];
const failing = (n: number): string[] => (n === 0 ? [J1_FILE] : s.checks[n - 1] === "pass" ? [] : (s.checks[n - 1] ?? []) as string[]);
const checksOf = (sha: string) => {
  if (sha === heldAt) return [{ ...FAILS[0]!, html_url: link(1000) }, FAILS[1]];
  if (sha !== p.refs[p.pulls.at(-1)!.head]) return [];
  if (!heads.includes(sha)) heads.push(sha);
  const n = heads.indexOf(sha) + 1;
  return [failing(n).length === 0 ? TEST_CHECK({ html_url: link(1000 + n) }) : { ...FAILS[0]!, html_url: link(1000 + n) }, TYPECHECK_CHECK()];
};
const report = (files: string[]) => JSON.stringify({ suites: files.filter((f) => f.endsWith(".spec.ts")).map((f) => ({ title: f.slice(6), file: f.slice(6), specs: [{ title: f === OTHER ? TITLE : "[J-1#1] it runs", file: f.slice(6), tests: [{ projectName: "phone", status: "unexpected", results: [{ status: "failed", error: { message: "4 s, not 3 s" } }] }] }] })) });
const answer = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
globalThis.fetch = (async (input: string, init: any = {}) => {
  const url = String(input), rest = url.replace(`https://api.github.com/repos/${PRODUCT}`, ""), method = init.method ?? "GET";
  let m: RegExpExecArray | null;
  if ((m = /^\/commits\/([0-9a-f]{40})\/check-runs/.exec(rest))) return answer({ check_runs: checksOf(m[1]!) });
  if (rest.startsWith("/commits?path=")) return answer([{ sha: heldAt }]);
  if ((m = /^\/commits\/([^/?]+)$/.exec(rest))) return answer({ sha: p.refs[decodeURIComponent(m[1]!)] });
  if (rest === "/check-runs" && method === "POST") return answer({ html_url: "https://github.com/x" }, 201);
  if ((m = /^\/actions\/runs\/(\d+)\/artifacts/.exec(rest))) return answer({ artifacts: [{ name: "test-report", expired: false, archive_download_url: `https://api.github.com/repos/${PRODUCT}/actions/artifacts/${m[1]}/zip` }] });
  if ((m = /^\/actions\/artifacts\/(\d+)\/zip$/.exec(rest))) {
    const f = failing(Number(m[1]) - 1000), bytes = (t: string) => new TextEncoder().encode(t);
    return new Response(zip([{ name: "unit.txt", bytes: bytes(f.filter((x) => !x.endsWith(".spec.ts")).map((x) => `fail ${x}\n`).join("")) }, { name: "playwright.json", bytes: bytes(report(f)) }]) as any);
  }
  if ((m = /^\/git\/refs\/heads\/(factory\/.+)$/.exec(rest)) && method === "PATCH") { p.refs[m[1]!] = JSON.parse(init.body).sha; return answer({}); }
  if (rest === "/git/ref/heads/main") return answer({ object: { sha: p.refs["main"] } });
  const auth = init.headers?.authorization === "Bearer workflow" ? { ...init, headers: { ...init.headers, authorization: "" } } : init;
  return p.app.fetch(url, auth);
}) as any;
const later = globalThis.setTimeout;
globalThis.setTimeout = ((f: () => void) => later(f, 0)) as any;

const said: string[] = [];
console.log = (...a: unknown[]) => { said.push(a.join(" ")); };
class Exit extends Error { readonly code: number; constructor(code: number) { super(`exit ${code}`); this.code = code; } }
process.exit = ((code = 0) => { throw new Exit(code as number); }) as never;
let round = 0;
async function gate(more: Record<string, string>) {
  const out = join(dir, `output-${++round}`);
  writeFileSync(out, "");
  Object.assign(process.env, { PATH: `${dir}:${process.env["PATH"]}`, PATCH: encodeJobPatch(CODE), GATE_APP_ID: String(APP_ID), AWS_REGION: "x", GITHUB_REPOSITORY: "tjgionet/minimum-viable-factory", GITHUB_RUN_ID: "77", GITHUB_TOKEN: "workflow", GITHUB_OUTPUT: out, FIRST: "", RESUME: "", SUSPECTS: "", SUSPECTS_AT: "", OWN_TESTS: "", MAIN_TESTS: "", READS: "", AGENT_MODEL: "", ...more });
  delete process.env["GITHUB_STEP_SUMMARY"];
  let code = 0;
  try { await import(`../../src/gate/job-apply-cli.ts?round=${round}`); } catch (e) { if (!(e instanceof Exit)) throw e; code = e.code; }
  return { code, out: Object.fromEntries(readFileSync(out, "utf8").split("\n").filter((l) => l !== "").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])) as Record<string, string> };
}
const first = await gate({ FIRST: "yes" });
const mergedFirst = p.merges.length > 0;
const second = first.out["resume"] === undefined ? undefined : await gate({
  RESUME: first.out["resume"], SUSPECTS: first.out["suspects"] ?? "", SUSPECTS_AT: first.out["commit"] ?? "",
  OWN_TESTS: s.own === undefined ? "" : encode(s.own), MAIN_TESTS: s.main === undefined ? "" : encode(s.main),
});
const store = await records.store(await records.open(PRODUCT));
process.stdout.write(JSON.stringify({
  first: { ...first, merged: mergedFirst }, second, merged: p.merges.length > 0, heads: heads.length, said, pulls: p.pulls.map((x) => x.state),
  refused: (await refusedAttempts(store, "J-1")).map((r) => ({ stage: r.stage, detail: r.detail })), toWriter: (await refusedTests(store, "J-1")).length,
  held: (await heldTests(store)).has("J-1"), random: (await randomFailures(store)).map(({ id: _, at: _at, ...r }) => r), followUps: (await followUps(store)).map((f) => `${f.rule}: ${f.title}`),
}));
