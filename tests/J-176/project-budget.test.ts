// J-176 (ADR-0048, ADR-0012): a project's paid run starts only within the budget the owner approved for it.
//   enterprise/budgets.json: a list of { product, usd, approvedBy, reason, on }, one per approval; a project's budget is
//     their sum. Only a person may change it (enterprise/). A project named in none has no budget.
//   src/run/budget.ts
//     readBudgets(file) -> the approvals; none when there is no file. One that is not whole throws, naming its product.
//     startWithinBudget({ product, budgets, runs, earlier?, capUsd }) -> { budget, spent, left }, or throws BudgetReached.
//       runs: the project's recorded runs. earlier: records this workflow run has made and not yet stored; a run in both
//       counts once. A run with a call of unknown cost counts as its whole cost cap, or its known cost if that is more.
//   Every agent CLI that calls a model for a project checks before it makes the model, and the workflows that start them
//     share one concurrency group, so no two paid runs are checked against the same money.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BudgetReached, readBudgets, startWithinBudget } from "../../src/run/budget.ts";
import type { RunRecord } from "../../src/store/graph-store.ts";

const ROOT = new URL("../../", import.meta.url);
const text = (p: string) => readFileSync(new URL(p, ROOT), "utf8");
const P = "octocat/game";
const approval = (usd: unknown, over: Record<string, unknown> = {}) => ({ product: P, usd, approvedBy: "owner", reason: "first version", on: "2026-12-26", ...over });
const run = (runId: string, costUsd: number, unpricedCalls?: number): RunRecord => ({
  runId, startedAt: new Date("2026-12-26T10:00:00Z"), endedAt: new Date("2026-12-26T10:05:00Z"), endedBy: "frontier-empty",
  usage: { calls: 2, tokens: 1000, costUsd, ...(unpricedCalls === undefined ? {} : { unpricedCalls }) },
  caps: { calls: 50, tokens: 2_000_000, costUsd: 3, deadline: new Date("2026-12-26T11:00:00Z") },
});
const file = (value: unknown) => { const f = join(mkdtempSync(join(tmpdir(), "j176-")), "budgets.json"); writeFileSync(f, JSON.stringify(value)); return f; };
const budgets = (...usd: number[]) => readBudgets(file(usd.map((u) => approval(u))));

test("approvals are read whole or not at all", () => {
  assert.deepEqual(readBudgets(join(tmpdir(), "j176-no-such-file.json")), []);
  assert.deepEqual(readBudgets(file([approval(10)])), [approval(10)]);
  for (const bad of [approval(0), approval(-5), approval("10"), approval(null), approval(10, { approvedBy: "" }), approval(10, { reason: " " }), approval(10, { on: "2026-13-40" })]) {
    assert.throws(() => readBudgets(file([bad])), /octocat\/game/);
  }
  assert.throws(() => readBudgets(file([approval(10, { product: "not a repository" })])), /not a repository/);
  assert.throws(() => readBudgets(file({ product: P })), /list/);
});

test("a project with no approved amount starts no run, and is told so", () => {
  for (const b of [[], readBudgets(file([approval(50, { product: "octocat/other" })]))]) {
    assert.throws(() => startWithinBudget({ product: P, budgets: b, runs: [], capUsd: 3 }),
      (e: unknown) => e instanceof BudgetReached && e.message.includes(P) && /no approved budget/.test(e.message));
  }
});

test("a run starts when its whole cap fits what is left, and not when it does not", () => {
  const spent = [run("1#tests", 3), run("2#implementation", 4)];
  assert.deepEqual(startWithinBudget({ product: P, budgets: budgets(6, 4), runs: spent, capUsd: 3 }), { budget: 10, spent: 7, left: 3 });
  assert.deepEqual(startWithinBudget({ product: "Octocat/Game", budgets: budgets(10), runs: [], capUsd: 3 }), { budget: 10, spent: 0, left: 10 });
  assert.throws(() => startWithinBudget({ product: P, budgets: budgets(10), runs: [...spent, run("3#tests", 0.01)], capUsd: 3 }),
    (e: unknown) => e instanceof BudgetReached && ["$10.00", "$7.01", "$3.00"].every((x) => e.message.includes(x)));
  // Cents that a computer cannot hold exactly do not refuse a run that fits.
  assert.equal(startWithinBudget({ product: P, budgets: budgets(3.3), runs: [run("1#a", 0.1), run("2#a", 0.2)], capUsd: 3 }).left, 3);
});

test("a call of unknown cost counts as its run's cap, and this workflow's earlier runs count once", () => {
  const left = (runs: RunRecord[], earlier: RunRecord[] = []) => startWithinBudget({ product: P, budgets: budgets(10), runs, earlier, capUsd: 3 }).left;
  assert.equal(left([run("1#tests", 0.5, 1)]), 7);
  assert.equal(left([run("1#tests", 3.4, 1)]), 6.6);
  assert.equal(left([run("1#tests", 1)], [run("2#tests", 2)]), 7);
  assert.equal(left([run("1#tests", 1)], [run("1#tests", 1)]), 9);
});

test("every agent that calls a model for a project is checked first, one paid run at a time", () => {
  const clis = readdirSync(new URL("src/", ROOT), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("-cli.ts"))
    .map((f) => ({ f, t: text(`src/${f}`) })).filter((x) => x.t.includes("githubLedger("));
  assert.ok(clis.length >= 6);
  for (const { f, t } of clis) {
    const check = t.search(/startWithinBudget\(|await requireBudget\(/);
    assert.ok(check > 0 && check < t.search(/= githubLedger\(/), `${f} checks the budget before it makes the model`);
  }
  for (const w of ["build-job", "product-owner", "product-owner-revise", "reviewer", "design-review"]) {
    assert.match(text(`.github/workflows/${w}.yml`), /^concurrency:\n  group: paid-run\n  cancel-in-progress: false$/m, w);
  }
  // The build's second stage counts what its first stage has just spent, which is not in the records yet.
  assert.match(text(".github/workflows/build-job.yml"), /EARLIER_RUNS: \$\{\{ needs\.tests\.outputs\.run \}\}/);
});
