// node src/search/search-cli.ts   (PRODUCT; SEARCH_FOR: empty, a follow-up's ID, or a factory job's, J-<n>)
// J-212 (ADR-0052 points 2 and 4): the searcher's job, in factory-agents. It searches this factory, with the files each new
// project starts with, and every project that has a budget, and spends from PRODUCT's month. It hands its report to the
// gate as the step output "search", and writes nothing. No fault left to search for makes no model call.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { capsFromEnv } from "../run/run.ts";
import { BUDGETS_FILE, requireBudget } from "../run/budget-check.ts";
import { readBudgets } from "../run/budget.ts";
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { endedBy, githubLedger } from "../run/run-ledger.ts";
import { FOLLOW_UPS_PATH, parseFollowUps } from "../console/answer.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { replayState } from "../store/records.ts";
import { jobFault, knownOf, nextFault } from "./fault.ts";
import { searchPlaces } from "./places.ts";
import { runSearch } from "./search-run.ts";
import { seenIn } from "./seen.ts";
import { oneLine, SEARCH_REFUSALS, SEARCHER_TOOL } from "./variant-search.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const say = (text: string) => { console.log(text); if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `${text}\n\n`); };
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const product = need("PRODUCT"), wanted = env["SEARCH_FOR"]?.trim() ?? "", now = () => new Date();
const projects = [...new Set(readBudgets(BUDGETS_FILE).map((b) => b.product))].filter((p) => /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/.test(p));
if (!projects.includes(product)) throw new Error(`${product} is not a project with a budget`);
if (wanted !== "" && !/^(J-[0-9]{1,6}|[0-9a-f]{32})$/.test(wanted)) throw new Error("SEARCH_FOR is a follow-up's ID or a factory job's");

const snap = await readRecords(githubApiCall(globalThis.fetch as any, product, env["RECORDS_READ_TOKEN"]));
const store = await replayState(async (f) => (f === "nodes.jsonl" || f === "runs.jsonl" || f === "evidence.jsonl" ? snap.texts.get(f) : undefined));
const fault = wanted.startsWith("J-")
  ? jobFault({ job: wanted, prds: readdirSync("prd").filter((f) => f.endsWith(".md")).map((f) => readFileSync(join("prd", f), "utf8")), change: git("log", "-p", "--no-merges", "--format=%s", "-E", `--grep=^${wanted}: `, "--", "src", ".github", "product-template", "infra") })
  : await nextFault(store, { product, decided: existsSync(FOLLOW_UPS_PATH) ? parseFollowUps(readFileSync(FOLLOW_UPS_PATH, "utf8")) : [], ...(wanted === "" ? {} : { followUp: wanted }) });
if (fault === undefined) {
  say(wanted === "" ? `### Search\n\n${product} shows no fault that was not searched for already.` : `### Search\n\n${wanted} is not a fault that can be searched for.`);
  process.exit(wanted === "" ? 0 : 1);
}

const caps = capsFromEnv(env, now());
const month = await requireBudget({ env, product, now: now() });
const at = mkdtempSync(join(tmpdir(), "search-"));
const checkouts = [{ repository: need("GITHUB_REPOSITORY"), dir: process.cwd() }, ...projects.map((repository, i) => {
  const dir = join(at, String(i));
  git("clone", "--quiet", "--depth", "1", `https://github.com/${repository}.git`, dir);
  return { repository, dir };
})];
const ledger = githubLedger({ env, role: "searcher", month, modelId: need("FACTORY_MODEL_ID"), model: bedrockCliModel({ modelId: need("FACTORY_MODEL_ID"), region: need("AWS_REGION"), maxTokens: 8000, tool: SEARCHER_TOOL }), caps, now, repository: product });
const seen = await seenIn(fault, checkouts.find((c) => c.repository === product)!.dir);
const result = await runSearch({ fault: seen, places: searchPlaces(checkouts), model: ledger.model, caps, now });
const untold = !result.ok && result.reason === SEARCH_REFUSALS.cannotTell;
// That it cannot be told is an answer, not a run that was stopped, which would be one more fault to search for.
ledger.cameTo(result);
ledger.finish(untold ? "frontier-empty" : endedBy(result));
const usage = `${result.usage.calls} call(s), ${result.usage.tokens} tokens, $${result.usage.costUsd.toFixed(4)}`;
const hand = (report: unknown) => { if (env["GITHUB_OUTPUT"]) appendFileSync(env["GITHUB_OUTPUT"], `search=${Buffer.from(JSON.stringify(report)).toString("base64")}\n`); };
if (!result.ok && untold) {
  // J-225: no search was made, and none is recorded; that it could not be told is, so that it is not paid for again.
  say(`### Search for more like: ${fault.title}\n\nNot searched: what is known does not tell what went wrong: ${result.detail} (${usage})`);
  hand({ fault: fault.fault, title: oneLine(fault.title, 300), known: knownOf(fault), missing: result.detail });
  process.exit(0);
}
if (!result.ok) {
  say(`### Search for more like: ${fault.title}\n\nRefused: \`${result.reason}\`: ${result.detail} (${usage})`);
  process.exit(1);
}
const r = result.report;
const line = (m: { repository: string; path: string; line: number; reason: string }) => `- ${m.repository} ${m.path}:${m.line}: ${m.reason}`;
say([`### Search for more like: ${r.title}`, "", `Searched ${r.searched.map((p) => `${p.repository} (${p.files} files)`).join(", ")} for:`, ...r.patterns.map((p) => `- \`${p.pattern}\`: ${p.why}`), "",
  `${r.kept.length} kept:`, ...r.kept.map(line), "", `${r.setAside.length} set aside:`, ...r.setAside.map(line), ...(r.notShown.length > 0 ? ["", `Found but not looked at: ${r.notShown.join(", ")}`] : []), "", usage].join("\n"));
hand(r);
