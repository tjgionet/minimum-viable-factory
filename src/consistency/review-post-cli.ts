// node src/consistency/review-post-cli.ts   (PR, HEAD_SHA, FINDINGS and LEFT_OUT, or SKIPPED, DISMISS, GITHUB_TOKEN)
// J-145 (ADR-0046 point 3): comments the consistency review's findings on the pull request and sets its status,
// "consistency-review": failure only while a finding holds the change (one of the owner's four cases) and the owner has
// not dismissed it, by re-running the review with dismiss: true. Reads no issue, comment or pull request text; holds no
// AWS access and calls no model.
import { commentBody, parseFindings, statusFor } from "./review.ts";

const env = process.env;
const need = (n: string) => { const v = env[n]; if (!v || v.trim() === "") throw new Error(`${n} is not set`); return v.trim(); };
const repo = need("GITHUB_REPOSITORY"), pr = need("PR"), token = need("GITHUB_TOKEN");
const api = async (path: string, init: { method?: string; body?: unknown } = {}) => {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, { method: init.method ?? "GET", headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` }, ...(init.body ? { body: JSON.stringify(init.body) } : {}) });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${init.method ?? "GET"} ${path}`);
  return res.json();
};
const skipped = env["SKIPPED"]?.trim();
if (!skipped && !env["FINDINGS"]?.trim()) { console.log("Nothing to post."); process.exit(0); }
const findings = skipped ? [] : parseFindings(Buffer.from(need("FINDINGS"), "base64").toString("utf8").replace(/^\[/, '{"findings":[').replace(/\]$/, "]}"));
const left: unknown = env["LEFT_OUT"]?.trim() ? JSON.parse(Buffer.from(env["LEFT_OUT"], "base64").toString("utf8")) : [];
if (!Array.isArray(left) || !left.every((x) => typeof x === "string")) throw new Error("LEFT_OUT is not a list of names");
const leftOut = left as string[];
const head = need("HEAD_SHA");
if (!/^[0-9a-f]{40}$/.test(head)) throw new Error("HEAD_SHA is not a commit");
const dismissed = env["DISMISS"]?.trim() === "true";
await api(`/issues/${pr}/comments`, { method: "POST", body: { body: commentBody(findings, skipped ? { skipped } : { leftOut }) } });
const state = statusFor(findings, dismissed);
await api(`/statuses/${head}`, { method: "POST", body: { state, context: "consistency-review", description: state === "failure" ? "a finding holds this pull request for the owner" : dismissed ? "the owner dismissed the findings" : "nothing holds this pull request" } });
console.log(`consistency-review: ${state} (${findings.length} finding(s))`);
