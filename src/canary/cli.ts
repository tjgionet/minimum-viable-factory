// npm run canary (PRD-002, J-204). Exits 1 if the gate proves or merges the hollow implementation, or cannot prove
// the real one. In CI a failed run is reported to the owner by GitHub.
import { canaryVerdict, runCanary } from "./canary.ts";

const result = await runCanary();
const verdict = canaryVerdict(result);
console.log(verdict.message);
for (const [name, d] of [["hollow", result.hollow], ["control", result.control]] as const) {
  console.log(`  ${name}: applied=${d.applied} proven=${d.proven} merge=${d.merge} evidence=${d.evidence.map((e) => `${e.checkType}:${e.passed ? "pass" : "fail"}`).join(",") || "none"}`);
}
if (!verdict.ok) process.exit(1);
