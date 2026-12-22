// J-119 (PRD-001): the gate closes the pull request of an implementation it refused, once the refusal is recorded.
// Contract: src/gate/attempt-records.ts closeRefusedPull(gateAppOptions, { repository, pr, reason, detail })
//   -> { ok: true } | { ok: false, reason, detail }
//   It reads the pull request, and only when it is open, unmerged, opened by the gate's own app and on a factory/
//   branch, comments once ("Refused (<reason>): <detail>. ...records...") and then closes it (PATCH state "closed").
//   Anything else is refused with "not_closed" and nothing is written. The branch is kept.
//   src/gate/job-apply-cli.ts calls it after recording a refused attempt, and a failure to close is only logged.
// No network calls: GitHub is faked (tests/J-106/records-fake.ts), with its pull request writes recorded here.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { closeRefusedPull } from "../../src/gate/attempt-records.ts";
import { appOptions, BOT, github, J1_PULL, PRODUCT } from "../J-106/records-fake.ts";

const PR = `https://github.com/${PRODUCT}/pull/6`;
const OPEN = () => ({ ...J1_PULL(), state: "open", merged: false, merge_commit_sha: null, merged_by: null } as any);

/** The fake, with the pull request writes this job adds (a comment, a close) answered and recorded. */
function world(pull: any) {
  const g = github({ pulls: { "6": pull } });
  const writes: { method: string; path: string; body: any }[] = [];
  const fetch = async (url: string, init: any = {}) => {
    const u = new URL(url);
    const method = (init.method ?? "GET").toUpperCase();
    if (method === "POST" && /\/issues\/6\/comments$/.test(u.pathname)) {
      writes.push({ method, path: u.pathname, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ id: 1 }), { status: 201, headers: { "content-type": "application/json" } });
    }
    if (method === "PATCH" && /\/pulls\/6$/.test(u.pathname)) {
      writes.push({ method, path: u.pathname, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ number: 6, state: "closed" }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return g.fetch(url, init);
  };
  return { g, writes, options: { ...appOptions(g), fetch: fetch as any } };
}

test("an open pull request the gate opened is commented on, then closed", async () => {
  const w = world(OPEN());
  const r = await closeRefusedPull(w.options, { repository: PRODUCT, pr: PR, reason: "check_failed", detail: "check test ended failure" });
  assert.deepEqual(r, { ok: true });
  assert.equal(w.writes.length, 2);
  assert.equal(w.writes[0]!.method, "POST");
  assert.match(w.writes[0]!.body.body, /^Refused \(check_failed\): check test ended failure\./);
  assert.match(w.writes[0]!.body.body, /records/);
  assert.deepEqual([w.writes[1]!.method, w.writes[1]!.body], ["PATCH", { state: "closed" }]);
});

test("a pull request that is merged, closed, not the gate's, or not on a factory branch is left alone", async () => {
  for (const pull of [
    { ...J1_PULL() },
    { ...OPEN(), state: "closed" },
    { ...OPEN(), user: { login: "someone-else" } },
    { ...OPEN(), head: { ...OPEN().head, ref: "owner/fix-tests" } },
  ]) {
    const w = world(pull);
    const r = await closeRefusedPull(w.options, { repository: PRODUCT, pr: PR, reason: "check_failed", detail: "x" });
    assert.equal(!r.ok && r.reason, "not_closed", JSON.stringify(pull).slice(0, 120));
    assert.deepEqual(w.writes, []);
  }
  assert.equal(OPEN().user.login, BOT, "the fixture's pull request is the gate's own");
});

test("a link that is not this product's pull request is refused, writing nothing", async () => {
  for (const pr of ["https://github.com/someone/else/pull/6", `${PR}/files`, "not a link"]) {
    const w = world(OPEN());
    const r = await closeRefusedPull(w.options, { repository: PRODUCT, pr, reason: "check_failed", detail: "x" });
    assert.equal(!r.ok && r.reason, "not_closed", pr);
    assert.deepEqual(w.writes, []);
  }
});

test("job-apply-cli closes the refused pull request after recording the refusal, and only logs a failure", () => {
  const cli = readFileSync(new URL("../../src/gate/job-apply-cli.ts", import.meta.url), "utf8");
  const recorded = cli.indexOf("attemptRecords(app).refused(");
  const closed = cli.indexOf("closeRefusedPull(");
  assert.ok(recorded !== -1 && closed > recorded, "closed after the refusal is recorded");
  assert.match(cli.slice(closed - 300, closed + 600), /catch|\.ok \?/, "a failure to close does not stop the gate");
});
