// node src/consistency/review-cli.ts   (PR=<number>; the pull request's head fetched as the local ref "pr")
// J-145 (ADR-0046 points 2 to 4): the model reads one pull request of this repository against what it touches. Runs in
// factory-agents with the agents' AWS credentials and writes nothing: it hands its findings to the post job as the
// step output "findings" (base64 JSON), with "left_out", what it was not shown (J-213), or "skipped" with why. Over the daily cap, or for a change outside the paths
// that need it, it calls no model.
import { appendFileSync } from "node:fs";
import { capsFromEnv } from "../run/run.ts";
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { meteredCall } from "../product-owner/propose-run.ts";
import { buildPrompt } from "../untrusted/marked-data.ts";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { CONTEXT_CAPS, reviewContext, type Decision } from "./review-context.ts";
import { CONSISTENCY_REVIEW_INSTRUCTIONS, overCap, parseFindings, reviewNeeded } from "./review.ts";

const env = process.env;
const need = (n: string) => { const v = env[n]; if (!v || v.trim() === "") throw new Error(`${n} is not set`); return v.trim(); };
const repo = need("GITHUB_REPOSITORY"), pr = need("PR"), token = env["GITHUB_TOKEN"]?.trim();
const out = (k: string, v: string) => { if (env["GITHUB_OUTPUT"]) appendFileSync(env["GITHUB_OUTPUT"], `${k}=${v}\n`); console.log(`${k}: ${v.slice(0, 200)}`); };
const api = async (path: string, accept = "application/vnd.github+json") => {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, { headers: { Accept: accept, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
  return res;
};
if (!/^[0-9]{1,7}$/.test(pr)) throw new Error("PR is not a pull request number");
// The change is read with git (the workflow fetched the pull request's head as "pr"), never its description.
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
const files = git("diff", "--name-only", "origin/HEAD...pr").split("\n").filter((x) => x !== "").map((filename) => ({ filename }));
if (!reviewNeeded(files.map((f) => f.filename))) { out("skipped", "the change touches no decision, mandate, job, guide or agent instructions"); process.exit(0); }
const today = new Date().toISOString().slice(0, 10);
const runs = (await (await api(`/actions/workflows/consistency-review.yml/runs?created=${today}&per_page=100`)).json()) as { total_count: number };
const cap = Number(env["FACTORY_CONSISTENCY_DAILY_CAP"] ?? "10");
if (overCap(Math.max(0, runs.total_count - 1), cap)) { out("skipped", `the daily cap of ${cap} runs is reached`); process.exit(0); }
const diff = git("diff", "origin/HEAD...pr");
const read = async (path: string) => { try { return await (await api(`/contents/${path}`, "application/vnd.github.raw")).text(); } catch { return undefined; } };
const cited = [...new Set(diff.match(/\bADR-[0-9]{4}\b/g) ?? [])];
const adrList = ((await (await api("/contents/adr")).json()) as { name: string }[]).map((x) => x.name);
const decisions: Decision[] = [];
for (const id of cited) {
  const f = adrList.find((n) => n.startsWith(`${id}-`));
  // Those past the count are only named, so they are not read.
  const text = f === undefined ? undefined : decisions.length < CONTEXT_CAPS.decisions ? await read(`adr/${f}`) : "";
  if (text !== undefined) decisions.push({ id, path: `adr/${f}`, text });
}
const [agents, graph] = [await read("AGENTS.md"), await read("graph.md")];
const shown = reviewContext({ diff, ...(agents ? { agents } : {}), ...(graph ? { graph } : {}), decisions });
const marker = randomUUID();
const prompt = buildPrompt(CONSISTENCY_REVIEW_INSTRUCTIONS, shown.blocks, marker);
const meter = meteredCall(bedrockCliModel({ modelId: need("FACTORY_MODEL_ID"), region: need("AWS_REGION"), maxTokens: 4000 }), capsFromEnv(env, new Date()), () => new Date());
const r = await meter.call({ intentId: `consistency-${pr}`, prompt });
console.log(`${meter.usage.calls} call(s), ${meter.usage.tokens} tokens, $${meter.usage.costUsd.toFixed(4)}`);
out("findings", Buffer.from(JSON.stringify(parseFindings(r.output))).toString("base64"));
out("left_out", Buffer.from(JSON.stringify(shown.leftOut)).toString("base64"));
