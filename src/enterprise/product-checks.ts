// J-165: what the architecture decisions that bind products ask of a product's files (ADR-0009, ADR-0022, ADR-0024,
// ADR-0027). Pure, over the files of its main; no check runs the product's code. Tests: tests/J-165.
import { childrenOf, directKeys, readLines, unquote } from "../consistency/workflow-yaml.ts";
import type { CheckResult, ProductFile } from "./mandates.ts";

type Check = (files: readonly ProductFile[]) => CheckResult;
const EXACT = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/;
const MODEL = /anthropic|claude|bedrock|openai|gemini|mistral|cohere|ollama|copilot/i;

const result = (problems: readonly string[], ok: string): CheckResult => (problems.length === 0 ? { passed: true, detail: ok } : { passed: false, detail: problems.slice(0, 10).join("; ") });
const textOf = (files: readonly ProductFile[], path: string) => files.find((f) => f.path === path)?.text;
const workflows = (files: readonly ProductFile[]) => files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f.path));

/** A JSON file's object; undefined when there is no such file. A file that is not a JSON object is a problem. */
function json(files: readonly ProductFile[], path: string, problems: string[]): Record<string, any> | undefined {
  const text = textOf(files, path);
  if (text === undefined) return undefined;
  try {
    const v = JSON.parse(text);
    if (typeof v === "object" && v !== null && !Array.isArray(v)) return v;
  } catch { /* reported below */ }
  problems.push(`${path} is not a JSON object`);
  return undefined;
}
const pinned = (pkg: Record<string, any> | undefined, name: string) => EXACT.test(String(pkg?.["devDependencies"]?.[name] ?? pkg?.["dependencies"]?.[name] ?? ""));

const dependenciesPinned: Check = (files) => {
  const problems: string[] = [];
  const pkg = json(files, "package.json", problems);
  const wanted = Object.entries({ ...pkg?.["optionalDependencies"], ...pkg?.["devDependencies"], ...pkg?.["dependencies"] });
  if (wanted.length === 0) return result(problems, "the product has no dependencies");
  const packages: Record<string, any> | undefined = json(files, "package-lock.json", problems)?.["packages"];
  if (!packages) problems.push("no package-lock.json lists the packages");
  for (const [name, version] of wanted) {
    if (!EXACT.test(String(version))) problems.push(`${name} is "${version}", not an exact version`);
    else if (packages && packages[`node_modules/${name}`]?.version !== version) problems.push(`the lockfile does not hold ${name}@${version}`);
  }
  for (const [path, p] of Object.entries(packages ?? {})) {
    if (path === "") continue;
    if (!String(p?.resolved ?? "").startsWith("https://registry.npmjs.org/")) problems.push(`${path} is not from the npm registry`);
    else if (!p.integrity) problems.push(`${path} has no integrity`);
  }
  return result(problems, `${wanted.length} dependencies pinned and locked`);
};

const productGraph: Check = (files) => result([
  ...(textOf(files, "graph.md") === undefined ? ["no graph.md"] : []),
  ...(files.some((f) => /^prd\/.+\.md$/.test(f.path)) ? [] : ["no PRD under prd/"]),
], "the product holds its graph and PRDs");

const noAgenticWorkflow: Check = (files) => result(
  workflows(files).flatMap((f) => { const l = readLines(f.text).find((x) => MODEL.test(x.text)); return l ? [`${f.path} names a model provider: ${l.text.trim().slice(0, 80)}`] : []; }),
  "no workflow names a model provider");

const browserTests: Check = (files) => {
  if (!files.some((f) => /\.html$/i.test(f.path) && !f.path.startsWith("tests/"))) return { passed: true, detail: "the product has no page" };
  const problems: string[] = [];
  const pkg = json(files, "package.json", problems);
  if (!pinned(pkg, "@playwright/test")) problems.push("@playwright/test is not a pinned dependency");
  if (!pkg?.["scripts"]?.start) problems.push("no start script");
  if (!files.some((f) => /^tests\/J-[0-9]+\/.+\.spec\.ts$/.test(f.path))) problems.push("no browser test (tests/J-n/*.spec.ts)");
  return result(problems, "the product's page has browser tests");
};

/** The names of a workflow's jobs, as its checks show them. */
function jobNames(text: string): string[] {
  const lines = readLines(text);
  const at = directKeys(lines).find((k) => k.key === "jobs");
  if (!at) return [];
  const jobs = childrenOf(lines, at.index);
  return directKeys(jobs).map((j) => {
    const name = directKeys(childrenOf(jobs, j.index)).find((k) => k.key === "name")?.value;
    return name ? unquote(name) : j.key;
  });
}

const typeCheck: Check = (files) => {
  if (!files.some((f) => /\.tsx?$/.test(f.path))) return { passed: true, detail: "the product has no TypeScript" };
  const problems: string[] = [];
  const pkg = json(files, "package.json", problems);
  if (!pkg?.["scripts"]?.typecheck) problems.push("no typecheck script");
  if (json(files, "tsconfig.json", problems)?.["compilerOptions"]?.strict !== true) problems.push("tsconfig.json is not strict");
  if (!workflows(files).some((f) => jobNames(f.text).includes("typecheck"))) problems.push("no CI job is named typecheck");
  return result(problems, "TypeScript is checked in CI");
};

export const PRODUCT_FILE_CHECKS: Readonly<Record<string, Check>> = {
  "dependencies-pinned": dependenciesPinned, "product-graph": productGraph, "no-agentic-workflow": noAgenticWorkflow,
  "browser-tests": browserTests, "type-check": typeCheck,
};
