// node src/measure/broken-copies-cli.ts <product folder> <job> <report.json>
// J-249: tries the broken copies the product names for a job, on its own tests. Holds no credential; it runs the product's code.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { copiesPath } from "../store/first-versions.ts";
import { readCopies, runCopies } from "./broken-copies.ts";

const [dir, job, out] = process.argv.slice(2);
if (!dir || !job || !/^J-[0-9]{1,6}$/.test(job) || !out) throw new Error("give the product's folder, the job and the report's path");
const report = await runCopies({
  dir: resolve(dir), commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim(),
  copies: readCopies(readFileSync(join(dir, copiesPath(job)), "utf8")),
  ...(existsSync(join(dir, "tsconfig.json")) ? { typecheck: ["npm", "run", "typecheck", "--silent"] } : {}), timeoutMs: 10 * 60_000,
});
writeFileSync(out, JSON.stringify(report));
for (const c of report.copies) console.log(`${c.result}: ${c.criterion} (${c.path})`);
