// J-503: Escalations reach the owner (PRD-005; kit SPEC section 8, E13; PRD-001's deferral: one issue, newest first).
// An escalation trigger from the kit's list records an escalation with a summary, the evidence, and the decision
// asked for, and opens or updates one issue labeled factory-escalation. Issues are output only (J-101): the factory
// never reads one. It keeps the issue's number in its own records and rewrites the issue from them.
// The issue client here is a fixture: no test creates a real issue.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { FileGraphStore } from "../../src/store/file.ts";
import type { GraphStore } from "../../src/store/graph-store.ts";
import { ESCALATION_LABEL, escalate, githubIssues, resolveEscalation, type IssueClient } from "../../src/escalation/escalation.ts";

const T0 = new Date("2026-06-01T12:00:00Z");
const later = (min: number) => new Date(T0.getTime() + min * 60_000);

function fakeIssues() {
  const issues = new Map<number, { title: string; body: string; labels: string[]; state: "open" | "closed" }>();
  const log: string[] = [];
  const client: IssueClient = {
    async create(issue) {
      const n = issues.size + 1;
      issues.set(n, { ...issue, state: "open" });
      log.push(`create ${n}`);
      return n;
    },
    async update(number, issue) {
      const it = issues.get(number);
      if (!it) throw new Error(`no issue ${number}`);
      Object.assign(it, issue, { state: "open" });
      log.push(`update ${number}`);
    },
  };
  return { client, issues, log };
}

const CONFLICT = {
  trigger: "constraint-conflict" as const,
  jobId: "J-7",
  summary: "J-7's criteria require writing to infra/, which ADR-0013 reserves for a person.",
  evidence: ["prd/PRD-007-owner-console.md: J-7 criterion 2", "adr/ADR-0013-owner-console-on-aws.md: Decision 4"],
  decision: "Change J-7's criteria, or revise ADR-0013 to allow it.",
};

async function store(): Promise<GraphStore> {
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-7", graph: "prd", kind: "job", title: "Console sign-in" });
  return s;
}

// The PRD-005 test for J-503.
test("a fixture constraint conflict produces one escalation, with a summary, the evidence, and the decision asked for", async () => {
  const s = await store();
  const { client, issues } = fakeIssues();
  await escalate(s, client, CONFLICT, { now: T0 });

  const [e, ...rest] = await s.listEscalations();
  assert.equal(rest.length, 0);
  assert.equal(e?.trigger, "constraint-conflict");
  assert.equal(e?.jobId, "J-7");
  assert.equal(e?.summary, CONFLICT.summary);
  assert.deepEqual(e?.evidence, CONFLICT.evidence);
  assert.equal(e?.decision, CONFLICT.decision);
  assert.deepEqual(e?.openedAt, T0);

  assert.equal(issues.size, 1);
  const issue = issues.get(1)!;
  assert.deepEqual(issue.labels, [ESCALATION_LABEL]);
  assert.equal(ESCALATION_LABEL, "factory-escalation");
  for (const part of [CONFLICT.summary, ...CONFLICT.evidence, CONFLICT.decision]) assert.ok(issue.body.includes(part), part);
});

test("a second escalation updates the same issue, newest first, instead of opening another", async () => {
  const s = await store();
  const { client, issues, log } = fakeIssues();
  await escalate(s, client, CONFLICT, { now: T0 });
  await escalate(s, client, {
    trigger: "repeated-failure", jobId: "J-7",
    summary: "J-7 failed three attempts.", evidence: ["run-12: integration failed"], decision: "Split J-7, or give a hint.",
  }, { now: later(5) });
  assert.equal(issues.size, 1);
  assert.deepEqual(log, ["create 1", "update 1"]);
  const body = issues.get(1)!.body;
  assert.ok(body.indexOf("J-7 failed three attempts.") < body.indexOf(CONFLICT.summary), "newest first");
});

test("the issue number is kept in the factory's own records, so a reopened store updates the same issue", async () => {
  const dir = mkdtempSync(join(tmpdir(), "j503-"));
  const a = await FileGraphStore.open(dir);
  await a.addNode({ id: "J-7", graph: "prd", kind: "job", title: "Console sign-in" });
  const { client, issues, log } = fakeIssues();
  await escalate(a, client, CONFLICT, { now: T0 });
  const b = await FileGraphStore.open(dir);
  await escalate(b, client, { ...CONFLICT, trigger: "open-challenge", summary: "J-7 has an open challenge." }, { now: later(1) });
  assert.equal(issues.size, 1);
  assert.deepEqual(log, ["create 1", "update 1"]);
});

test("a resolved escalation leaves the issue, with whether the person changed the outcome recorded", async () => {
  const s = await store();
  const { client, issues } = fakeIssues();
  const id = await escalate(s, client, CONFLICT, { now: T0 });
  await resolveEscalation(s, client, id, { changedOutcome: true }, { now: later(30) });
  const [e] = await s.listEscalations();
  assert.deepEqual(e?.resolvedAt, later(30));
  assert.equal(e?.changedOutcome, true);
  assert.ok(!issues.get(1)!.body.includes(CONFLICT.summary), "only open escalations are listed");
});

test("an issue the owner closed is reopened by the next escalation", async () => {
  const s = await store();
  const { client, issues } = fakeIssues();
  await escalate(s, client, CONFLICT, { now: T0 });
  issues.get(1)!.state = "closed";
  await escalate(s, client, { ...CONFLICT, summary: "Again." }, { now: later(1) });
  assert.equal(issues.size, 1);
  assert.equal(issues.get(1)!.state, "open");
});

test("only the kit's version 1 triggers escalate, and every escalation has all three parts", async () => {
  for (const trigger of ["constraint-conflict", "adr-revision", "test-looks-wrong", "open-challenge", "repeated-failure", "untrusted-request"] as const) {
    const s = await store();
    await escalate(s, fakeIssues().client, { ...CONFLICT, trigger }, { now: T0 });
    assert.equal((await s.listEscalations()).length, 1, trigger);
  }
  const bad = [
    { ...CONFLICT, trigger: "felt-like-it" },
    { ...CONFLICT, summary: " " },
    { ...CONFLICT, evidence: [] },
    { ...CONFLICT, decision: "" },
  ];
  for (const input of bad) {
    const s = await store();
    const { client, issues } = fakeIssues();
    await assert.rejects(escalate(s, client, input as typeof CONFLICT, { now: T0 }), JSON.stringify(input).slice(0, 60));
    assert.deepEqual(await s.listEscalations(), []);
    assert.equal(issues.size, 0);
  }
});

test("the GitHub issue client only creates and updates issues: it has no way to read one", async () => {
  const sent: { method: string; url: string; body: Record<string, unknown> }[] = [];
  const fetchFake = (async (url: string | URL, init?: RequestInit) => {
    sent.push({ method: init?.method ?? "GET", url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify({ number: 7 }), { status: 201 });
  }) as typeof fetch;
  const client = githubIssues("tjgionet/minimum-viable-factory", "token-from-the-workflow", fetchFake);
  assert.deepEqual(Object.keys(client).sort(), ["create", "update"]);
  assert.equal(await client.create({ title: "t", body: "b", labels: [ESCALATION_LABEL] }), 7);
  await client.update(7, { title: "t", body: "b2", labels: [ESCALATION_LABEL] });
  assert.deepEqual(sent.map((r) => `${r.method} ${r.url}`), [
    "POST https://api.github.com/repos/tjgionet/minimum-viable-factory/issues",
    "PATCH https://api.github.com/repos/tjgionet/minimum-viable-factory/issues/7",
  ]);
  assert.equal(sent[1]?.body["state"], "open", "an update reopens the issue");
});
