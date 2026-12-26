// node src/measure/mutation-cli.ts <product folder> <report.json>   (SHARD, SHARDS, LIMIT, MINUTES)
// J-172: one shard of a mutation run over a checked-out product, with its own checks: its type check, its unit tests,
// then its browser tests, stopping at the first failure. Holds no credential; it runs the product's code.
import { execFileSync } from "node:child_process";
import { existsSync, globSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runMutation } from "./mutation.ts";

const [dir, out] = process.argv.slice(2);
if (!dir || !out) throw new Error("give the product's folder and the report's path");
const number = (name: string, fallback: number) => {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} is not a whole number`);
  return n;
};
const has = (p: string) => globSync(p, { cwd: dir }).length > 0;
const report = await runMutation({
  dir: resolve(dir), commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim(),
  ...(existsSync(`${dir}/tsconfig.json`) ? { typecheck: ["npm", "run", "typecheck", "--silent"] } : {}),
  tests: [...(has("tests/**/*.test.ts") ? [["npm", "test"]] : []), ...(has("tests/**/*.spec.ts") ? [["npx", "playwright", "test", "-x", "--reporter=line"]] : [])],
  limit: number("LIMIT", 60), budgetMs: number("MINUTES", 90) * 60_000, timeoutMs: 30 * 60_000,
  shard: { index: number("SHARD", 0), of: number("SHARDS", 1) },
});
writeFileSync(out, JSON.stringify(report));
console.log(`${report.tried} of ${report.total} changes tried: ${report.noticed} noticed, ${report.invalid} refused by the type check, ${report.missed.length} missed.`);
for (const m of report.missed) console.log(`- ${m.path}:${m.line}: ${m.before}  ->  ${m.after}`);
