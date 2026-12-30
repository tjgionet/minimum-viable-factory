// Run by .github/workflows/gate-outcomes.yml: merges approved outcome pull requests (J-703 part B, ADR-0014).
// Uses the workflow's own token, which this workflow limits to contents and pull requests write and checks read.
import { REPOSITORY } from "../config.ts";
import { mandateOwners } from "../enterprise/waivers.ts";
import { gateOutcomes, githubGate, untilChecked } from "./outcome-merge.ts";

const token = process.env["GITHUB_TOKEN"];
const app = process.env["CONSOLE_APP_SLUG"];
if (!token) throw new Error("GITHUB_TOKEN is not set");
if (!app || !/^[a-z0-9-]+$/.test(app)) throw new Error("CONSOLE_APP_SLUG must be the console GitHub App's slug");

const r = await untilChecked(() => gateOutcomes(githubGate({ fetch: globalThis.fetch as any, token, repository: REPOSITORY }), {
  appLogin: `${app}[bot]`,
  repository: REPOSITORY,
  mapped: true,
  promised: true,
  owners: mandateOwners(new URL("../../enterprise/", import.meta.url).pathname, new URL("../../adr/", import.meta.url).pathname),
  log: (line) => console.log(line),
}), () => new Promise((done) => setTimeout(done, 15_000)));
console.log(`Merged ${r.merged.length}; left ${r.left.length}.`);
