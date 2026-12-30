// node src/reviewer/exam-cli.ts <a clone of the product> [the case's name]
// Gives the reviewer its exam (J-242): reviews each case's plan as it was at its commit, with the instructions, constraints and
// model this checkout has, and prints the grades. A person starts it; nothing does so by itself (ADR-0053). It writes nothing.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { factoryConstraints } from "../planning/constraints.ts";
import { lockedTestIndex } from "../planning/locked-tests.ts";
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { capsFromEnv } from "../run/run.ts";
import { examReport, grade, readCases } from "./exam.ts";
import { reviewForOutcome } from "./review-run.ts";

const root = new URL("../../", import.meta.url), env = process.env, [clone, only] = process.argv.slice(2);
if (clone === undefined || !env["FACTORY_MODEL_ID"] || !env["AWS_REGION"]) throw new Error("give a clone of the product, and set FACTORY_MODEL_ID, AWS_REGION and the run's caps");
const cases = readCases(readFileSync(new URL("verification/review-exam.json", root), "utf8")).filter((c) => only === undefined || c.name === only);
if (cases.length === 0) throw new Error(`no case is named ${only}`);
const results = await Promise.all(cases.map(async (c) => {
  const git = (...args: string[]) => execFileSync("git", ["-C", clone, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const paths = git("ls-tree", "-r", "--name-only", c.commit).split("\n");
  const show = (p: string) => (paths.includes(p) ? git("show", `${c.commit}:${p}`) : undefined);
  const tests = paths.filter((p) => /^tests\/.*\.(?:spec|test)\.ts$/.test(p)).map((path) => ({ path, content: show(path)! }));
  const r = await reviewForOutcome({
    planning: async () => ({ index: lockedTestIndex(tests), read: async (p) => show(p), reads: [], refused: [] }),
    constraints: factoryConstraints(root), outcomeFile: c.outcome, everyRule: true,
    readOutcome: (f) => readFileSync(new URL(f, root), "utf8"), factoryRepository: "the/factory", readFile: async (_, p) => show(p),
    model: bedrockCliModel({ modelId: env["FACTORY_MODEL_ID"]!, region: env["AWS_REGION"]!, maxTokens: 16000 }), caps: capsFromEnv(env, new Date()), now: () => new Date(),
  });
  if (!r.ok) throw new Error(`${c.name} was not reviewed: ${r.reason}: ${r.detail}`);
  return { ...grade(c, r.challenges), costUsd: r.usage.costUsd };
}));
for (const line of examReport(results)) console.log(line);
