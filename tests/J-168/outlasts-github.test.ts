// J-168 (ADR-0033, ADR-0046): CI's deferral check outlasts a short GitHub failure. On 2026-12-26 it failed two pull
// requests that had nothing wrong (#460, #463): GitHub answered 503 to one of the files it reads for longer than
// J-152's two waits, six seconds in all.
//   src/consistency/deferrals.ts productProvenCount takes wait? (ms) => Promise<void>, a real timer by default, and
//     keeps trying a read that fails with one of J-152's statuses for at least a minute, and for at most five.
//     A read that never recovers rejects, naming the file and GitHub's status: it never passes on a count it could
//     not take. politeFetch's own default stays J-152's.
// No network calls and no real waits: GitHub and the clock are faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { productProvenCount } from "../../src/consistency/deferrals.ts";

const BASE = "https://raw.githubusercontent.com/acme/widget/";
const PRD_PATH = "prd/PRD-001-widget.md";
const T = "tests/J-1/a.test.ts";
const line = (o: object) => JSON.stringify(o) + "\n";
const evidence = (checkType: string) => line({ op: "evidence", evidence: { testNode: T, checkType, runAt: "2026-12-21T10:00:00.000Z", passed: true, commit: "c".repeat(40), runLink: "https://github.com/acme/widget/actions/runs/1" } });
const FILES: Record<string, string> = {
  "HEAD/graph.md": `# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](${PRD_PATH}) | Widget | outcomes/widget.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | One | | \`src/\` | open |\n`,
  [`HEAD/${PRD_PATH}`]: "# PRD-001\n\n## Jobs\n\n### J-1 One\n- It works.\n",
  "factory-state/state/nodes.jsonl": line({ op: "node", node: { id: T, graph: "exploration", kind: "test", title: T, status: "open" } }),
  "factory-state/state/edges.jsonl": line({ op: "edge", edge: { src: T, dst: "J-1", kind: "proves" } }),
  "factory-state/state/evidence.jsonl": evidence("integration") + evidence("type_check"),
};

/** Counts the product's proven jobs while GitHub answers `status` for one file until `until` ms of waiting have passed. */
async function count(failing: string, until: number, status = 503) {
  let clock = 0;
  const fetch = async (url: string) => {
    const path = url.slice(BASE.length);
    if (path === failing && clock < until) return new Response("unavailable", { status });
    const text = FILES[path];
    return new Response(text ?? "404: Not Found", { status: text === undefined ? 404 : 200 });
  };
  const wait = async (ms: number) => { clock += ms; };
  try {
    return { proven: await productProvenCount({ fetch, wait, repository: "acme/widget", now: new Date("2026-12-21T12:00:00Z") }), waited: clock };
  } catch (e) {
    return { error: (e as Error).message, waited: clock };
  }
}

test("a read that fails for up to a minute and then recovers is counted", async () => {
  assert.deepEqual(await count("HEAD/graph.md", 0), { proven: 1, waited: 0 }, "nothing failing, nothing waited for");
  for (const path of Object.keys(FILES)) {
    for (const until of [6_001, 60_000]) {
      const r = await count(path, until);
      assert.equal(r.proven, 1, `${path} failing for ${until} ms: ${r.error}`);
    }
  }
  assert.equal((await count("HEAD/graph.md", 60_000, 429)).proven, 1, "a 429 too");
});

test("a read that never recovers fails the check, naming the file, within five minutes", async () => {
  for (const path of Object.keys(FILES)) {
    const r = await count(path, Infinity);
    assert.equal(r.proven, undefined, `${path}: no count`);
    assert.match(r.error!, /503/, path);
    assert.ok(r.error!.includes(path.replace(/^(?:HEAD|factory-state)\//, "")), `${path} is named: ${r.error}`);
    assert.ok(r.waited <= 5 * 60_000, `${path}: waited ${r.waited} ms`);
  }
});
