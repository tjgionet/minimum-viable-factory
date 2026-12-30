// J-261 (ADR-0046): a module under src/ that nothing the factory runs loads is a finding. The failure that led to it: five controls
// were built, tested and counted as working, and no run used them (J-255 to J-259). Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { connectedFindings, KEPT, loads } from "../../src/consistency/connected.ts";

const run = (path: string) => `jobs:\n  a:\n    steps:\n      - run: node ${path} x\n`;
/** A small factory: one workflow command that loads a.ts, a canary that loads b.ts, a function infra bundles, and types. */
function factory(more: Record<string, string> = {}, kept: Record<string, string> = {}) {
  return connectedFindings({
    files: new Map(Object.entries({
      "src/run-cli.ts": 'import { a } from "./gate/a.ts";\nimport type { T } from "./store/types.ts";\nconst x = await import("./late.ts");\n',
      "src/gate/a.ts": 'import {\n  c,\n  type D,\n} from "../store/c.ts";\nexport { e } from "../store/e.ts";\nexport const a = 1;\n',
      "src/store/c.ts": "export const c = 1;\nexport type D = 1;\n", "src/store/e.ts": "export const e = 1;\n", "src/late.ts": "export const l = 1;\n",
      "src/store/types.ts": "export interface T { x: 1 }\n", "src/canary/canary.ts": 'import { a } from "../gate/a.ts";\n',
      "infra/deploy-cli.ts": 'const entry = new URL("../src/console/lambda.ts", import.meta.url);\n', "src/console/lambda.ts": "export const h = 1;\n",
      ...more,
    })),
    workflows: [{ file: ".github/workflows/run.yml", text: run("src/run-cli.ts") }, { file: ".github/workflows/canary.yml", text: run("src/canary/canary.ts") }],
    scripts: { deploy: "node infra/deploy-cli.ts", "check:x": "node src/checked.ts" }, kept,
  });
}

test("[J-261#1] what a command, a bundled function or a late import loads is used; a module nothing loads is named", () => {
  assert.deepEqual(factory(), []);
  const f = factory({ "src/gate/alone.ts": "export const y = 1;\n", "src/gate/pair.ts": 'import { y } from "./alone.ts";\n' });
  assert.deepEqual(f.map((x) => x.split(" ")[0]), ["src/gate/alone.ts", "src/gate/pair.ts"], "loading each other is not use");
});

test("[J-261#2] one that only the canary or the factory's own checks load is named", () => {
  const f = factory({ "src/canary/canary.ts": 'import { o } from "../gate/old.ts";\n', "src/gate/old.ts": "export const o = 1;\n", "src/checked.ts": "export const k = 1;\n" });
  assert.deepEqual(f.map((x) => x.split(" ")[0]), ["src/checked.ts", "src/gate/old.ts"]);
  assert.match(f[1]!, /checks only/);
});

test("[J-261#3] a comment, or taking only a type from it, does not use a module that has code", () => {
  const f = factory({ "src/gate/x.ts": "export const x = 1;\nexport type X = 1;\n", "src/late.ts": '// const { x } = await import("./gate/x.ts");\nimport type { X } from "./gate/x.ts";\nimport { type X as Y } from "./gate/x.ts";\n' });
  assert.deepEqual(f.map((x) => x.split(" ")[0]), ["src/gate/x.ts"]);
  assert.deepEqual(loads("src/a/b.ts", 'import "../c.ts";\nimport fs from "node:fs";\nimport * as d from "./d.ts";\n').runs.sort(), ["src/a/d.ts", "src/c.ts"]);
});

test("[J-261#4] one on the list passes with its reason, and the entry fails once a run uses it, it is gone, or it says no reason", () => {
  const alone = { "src/gate/alone.ts": "export const y = 1;\n" };
  assert.deepEqual(factory(alone, { "src/gate/alone.ts": "its tests are locked" }), []);
  assert.match(factory(alone, { "src/gate/alone.ts": " " }).join(), /no reason/);
  assert.match(factory({}, { "src/gate/a.ts": "why" }).join(), /src\/gate\/a\.ts .*the factory runs it/);
  assert.match(factory({}, { "src/gate/gone.ts": "why" }).join(), /src\/gate\/gone\.ts .*not there/);
});

test("[J-261#5] the factory itself passes, and its check, which every pull request runs, asks", () => {
  const root = new URL("../../", import.meta.url).pathname;
  const r = spawnSync(process.execPath, ["src/consistency/repo-cli.ts"], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout);
  assert.match(readFileSync(`${root}src/consistency/repo-cli.ts`, "utf8"), /\.\.\.connected,/);
  assert.ok(Object.values(KEPT).every((why) => why.length > 20));
});
