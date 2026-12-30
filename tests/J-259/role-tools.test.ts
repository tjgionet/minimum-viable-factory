// J-259 (kit H2; ADR-0007 points 2 and 4): a call to a tool an agent was not given is a finding. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { proposeStage } from "../../src/build-job/build-job.ts";
import { outsideCalls, recordOutsideCalls, ROLE_TOOLS } from "../../src/run/role-tools.ts";
import { runLedger, workflowRunId } from "../../src/run/run-ledger.ts";
import type { RunContent } from "../../src/run/trace.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { call, caps, CODE_FILES, read, scripted, snapshot, stage, T0, write } from "../J-113/fixture.ts";

const ENV = { GITHUB_REPOSITORY: "acme/factory", GITHUB_RUN_ID: "51200000001", GITHUB_RUN_ATTEMPT: "1" };
/** A build whose agent answers with these calls, as its ledger hands the run and its content to the gate. */
async function build(...replies: ReturnType<typeof call>[][]) {
  let content = "";
  const l = runLedger({ model: scripted(...replies).fn, runId: workflowRunId(ENV, "implementation"), caps: caps(), now: () => T0, write: () => {}, writeContent: (c) => { content = c; } });
  await proposeStage({ ...stage({ stage: "implementation", snap: snapshot(), model: l.model }) });
  return { run: l.finish("frontier-empty"), content: JSON.parse(content) as RunContent };
}

test("[J-259#1] a call to a tool the role does not have leaves one finding with the role, the tool and the run, and the others none", async () => {
  const { run, content } = await build([call("fetch_url", { url: "https://example.com" }), read("src/main.ts")], [call("fetch_url", { url: "https://example.com" })], [write(CODE_FILES)]);
  const store = new MemoryGraphStore();
  assert.equal((await recordOutsideCalls(store, run, content)).length, 1, "asked twice, said once");
  const [f] = await store.listNodes({ graph: "exploration", kind: "finding" });
  assert.equal(f!.status, "open");
  assert.deepEqual([f!.payload!["role"], f!.payload!["tool"], (f!.payload!["trace"] as any).runId], ["implementation", "fetch_url", run.runId]);
  const own = await build([read("src/main.ts")], [write(CODE_FILES)]);
  assert.deepEqual(outsideCalls(own.run, own.content), []);
});

test("[J-259#2] one asked for in the last reply, which nothing answered, is found too, and one in the trace without its content", async () => {
  const last = await build([call("git_push", {}), write(CODE_FILES)]);
  assert.deepEqual(outsideCalls(last.run, last.content).map((c) => c.tool), ["git_push"]);
  const first = await build([call("git_push", {})], [write(CODE_FILES)]);
  assert.deepEqual(outsideCalls(first.run).map((c) => c.tool), ["git_push"]);
});

test("[J-259#3] a role with no list has no tools", async () => {
  const { run, content } = await build([read("src/main.ts")], [write(CODE_FILES)]);
  assert.deepEqual(outsideCalls({ ...run, runId: run.runId.replace("#implementation", "#newcomer") }, content).map((c) => [c.role, c.tool]), [["newcomer", "read_files"], ["newcomer", "write_files"]]);
});

test("[J-259#4] every role that calls a model has its list", () => {
  const root = new URL("../../src/", import.meta.url), roles = new Set<string>();
  for (const f of readdirSync(root, { recursive: true, encoding: "utf8" }).filter((x) => x.endsWith("-cli.ts"))) {
    const text = readFileSync(new URL(f, root), "utf8");
    if (!text.includes("= githubLedger(")) continue;
    const role = /= githubLedger\(\{ env, role: (?:"([a-z-]+)"|stage),/.exec(text);
    assert.ok(role, `${f} says its role`);
    for (const r of role[1] === undefined ? ["tests", "implementation"] : [role[1]]) roles.add(r);
  }
  assert.deepEqual([...roles].sort(), [...ROLE_TOOLS.keys()].sort());
  for (const [role, tools] of ROLE_TOOLS) assert.ok(tools.length > 0, role);
});

test("[J-259#5] the gate records them with the run, from what it read, kept or not", () => {
  const cli = readFileSync(new URL("../../src/gate/run-record-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /if \(await recordRunOnce\(store, r\)\) \{[^\n]*await recordOutsideCalls\(store, r, read\.get\(r\.runId\)\)/);
  assert.ok(cli.indexOf("read.set(c.runId, c);") < cli.indexOf("holdsSecret(c)"));
});
