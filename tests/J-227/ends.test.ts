// J-227 (ADR-0053 point 3): a run of the factory ends once a step finds nothing more to do.
//   src/coordinator/next-step-cli.ts  writes the output done=yes when a project's step has nothing to do
//   factory-next.yml, factory-step.yml  hand it on; factory-project.yml  runs its 20 steps in groups, each held back once an
//     earlier group said so. GitHub keeps the last value that is set of a matrix's output, so an empty one hides none.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const wf = (f: string) => read(`.github/workflows/${f}.yml`);
const groups = () => {
  const text = wf("factory-project");
  return text.slice(text.indexOf("\njobs:\n") + 6).split(/\n(?= {2}[a-z-]+:\n)/).filter((j) => /^ {2}[a-z-]+:\n/.test(j)).map((j) => ({
    name: /^ {2}([a-z-]+):/.exec(j)![1]!, text: j,
    needs: [...(/\n    needs: \[?([a-z, -]+)\]?\n/.exec(j)?.[1] ?? "").matchAll(/[a-z-]+/g)].map((m) => m[0]),
    rounds: /round: \[([0-9, ]+)\]/.exec(j)![1]!.split(",").map(Number),
  }));
};

test("a run has its 20 steps, in order, in groups that follow one another", () => {
  const g = groups();
  assert.ok(g.length > 1);
  assert.deepEqual(g.flatMap((x) => x.rounds), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.ok(g[0]!.rounds.length <= 3, "a run that finds nothing to do soon ends soon");
  for (const x of g) {
    assert.match(x.text, /max-parallel: 1\n/, x.name);
    assert.match(x.text, /fail-fast: false\n/, x.name);
    assert.match(x.text, /round: "\$\{\{ inputs\.round \}\}\.\$\{\{ matrix\.round \}\}"/, x.name);
  }
});

test("once a step has said there is nothing more to do, no later group starts; a failure or silence stops none", () => {
  const g = groups();
  g.forEach((x, i) => {
    const before = g.slice(0, i).map((b) => b.name);
    assert.deepEqual(x.needs, before, x.name);
    if (i === 0) return;
    // A group is skipped when the one before it is, which says nothing: so each asks all that came before.
    const when = /\n    if: (.*)\n/.exec(x.text)![1]!;
    assert.match(when, /!cancelled\(\)/, "a step that failed does not end the run");
    for (const b of before) assert.ok(when.includes(`needs.${b}.outputs.done != 'yes'`), `${x.name} asks ${b}`);
  });
});

test("only a step that has nothing to do says so, and it is handed on", () => {
  assert.match(read("src/coordinator/next-step-cli.ts"), /c\.step === "" && round !== "" \? "done=yes\\n" : ""/);
  assert.match(wf("factory-next"), /\n      done:\n        value: \$\{\{ jobs\.next\.outputs\.done \}\}/);
  assert.match(wf("factory-next"), /\n      done: \$\{\{ steps\.next\.outputs\.done \}\}/);
  assert.match(wf("factory-step"), /\n    outputs:\n(?: {6}#.*\n)*      done:\n        value: \$\{\{ jobs\.next\.outputs\.done \}\}/);
});
