// node src/measure/repeat-cli.ts find | own <product folder> | main <product folder>
// J-251: the jobs of .github/workflows/build-job.yml that run a product's tests again and again. They hold no credential: they run the
// product's code. find: waits until the gate has opened the pull request of PATCH, and gives its commit as the output ref, unless the
// job's tests are on main already. own: that job's tests, on that code. main: the tests of SUSPECTS, on main. Output: repeats.
import { appendFileSync, globSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { decodeJobPatch, isTestPath, jobBranch } from "../build-job/job-patch.ts";
import { encode, MAIN_TIMES, OWN_TIMES, readNames, repeat } from "./repeat.ts";

const env = process.env, [what, folder] = process.argv.slice(2);
const give = (name: string, value: string) => { if (env["GITHUB_OUTPUT"]) appendFileSync(env["GITHUB_OUTPUT"], `${name}=${value}\n`); };
const get = (path: string) => fetch(`https://api.github.com/repos/${path}`, { headers: { accept: "application/vnd.github.raw+json", "user-agent": "factory", ...(env["GITHUB_TOKEN"] ? { authorization: `Bearer ${env["GITHUB_TOKEN"]}` } : {}) } });

if (what === "find") {
  const p = decodeJobPatch(env["PATCH"] ?? ""), branch = jobBranch(p, (s) => createHash("sha256").update(s, "utf8").digest("hex"));
  const onMain = await get(`${p.repository}/contents/tests/${p.job}?ref=${p.baseSha}`);
  if (onMain.status !== 404) { console.log(onMain.ok ? `${p.job}'s tests are on main already, and locked: they do not run again.` : `GitHub answered ${onMain.status} for ${p.job}'s tests.`); process.exit(0); }
  // The gate writes the branch file by file, the job's tests first, so it is whole once it holds the patch.
  const whole = async (sha: string) => { for (const f of p.files) { const r = await get(`${p.repository}/contents/${f.path.split("/").map(encodeURIComponent).join("/")}?ref=${sha}`); if (!r.ok || await r.text() !== f.content) return false; } return true; };
  for (let i = 0; i < 40; i++) {
    const r = await get(`${p.repository}/git/ref/heads/${branch}`), sha = r.ok ? String(((await r.json()) as { object: { sha: string } }).object.sha) : "";
    if (sha !== "" && await whole(sha)) { console.log(`${p.job}'s code is at ${sha}.`); give("ref", sha); process.exit(0); }
    await new Promise((done) => setTimeout(done, 15_000));
  }
  console.log(`The gate did not open ${branch} within ten minutes.`);
} else if ((what === "own" || what === "main") && folder !== undefined) {
  const dir = resolve(folder), only = what === "main" ? readNames(env["SUSPECTS"] ?? "") : undefined;
  const files = only === undefined ? globSync(`tests/${decodeJobPatch(env["PATCH"] ?? "").job}/**/*.{test,spec}.ts`, { cwd: dir }).filter(isTestPath).sort() : [...new Set(only.map((t) => t.file))];
  const seen = repeat({ dir, files, ...(only === undefined ? {} : { only }), times: only === undefined ? OWN_TIMES : MAIN_TIMES, timeoutMs: (only === undefined ? 15 : 40) * 60_000 });
  for (const r of seen) console.log(`${r.failed === 0 ? "same" : r.passed === 0 ? "fails" : "RANDOM"}: ${r.file} ${r.title} ${r.project}: passed ${r.passed}, failed ${r.failed}`);
  give("repeats", encode(seen));
} else throw new Error("say find, own or main, and for the last two the product's folder");
