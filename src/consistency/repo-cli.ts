// node src/consistency/repo-cli.ts
// J-144 (ADR-0046 point 1): the repository is consistent with itself. Run from the repository root by CI on every push
// to main and every pull request (`npm run check:consistency`). Prints each finding; exits 1 if there is any.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { repoFindings } from "./repo.ts";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
const list = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((f) => {
  const p = `${dir}${f}`;
  return statSync(join(root, p)).isDirectory() ? list(`${p}/`) : [p];
});
const findings = repoFindings(read, list);
for (const f of findings) console.log(`- ${f}`);
console.log(findings.length === 0 ? "The repository is consistent (ADR-0046)." : `${findings.length} inconsistenc${findings.length === 1 ? "y" : "ies"} (ADR-0046).`);
process.exit(findings.length === 0 ? 0 : 1);
