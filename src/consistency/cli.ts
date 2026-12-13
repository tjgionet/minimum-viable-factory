// `npm run check:workflows`: exits 1 if any workflow breaks ADR-0002's rules.
import { workflowProblems } from "./workflows.ts";

const folder = process.argv[2] ?? ".github/workflows";
const problems = workflowProblems(folder);
for (const p of problems) console.log(`${p.file}: ${p.rule}: ${p.message}`);
console.log(problems.length === 0 ? "Every workflow follows ADR-0002." : `${problems.length} problem(s).`);
process.exit(problems.length === 0 ? 0 : 1);
