// npm run setup:product -- --repository <owner>/<name> [--apply]
// Starts a new, empty product repository with the files in product-template/ (SETUP.md 5.3; J-175), signed in as gh is.
// Run before main is protected. Dry run unless --apply.
import { fileURLToPath } from "node:url";
import { parseFlags } from "./cli.ts";
import { startProduct } from "./product-repo.ts";

const flags = parseFlags(process.argv.slice(2));
const repository = flags.one("repository") ?? "";
if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repository)) throw new Error("name the new repository: --repository <owner>/<name>");
const apply = flags.has("apply");
const { files, commit } = startProduct({
  root: fileURLToPath(new URL("../../", import.meta.url)), url: `https://github.com/${repository}.git`, owner: repository.split("/")[0]!, apply,
  git: ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"],
});
console.log(files.map((f) => `  ${f}`).join("\n"));
console.log(commit
  ? `Pushed ${files.length} files to ${repository}'s main as ${commit}. Now protect main (SETUP.md 5.3).`
  : `Dry run: ${repository} is empty and would get these ${files.length} files. Re-run with --apply to push them.`);
