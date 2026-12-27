// `npm run check:template` (J-183): exits 1 if a new project's repository would not start with product-template/ as HEAD holds it.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { TEMPLATE_REPOSITORY } from "../config.ts";
import { politeFetch } from "./deferrals.ts";
import { templateProblem } from "./template.ts";

const git = spawnSync("git", ["-C", fileURLToPath(new URL("../../", import.meta.url)), "rev-parse", "HEAD:product-template"], { encoding: "utf8" });
if (git.status !== 0) throw new Error(`could not read product-template: ${git.stderr.trim()}`);
const token = process.env["GITHUB_TOKEN"]?.trim();
const fetch = politeFetch(globalThis.fetch, { ...(token ? { token } : {}), wait: (ms) => new Promise((r) => setTimeout(r, ms)), attempts: 7 });
const problem = await templateProblem({ fetch, repository: TEMPLATE_REPOSITORY, tree: git.stdout.trim() });
console.log(problem ?? `${TEMPLATE_REPOSITORY} holds product-template/.`);
process.exit(problem === undefined ? 0 : 1);
