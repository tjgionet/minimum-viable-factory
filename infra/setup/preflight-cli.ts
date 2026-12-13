// npm run infra:preflight (ADR-0015 rule 6, ADR-0019, SETUP.md 3.1).
// Reads the OIDC subject GitHub sends for this repository, and writes it to infra/out/subject.json with --apply.
// Dry run unless --apply is given.
import { mkdirSync, writeFileSync } from "node:fs";
import { REPOSITORY } from "../../src/config.ts";
import { readExpectedSubject, type RepoIds } from "./preflight.ts";
import { OUT_DIR, parseFlags, run } from "./cli.ts";

const flags = parseFlags(process.argv.slice(2));
const apply = flags.has("apply");

const [owner, repo] = REPOSITORY.split("/");
if (!owner || !repo) throw new Error(`REPOSITORY must be owner/repo, got "${REPOSITORY}"`);

const repoInfo = JSON.parse(run("gh", ["api", `repos/${REPOSITORY}`])) as { id: number; owner: { id: number; login: string } };
if (repoInfo.owner.login !== owner) throw new Error(`GitHub says the owner is "${repoInfo.owner.login}", not "${owner}"`);

const ids: RepoIds = { owner, ownerId: String(repoInfo.owner.id), repo, repoId: String(repoInfo.id) };
const body = run("gh", ["api", `repos/${REPOSITORY}/actions/oidc/customization/sub`]);
const subject = readExpectedSubject(body, ids, "factory-agents");

console.log(`Expected subject for factory-agents: ${subject}`);

if (!apply) {
  console.log("Dry run: would write it to infra/out/subject.json. Re-run with --apply to write it.");
  process.exit(0);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(new URL("subject.json", OUT_DIR), JSON.stringify({ subject }, null, 2) + "\n");
console.log("Wrote infra/out/subject.json. Next: npm run infra:deploy -- FactoryAgentAccess ...");
