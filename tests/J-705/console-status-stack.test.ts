// J-705: the deployed console shows a product's status (PRD-007; ADR-0021, ADR-0022). src/console/lambda-front.ts
// sets the status up only from STATUS_REPOSITORY, REQUIRED_CHECKS and, optionally, STATUS_REF in front's environment
// (tests/J-705/github-source.test.ts). This is how the stack puts them there:
//   - ConsoleConfig.front.status?: { repository: "owner/name", requiredChecks: CheckType[], ref?: string };
//   - with it, front's environment has STATUS_REPOSITORY, REQUIRED_CHECKS (the check types joined by commas) and,
//     when a ref is given, STATUS_REF; without it, none of the three;
//   - the stack refuses a repository that is not owner/name, no required checks, an unknown check type, a check
//     type twice, and a ref that is not a plain branch name. The status reads a public repository with no credential,
//     so nothing is added to front's role, and pusher's environment is unchanged.
// No AWS calls. Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { factoryConsole, type ConsoleConfig } from "../../infra/stacks/factory-console.ts";

const MODEL = "arn:aws:bedrock:us-east-1:111122223333:inference-profile/us.anthropic.claude-sonnet-4-6";
const FRONT = { ownerId: 4242, clientId: "Iv23liABCDEF", repository: "tjgionet/minimum-viable-factory", chatModelId: MODEL };
const BASE: ConsoleConfig = {
  region: "us-east-1", accountId: "111122223333", modelIds: [MODEL], frontReservedConcurrency: 2,
  front: FRONT, pusher: { appId: 12345 },
};
const STATUS = { repository: "tjgionet/tictactoe", requiredChecks: ["integration" as const], ref: "factory-state" };
const KEYS = ["STATUS_REPOSITORY", "REQUIRED_CHECKS", "STATUS_REF"];

const env = (c: ConsoleConfig, fn = "FrontFunction") => factoryConsole(c).Resources[fn]!.Properties["Environment"]?.["Variables"] ?? {};
const withStatus = (status: unknown): ConsoleConfig => ({ ...BASE, front: { ...FRONT, status } as NonNullable<ConsoleConfig["front"]> });

test("with a status, front's environment names the product repository, its required checks and its records' branch", () => {
  const e = env(withStatus(STATUS));
  assert.equal(e.STATUS_REPOSITORY, "tjgionet/tictactoe");
  assert.equal(e.REQUIRED_CHECKS, "integration");
  assert.equal(e.STATUS_REF, "factory-state");
  assert.equal(env(withStatus({ ...STATUS, requiredChecks: ["unit", "integration"] })).REQUIRED_CHECKS, "unit,integration");
  const noRef = env(withStatus({ repository: STATUS.repository, requiredChecks: STATUS.requiredChecks }));
  assert.equal(noRef.STATUS_REPOSITORY, "tjgionet/tictactoe");
  assert.ok(!("STATUS_REF" in noRef), "no ref, no STATUS_REF: the source reads its default branch");
});

test("without a status, front's environment has none of the status settings, and nothing else changes", () => {
  const plain = env(BASE);
  for (const k of KEYS) assert.ok(!(k in plain), k);
  const t0 = factoryConsole(BASE);
  const t1 = factoryConsole(withStatus(STATUS));
  assert.deepEqual(t1.Resources["FrontRole"], t0.Resources["FrontRole"], "front's role is unchanged");
  assert.deepEqual(env(withStatus(STATUS), "PusherFunction"), env(BASE, "PusherFunction"), "pusher's environment is unchanged");
  const { STATUS_REPOSITORY: _a, REQUIRED_CHECKS: _b, STATUS_REF: _c, ...rest } = env(withStatus(STATUS));
  assert.deepEqual(rest, plain);
});

test("the stack refuses a status it could not use", () => {
  const bad = (status: unknown) => () => factoryConsole(withStatus(status));
  assert.throws(bad({ ...STATUS, repository: "tictactoe" }));
  assert.throws(bad({ ...STATUS, repository: "tjgionet/tictactoe/extra" }));
  assert.throws(bad({ ...STATUS, requiredChecks: [] }), /requiredChecks/);
  assert.throws(bad({ ...STATUS, requiredChecks: ["integration", "vibes"] }), /requiredChecks/);
  assert.throws(bad({ ...STATUS, requiredChecks: ["integration", "integration"] }), /requiredChecks/);
  assert.throws(bad({ ...STATUS, ref: "" }), /ref/);
  assert.throws(bad({ ...STATUS, ref: "a b" }), /ref/);
  assert.throws(bad({ ...STATUS, ref: "x/../main" }), /ref/);
  assert.doesNotThrow(bad(STATUS));
});
