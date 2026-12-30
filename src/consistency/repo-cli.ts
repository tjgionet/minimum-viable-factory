// node src/consistency/repo-cli.ts
// J-144 (ADR-0046 point 1): the repository is consistent with itself. Run from the repository root by CI on every push
// to main and every pull request (`npm run check:consistency`). Prints each finding; exits 1 if there is any.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { connectedFindings, promiseFindings } from "./connected.ts";
import { repoFindings } from "./repo.ts";
import { parsePatterns, patternFindings, PATTERNS_PATH } from "./patterns.ts";
import { searchPlaces } from "../search/places.ts";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
const list = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((f) => {
  const p = `${dir}${f}`;
  return statSync(join(root, p)).isDirectory() ? list(`${p}/`) : [p];
});
const known = existsSync(join(root, PATTERNS_PATH)) ? parsePatterns(read(PATTERNS_PATH)) : [];
// J-261: every module under src/ is loaded by something the factory runs, or listed with why it is kept.
const connected = connectedFindings({
  files: new Map([...list("src/"), ...list("infra/")].filter((p) => p.endsWith(".ts")).map((p) => [p, read(p)])),
  workflows: list(".github/workflows/").map((p) => ({ file: p, text: read(p) })), scripts: (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts,
});
// J-262: what the factory promises is proven by tests of what it runs.
const PROMISES = "prd/PRD-008-what-the-factory-promises.md";
const promises = promiseFindings({ file: PROMISES, text: read(PROMISES) }, (p) => (existsSync(join(root, p)) ? read(p) : undefined));
const findings = [...repoFindings(read, list), ...connected, ...promises, ...await patternFindings(known, searchPlaces([{ repository: "this repository", dir: root }]).grep)];
for (const f of findings) console.log(`- ${f}`);
console.log(findings.length === 0 ? "The repository is consistent (ADR-0046)." : `${findings.length} inconsistenc${findings.length === 1 ? "y" : "ies"} (ADR-0046).`);
process.exit(findings.length === 0 ? 0 : 1);
