// J-113 (ADR-0031): a product snapshot and a scripted model for the builder's brief, index and scoped retrieval.
// The product is J-106's (tests/J-106/fixture.ts): J-1 is the top of its frontier, anchored at `index.html` and `src/`.
// Locked once merged (ADR-0005).
import type { ProductSnapshot } from "../../src/build-job/build-job.ts";
import type { ModelRequest, ModelResponse, RunCaps } from "../../src/run/run.ts";
import { BASE, FACTORY, GRAPH, PRD, PRD_PATH, PRODUCT } from "../J-106/fixture.ts";

export { BASE, FACTORY, PRODUCT };
export const T0 = new Date("2026-12-21T12:00:00Z");
export const MARKER = "e".repeat(32);
export const caps = (o: Partial<RunCaps> = {}): RunCaps => ({ calls: 20, tokens: 1e7, costUsd: 100, deadline: new Date(T0.getTime() + 3600_000), ...o });

export const OWN_TEST = "tests/J-1/scaffold.test.ts";
export const OWN_TEST_TEXT = "// OWN-TEST: expects src/main.ts to export ready\n";
export const MAIN_TEXT = "// MAIN-SOURCE\nexport const ready = true;\n";
export const CI_TEXT = "# CI-WORKFLOW-SECRET-STEPS\n";
export const README_TEXT = "# README-OUTSIDE-SCOPE\n";

/** Earlier jobs' tests: `count` files of `size` characters each, each with its own token "EARLIER-<n>-". */
export function earlierTests(count: number, size: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (let n = 0; n < count; n++) {
    const job = `J-${2 + (n % 5)}`;
    const head = `// EARLIER-${n}-\n`;
    out[`tests/${job}/t${n}.spec.ts`] = head + "x".repeat(size - head.length);
  }
  return out;
}

export function snapshot(extra: Record<string, string> = {}, o: { ownTests?: boolean } = {}): ProductSnapshot & { files: Record<string, string> } {
  const files: Record<string, string> = {
    "graph.md": GRAPH, [PRD_PATH]: PRD,
    "README.md": README_TEXT,
    ".github/workflows/ci.yml": CI_TEXT,
    "docs/notes.md": "# DOCS-OUTSIDE-SCOPE\n",
    "package.json": '{ "name": "tictactoe", "scripts": { "test": "node --test" } }\n',
    "tsconfig.json": '{ "compilerOptions": { "strict": true } }\n',
    "index.html": "<!doctype html>\n<!-- INDEX-HTML -->\n",
    "src/main.ts": MAIN_TEXT,
    ...(o.ownTests === false ? {} : { [OWN_TEST]: OWN_TEST_TEXT }),
    ...extra,
  };
  return { sha: BASE, paths: Object.keys(files).sort(), read: (p) => (Object.hasOwn(files, p) ? files[p] : undefined), files };
}

export const CODE_FILES = { files: [{ path: "src/main.ts", content: "export const ready = true;\n" }] };
export const TEST_FILES = { files: [{ path: "tests/J-1/scaffold.test.ts", content: "import { test } from 'node:test';\n" }] };

let n = 0;
export const call = (name: string, input: Record<string, unknown>) => ({ id: `tooluse-${++n}`, name, input });
export const read = (...paths: string[]) => call("read_files", { paths });
export const write = (files: { files: unknown[] }) => call("write_files", files);

/** A model that answers each turn from a script of tool calls; the last answer repeats once the script runs out. */
export function scripted(...replies: ReturnType<typeof call>[][]) {
  const requests: ModelRequest[] = [];
  const fn = async (r: ModelRequest): Promise<ModelResponse> => {
    // A copy, so later turns added to the same list do not change what an earlier request carried.
    requests.push({ ...r, ...(r.turns ? { turns: r.turns.map((t) => ({ calls: [...t.calls], results: [...t.results] })) } : {}) });
    const calls = replies[Math.min(requests.length - 1, replies.length - 1)]!;
    return { output: "", calls, tokens: 1000, costUsd: 0.01 };
  };
  return { requests, fn };
}

export const stage = (o: { stage: "tests" | "implementation"; snap: ProductSnapshot; model: (r: ModelRequest) => Promise<ModelResponse>; caps?: RunCaps }) => ({
  stage: o.stage, repository: PRODUCT, factoryRepository: FACTORY, snapshot: o.snap, model: o.model,
  caps: o.caps ?? caps(), now: () => T0, marker: MARKER,
});
