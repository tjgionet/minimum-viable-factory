// npm run setup:template [-- --apply]
// Makes the public template repository hold product-template/ as HEAD holds it (SETUP.md 5.3; J-183), signed in as gh is:
// creates it the first time, and marks it as a template. Dry run unless --apply.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { TEMPLATE_REPOSITORY } from "../../src/config.ts";
import { parseFlags, run } from "./cli.ts";
import { publishTemplate } from "./product-repo.ts";

const apply = parseFlags(process.argv.slice(2)).has("apply");
const view = spawnSync("gh", ["api", `repos/${TEMPLATE_REPOSITORY}`, "--jq", "[.private, .is_template] | @tsv"], { encoding: "utf8" });
const missing = view.status !== 0 && /HTTP 404/.test(view.stderr);
if (view.status !== 0 && !missing) throw new Error(`could not read ${TEMPLATE_REPOSITORY}: ${(view.stderr || view.error?.message || "").trim()}`);
const [isPrivate, isTemplate] = view.stdout.trim().split("\t");
if (isPrivate === "true") throw new Error(`${TEMPLATE_REPOSITORY} is private: CI could not check it`);

if (missing && !apply) {
  console.log(`Dry run: ${TEMPLATE_REPOSITORY} does not exist. Re-run with --apply to create it, public, with the files in product-template/.`);
} else {
  if (missing) run("gh", ["repo", "create", TEMPLATE_REPOSITORY, "--public", "--description", "Starter files for the factory's projects. Published from minimum-viable-factory's product-template/."]);
  const r = publishTemplate({
    root: fileURLToPath(new URL("../../", import.meta.url)), url: `https://github.com/${TEMPLATE_REPOSITORY}.git`, owner: TEMPLATE_REPOSITORY.split("/")[0]!, apply,
    git: ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"],
  });
  if (apply && isTemplate !== "true") run("gh", ["api", "-X", "PATCH", `repos/${TEMPLATE_REPOSITORY}`, "-F", "is_template=true"]);
  console.log(r.files.map((f) => `  ${f}`).join("\n"));
  console.log(r.current ? `${TEMPLATE_REPOSITORY} already holds these files.`
    : r.commit ? `Pushed to ${TEMPLATE_REPOSITORY}'s main as ${r.commit}.` : `Dry run: ${TEMPLATE_REPOSITORY} differs from these files. Re-run with --apply to push them.`);
  if (!apply && isTemplate !== "true") console.log(`Dry run: ${TEMPLATE_REPOSITORY} is not marked as a template yet. --apply marks it.`);
}
