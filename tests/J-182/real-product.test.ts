// J-182 (PRD-007 J-705 and J-706; ADR-0022): the console shows a product as products really are. Found 2026-12-26: a
// product's records name jobs that only its graph.md, prd/ and jobs/ hold, and the console replayed the records alone, so
// for tictactoe its status and results could only say "unavailable". J-705's and J-706's fixtures hold their own jobs.
//   src/console/status.ts: StatusSource gains an optional productFile(path): "graph.md", "prd/<name>.md" or "jobs/J-n.md"
//     on the product's main, undefined if absent, any other path refused without a request. githubStatusSource has it.
//     statusFromRecords reads the product's jobs first when the records hold none.
//   src/console/result.ts: a PRD that lists criteria has the jobs, in jobs/<J-n>.md, that pursue one of its criteria.
//   The deployed console can do both: its one file loads nothing but node:crypto and the AWS SDK.
// GitHub is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as nodeCrypto from "node:crypto";
import vm from "node:vm";
import { factoryConsole } from "../../infra/stacks/factory-console.ts";
import { githubResultSource, outcomeResults } from "../../src/console/result.ts";
import { COOKIE_NAME, issueSession } from "../../src/console/session.ts";
import { githubStatusSource, statusFromRecords } from "../../src/console/status.ts";

const PRODUCT = "acme/widget";
const FACTORY = "tjgionet/minimum-viable-factory";
const RUN = "https://github.com/acme/widget/actions/runs/7";
const line = (o: unknown) => JSON.stringify(o) + "\n";
const testNode = (n: number) => `tests/J-${n}/a.test.ts`;
const evidence = (n: number, passed: boolean) => line({ op: "evidence", evidence: { testNode: testNode(n), checkType: "integration", runAt: "2026-12-20T10:00:00.000Z", passed, commit: "abc1230", runLink: RUN } });

const MAIN: Record<string, string> = {
  "graph.md": `# Graph

## Outcomes

| ID | Outcome | Factory outcome |
|---|---|---|
| [PRD-001](prd/PRD-001-play.md) | Play | outcomes/play.md |
| [PRD-002](prd/PRD-002-score.md) | Keep score | outcomes/score.md |

## Jobs

| Job | Title | Requires | Anchors | Status |
|---|---|---|---|---|
| J-1 | Deal the cards | | \`src/\` | delivered |
| J-2 | Count the points | J-1 | \`src/\` | open |
`,
  "prd/PRD-001-play.md": "# PRD-001: Play\n\nOutcome: outcomes/play.md in tjgionet/minimum-viable-factory, approved by the owner.\nPersonas: a player\n\n## Done when\n- Cards are dealt\n\n## Criteria\n- PRD-001-C1 Seven cards are dealt [serves 1]\n",
  "prd/PRD-002-score.md": "# PRD-002: Keep score\n\nOutcome: outcomes/score.md in tjgionet/minimum-viable-factory, approved by the owner.\nPersonas: a player\n\n## Done when\n- Points are counted\n\n## Criteria\n- PRD-002-C1 A won round adds one point [serves 1]\n",
  "jobs/J-1.md": "### J-1 Deal the cards\nRequires: none. Anchors: `src/`.\nPursues: PRD-001-C1.\n",
  "jobs/J-2.md": "### J-2 Count the points\nRequires: J-1. Anchors: `src/`.\nPursues: PRD-002-C1.\n",
};
const STATE: Record<string, string> = {
  "nodes.jsonl": [1, 2].map((n) => line({ op: "node", node: { id: testNode(n), graph: "exploration", kind: "test", status: "open" } })).join(""),
  "edges.jsonl": [1, 2].map((n) => line({ op: "edge", edge: { src: testNode(n), dst: `J-${n}`, kind: "proves" } }) + line({ op: "edge", edge: { src: testNode(n), dst: `PRD-00${n}-C1`, kind: "proves" } })).join(""),
  "evidence.jsonl": evidence(1, true) + evidence(2, false),
};
const outcome = (title: string, done: string) => `# ${title}\n\nPersonas: a player\nRepository: ${PRODUCT}\n\nA card game.\n\n## Done when\n- ${done}\n`;
const OUTCOMES: Record<string, string> = { "outcomes/play.md": outcome("Play", "Cards are dealt"), "outcomes/score.md": outcome("Keep score", "Points are counted") };

function serve(url: string): { status: number; body: string } {
  for (const [prefix, files] of [
    [`https://raw.githubusercontent.com/${PRODUCT}/main/`, MAIN],
    [`https://raw.githubusercontent.com/${PRODUCT}/factory-state/state/`, STATE],
    [`https://raw.githubusercontent.com/${FACTORY}/main/`, OUTCOMES],
  ] as const) if (url.startsWith(prefix)) { const body = files[url.slice(prefix.length)]; return body === undefined ? { status: 404, body: "" } : { status: 200, body }; }
  if (url.startsWith(`https://api.github.com/repos/${PRODUCT}/actions/runs`)) return { status: 200, body: JSON.stringify({ workflow_runs: [] }) };
  if (url.startsWith(`https://api.github.com/repos/${PRODUCT}/`)) return { status: 200, body: "[]" };
  return { status: 599, body: "unexpected" };
}
const requests: { url: string; init: any }[] = [];
const fetch = async (url: string, init: any = {}) => {
  requests.push({ url: String(url), init });
  const a = serve(String(url));
  return { ok: a.status < 300, status: a.status, text: async () => a.body, json: async () => JSON.parse(a.body) };
};
const status = () => statusFromRecords(githubStatusSource({ fetch: fetch as any, repository: PRODUCT, ref: "factory-state" }), { repository: PRODUCT, requiredChecks: ["integration"], now: new Date("2026-12-26T12:00:00Z") });

test("the status of a product whose jobs are in its own files shows each job as its evidence decides", async () => {
  assert.deepEqual((await status()).jobs.map((j) => [j.id, j.title, j.proven, j.evidence.length > 0]), [["J-1", "Deal the cards", true, true], ["J-2", "Count the points", false, true]]);
});

test("each outcome has the jobs that pursue its criteria", async () => {
  const r = await outcomeResults(githubResultSource({ fetch: fetch as any, repository: PRODUCT, factoryRepository: FACTORY }), await status());
  assert.deepEqual(r.outcomes.map((o) => [o.outcome, o.jobs.map((j) => j.id), o.delivered, o.reason]), [["outcomes/play.md", ["J-1"], true, null], ["outcomes/score.md", ["J-2"], false, "jobs_unproven"]]);
});

test("only a product's own files are read, and without a credential", async () => {
  const source = githubStatusSource({ fetch: fetch as any, repository: PRODUCT, ref: "factory-state" });
  assert.equal(await source.productFile!("prd/not-there.md"), undefined);
  const n = requests.length;
  for (const bad of ["src/main.ts", "prd/../graph.md", "prd/a/b.md", "jobs/x.md", "jobs/J-1.md?x", "../graph.md", ""]) await assert.rejects(async () => source.productFile!(bad), JSON.stringify(bad));
  assert.equal(requests.length, n);
  for (const r of requests) assert.ok(!Object.keys(r.init.headers ?? {}).some((h) => h.toLowerCase() === "authorization"));
});

test("the deployed console shows that product's status and results", async () => {
  const MODEL = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6";
  const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
  const code = factoryConsole({ region: "us-east-1", accountId: "123456789012", modelIds: [MODEL], frontReservedConcurrency: 2, front: { ownerId: 14298783, clientId: "Iv1.fixtureclient", repository: FACTORY, chatModelId: MODEL } })
    .Resources.FrontFunction!.Properties.Code.ZipFile as string;
  class Command { input: any; constructor(input: any) { this.input = input; } }
  const sdk: Record<string, any> = {
    "@aws-sdk/client-secrets-manager": { SecretsManagerClient: class { async send() { return { SecretString: KEY }; } }, GetSecretValueCommand: Command },
    "@aws-sdk/client-dynamodb": { DynamoDBClient: class {}, GetItemCommand: Command, PutItemCommand: Command, UpdateItemCommand: Command },
    "@aws-sdk/client-bedrock-runtime": { BedrockRuntimeClient: class {}, ConverseStreamCommand: Command },
  };
  const module = { exports: {} as any };
  const lines: string[] = [];
  vm.runInContext(code, vm.createContext({
    module, exports: module.exports, fetch, Buffer, URL, URLSearchParams, TextEncoder, TextDecoder, setTimeout, structuredClone,
    awslambda: { streamifyResponse: (fn: any) => fn, HttpResponseStream: { from(s: any, prelude: any) { s.prelude = prelude; return s; } } },
    process: { env: { DRAFTS_TABLE: "t", SIGNING_KEY_ARN: "a", CLIENT_SECRET_ARN: "b", OWNER_ID: "14298783", GITHUB_CLIENT_ID: "Iv1.fixtureclient", REPOSITORY: FACTORY, MODEL_ID: MODEL, STATUS_REPOSITORY: PRODUCT, REQUIRED_CHECKS: "integration", STATUS_REF: "factory-state" } },
    require: (name: string) => { if (name in sdk) return sdk[name]; if (name === "node:crypto") return nodeCrypto; throw new Error(`front may not load ${name}`); },
    console: { log: (l: string) => void lines.push(String(l)), error: (l: string) => void lines.push(String(l)) },
  }), { filename: "index.js" });
  const get = async (path: string) => {
    const s: any = { text: "", write(c: any) { s.text += String(c); }, end() {} };
    await module.exports.handler({ version: "2.0", rawPath: path, rawQueryString: "", cookies: [`${COOKIE_NAME}=${issueSession(KEY, 14298783, new Date())}`], headers: {}, isBase64Encoded: false, requestContext: { http: { method: "GET", path } } }, s, {});
    return { status: s.prelude.statusCode, body: s.text as string };
  };
  const st = await get("/status");
  assert.equal(st.status, 200, `${st.body} ${lines.join(" ")}`);
  assert.deepEqual(JSON.parse(st.body).jobs.map((j: any) => [j.id, j.proven]), [["J-1", true], ["J-2", false]]);
  const r = await get("/results");
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(JSON.parse(r.body).outcomes.map((o: any) => o.delivered), [true, false]);
});
