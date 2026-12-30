// node src/gate/run-record-cli.ts
// J-124: records the run records the agent jobs of this workflow run handed over (RUNS: base64 lines, one per agent
// job, separated by spaces; RUN_REPOSITORIES: the product, as each agent job named it, the first given is used), in the product's records, each once. Runs in factory-gate
// with the gate's AWS credentials, which can read the gate app's key and nothing else; the key is never printed.
// A run record that is not this workflow run's is refused. Nothing to record is not an error.
import { holdsSecret } from "../enterprise/secrets.ts";
import { runRole } from "../store/run-id.ts";
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { productRecords } from "./product-records.ts";
import { isThisWorkflowRun, recordRunOnce } from "./run-records.ts";
import { decodeRunRecord } from "../run/run-ledger.ts";
import { recordTraceFindings, traceAgentVersion, traceCompleteness, type RunContent } from "../run/trace.ts";
import { outsideCalls, recordOutsideCalls } from "../run/role-tools.ts";
import { decodeRunContent, replayRun, traceFileName } from "../run/replay.ts";
import { readRunArtifact } from "../reviewer/screenshots.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const runs = (env["RUNS"] ?? "").split(/\s+/).filter((s) => s !== "").map(decodeRunRecord);
const repository = (env["RUN_REPOSITORIES"] ?? "").split(/\s+/).find((s) => s !== "") ?? "";
if (runs.length === 0 || repository === "") {
  console.log("No run record to record.");
  process.exit(0);
}
for (const r of runs) if (!isThisWorkflowRun(r.runId, env)) throw new Error(`${r.runId} is not this workflow run's`);
// J-403 (ADR-0008, J-107): the gate sets each trace's agent version itself, from the role the run ID names and the model
// the trace records; it never takes a version from the agent job. A role or model it cannot version leaves the trace
// without one, so the trace is incomplete and a finding says so.
for (const r of runs) {
  const role = runRole(r.runId) ?? "";
  if (r.traces) r.traces = r.traces.map((t) => {
    const { agentVersion: _ignored, ...rest } = t;
    void _ignored;
    try { return t.modelId ? { ...rest, agentVersion: traceAgentVersion(role, t.modelId) } : rest; } catch { return rest; }
  });
}
// J-404 (ADR-0008 point 2): each agent job's trace artifact holds the content behind its trace's hashes. The gate reads
// them with the workflow's own token (actions: read), keeps a run's content only if it is this run's, and replays it
// against the trace: what does not match is said, and still stored, so the records show what the agent job handed over.
// J-193: a run of the factory holds many steps' artifacts; only this step's are read.
const round = env["ROUND"] ?? "";
const contents = new Map<string, RunContent>();
/** What was read of each run, kept or not. */
const read = new Map<string, RunContent>();
const replays: string[] = [];
{
  const token = env["GITHUB_TOKEN"]?.trim();
  const runLink = `https://github.com/${env["GITHUB_REPOSITORY"] ?? ""}/actions/runs/${env["GITHUB_RUN_ID"] ?? ""}`;
  try {
    const names: string[] = [];
    for (let page = 1; page <= 10; page++) {
      const res = await fetch(`https://api.github.com/repos/${env["GITHUB_REPOSITORY"] ?? ""}/actions/runs/${env["GITHUB_RUN_ID"] ?? ""}/artifacts?per_page=100&page=${page}`, {
        headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-gate", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      });
      if (!res.ok) { replays.push(`trace artifacts not listed (${res.status})`); break; }
      const listed = ((await res.json()) as { artifacts?: { name?: unknown }[] }).artifacts ?? [];
      names.push(...listed.map((a) => String(a.name)).filter((n) => n.endsWith(round) && /^trace-[a-z-]+$/.test(n.slice(0, n.length - round.length))));
      if (listed.length < 100) break;
    }
    for (const artifact of names) {
      const a = await readRunArtifact({ fetch: globalThis.fetch as any, runLink, artifact, names: ["trace.json"], ...(token ? { token } : {}) });
      if (!a.ok || a.files["trace.json"] === undefined) { replays.push(`${artifact}: not read`); continue; }
      try {
        const c = decodeRunContent(a.files["trace.json"]);
        if (runs.some((r) => r.runId === c.runId)) {
          read.set(c.runId, c);
          // J-255: a records branch is as public as its product. The trace's hashes stay; what holds a secret is not kept.
          if (holdsSecret(c)) replays.push(`${artifact}: holds a string shaped like a secret (ER-001), so it is not kept`);
          else contents.set(c.runId, c);
        }
        else replays.push(`${artifact}: not one of this run's records`);
      } catch (e) {
        replays.push(`${artifact}: ${(e as Error).message}`);
      }
    }
  } catch (e) {
    replays.push(`trace artifacts not read: ${(e as Error).message}`);
  }
  for (const r of runs) {
    const c = contents.get(r.runId);
    if (!c) { replays.push(`${r.runId.split("#")[1]}: no content, so it cannot be replayed`); continue; }
    const rep = replayRun(r, c);
    replays.push(`${r.runId.split("#")[1]}: replay ${rep.filter((i) => i.matched).length} of ${rep.length} intent(s) match`);
  }
}

const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");
const key = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (key.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(key.stderr || "").trim().split("\n")[0]}`);
const app = { fetch: globalThis.fetch as any, appId, privateKey: key.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() };
const records = productRecords(app);
const ctx = await records.open(repository);
const done = await records.append(ctx, `run records of ${env["GITHUB_RUN_ID"]}`, async (store) => {
  const recorded: string[] = [];
  // J-403: completeness is computed every run, and each incomplete trace of a newly recorded run is a finding.
  for (const r of runs) if (await recordRunOnce(store, r)) { recorded.push(r.runId); await recordTraceFindings(store, r); await recordOutsideCalls(store, r, read.get(r.runId)); }
  return recorded;
}, (recorded) => recorded.filter((id) => contents.has(id)).map((id) => ({ path: `traces/${traceFileName(id)}`, content: JSON.stringify(contents.get(id)) })));
const line = runs.map((r) => `${r.runId.split("#")[1]}: ${r.usage.calls} call(s), ${r.usage.tokens} tokens, $${r.usage.costUsd.toFixed(4)}${r.usage.unpricedCalls ? `, ${r.usage.unpricedCalls} unpriced` : ""}, ended ${r.endedBy}`).join("; ");
const traces = runs.flatMap((r) => r.traces ?? []);
const completeness = traceCompleteness(traces);
const traced = traces.length === 0 ? "no traces" : `trace completeness ${(completeness.rate * 100).toFixed(0)}% of ${traces.length}${completeness.incomplete.length ? `; incomplete: ${completeness.incomplete.map((i) => `${i.intentId} (${i.missing.slice(0, 3).join(", ")})`).join("; ")}` : ""}`;
// J-259: a call to a tool the role does not have did nothing, and is said.
const outside = runs.flatMap((r) => outsideCalls(r, read.get(r.runId)));
const said = `Recorded ${done.result.length} run record(s) in ${repository}${done.commit ? `, records commit ${done.commit}` : ""}: ${line}; ${traced}; ${replays.join("; ") || "no replay"}${outside.length === 0 ? "" : `; asked for a tool it does not have: ${outside.map((c) => `${c.role}: ${c.tool}`).join(", ")}`}.`;
console.log(said);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Gate: run records\n\n${said}\n`);
