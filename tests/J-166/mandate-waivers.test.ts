// J-166 (ADR-0016 point 3, ADR-0045 point 7, ADR-0047 point 5; kit 0.20.0 SPEC section 6): the owner can waive one
// mandate for one product until a date. J-164 removed the job-level waiver, which nothing read, and left no recorded
// way to accept an unmet mandate for a time.
//   enterprise/waivers.json: a list of { mandate, product, approvedBy, reason, expires }, expires a day, YYYY-MM-DD.
//     No file is no waiver. It sits in enterprise/, which only a person may change (AGENTS.md; the gate refuses an
//     agent's patch there), so merging it is the owner's act and git keeps its history. No store and no record holds
//     one (J-164).
//   src/enterprise/waivers.ts:
//     mandateOwners(enterpriseDir, adrDir) -> Map<mandate ID, owner>: a requirement's owner is its requirement.json's;
//       an ADR that binds products is the owner's, "owner" (each is "Accepted by the owner").
//     readWaivers(file, owners) -> MandateWaiver[]. It throws, naming the mandate, on a waiver of an unknown mandate,
//       with no product, no reason, no real expiry day, a field it does not know, or an approver who is not the
//       mandate's owner; and on two waivers of one mandate for one product. An expired waiver is still a valid record.
//     waiversFor(waivers, product, now) -> Map<mandate ID, MandateWaiver>: those of this product (GitHub's names are
//       case-insensitive) that have not expired. A waiver ends when its expiry day starts, UTC.
//   src/proof/tree.ts mandateStatus(store, now, waived?) -> "waived" for an unmet or unserved mandate in the map; a met,
//     pending or guidance one stays as it is.
//   src/proof/check.ts proofVerdict(…, { waived }): a waived mandate is not red. The verdict's `waived` lists each, with
//     its expiry, approver and reason; it is absent when nothing is waived.
//   src/gate/proof-post.ts proofCheckRun shows them, green or red: a waiver is never silent.
//   src/proof/product-verdict.ts and src/measure/product-measures-cli.ts read the file.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readArchitectureMandates } from "../../src/enterprise/architecture.ts";
import { readEnterpriseMandates, type EnterpriseMandate } from "../../src/enterprise/mandates.ts";
import { mandateOwners, readWaivers, waiversFor } from "../../src/enterprise/waivers.ts";
import { outcomeLines, parseProductJobs, PRODUCT_CHECKS, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";
import { proofCheckRun } from "../../src/gate/proof-post.ts";
import { proofVerdict } from "../../src/proof/check.ts";
import { mandateStatus } from "../../src/proof/tree.ts";

const ROOT = new URL("../../", import.meta.url);
const ENTERPRISE = new URL("enterprise/", ROOT).pathname;
const ADR = new URL("adr/", ROOT).pathname;
const OWNERS = new Map([["ER-901", "secops"], ["ER-902", "secops"], ["ADR-9001", "owner"]]);
const GOOD = { mandate: "ER-901", product: "acme/widget", approvedBy: "secops", reason: "The vendor's fix ships in January", expires: "2027-01-31" };
const BEFORE = new Date("2027-01-30T23:59:59Z");
const EXPIRED = new Date("2027-01-31T00:00:00Z");

function file(content: unknown): string {
  const path = join(mkdtempSync(join(tmpdir(), "j166-")), "waivers.json");
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}
const without = (key: keyof typeof GOOD) => Object.fromEntries(Object.entries(GOOD).filter(([k]) => k !== key));

test("a waiver is one mandate, one product, its owner's approval, a reason and an expiry; anything less is refused", () => {
  const adr = { ...GOOD, mandate: "ADR-9001", approvedBy: "owner" };
  const other = { ...GOOD, product: "acme/other", expires: "2020-01-01" };
  assert.deepEqual(readWaivers(file([GOOD, adr, other]), OWNERS), [GOOD, adr, other], "an expired one is still a record");
  assert.deepEqual(readWaivers(join(mkdtempSync(join(tmpdir(), "j166-")), "waivers.json"), OWNERS), [], "no file, no waiver");
  const bad: [string, unknown][] = [
    ["no reason", without("reason")], ["a blank reason", { ...GOOD, reason: "  " }],
    ["no expiry", without("expires")], ["an expiry that is no date", { ...GOOD, expires: "never" }], ["a day that does not exist", { ...GOOD, expires: "2027-02-30" }],
    ["no approver", without("approvedBy")], ["an approver who is not its owner", { ...GOOD, approvedBy: "product-owner-agent" }],
    ["the owner of another mandate", { ...GOOD, approvedBy: "owner" }],
    ["no product", without("product")], ["every product", { ...GOOD, product: "*" }],
    ["a job's waiver", { ...GOOD, job: "J-1" }],
  ];
  for (const [why, w] of bad) assert.throws(() => readWaivers(file([w]), OWNERS), /ER-901/, why);
  assert.throws(() => readWaivers(file([{ ...GOOD, mandate: "ER-999" }]), OWNERS), /ER-999/, "an unknown mandate");
  assert.throws(() => readWaivers(file([GOOD, { ...GOOD, product: "Acme/Widget", expires: "2027-06-30" }]), OWNERS), /ER-901/, "the same waiver twice");
  assert.throws(() => readWaivers(file("{"), OWNERS), "not JSON");
  assert.throws(() => readWaivers(file(GOOD), OWNERS), "not a list");
});

test("a waiver holds for its own product, until its expiry day starts", () => {
  const all = [GOOD, { ...GOOD, mandate: "ER-902", product: "acme/other" }];
  assert.deepEqual([...waiversFor(all, "acme/widget", BEFORE)], [["ER-901", GOOD]]);
  assert.deepEqual([...waiversFor(all, "ACME/Widget", BEFORE).keys()], ["ER-901"]);
  assert.deepEqual([...waiversFor(all, "acme/widget", EXPIRED).keys()], []);
});

const PRD = "# PRD-009: v9\n\n## Done when\n- The board fits\n\n## Criteria\n- PRD-009-C1 Board fits [subject: board fits on screen; serves 1]\n\n## Jobs\n\n### J-50 Fit\nRequires: none. Anchors: `src/`.\nPursues: PRD-009-C1.\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-009](prd/PRD-009-v9.md) | v9 | outcomes/v9.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-50 | Fit |  | `src/` | open |\n";
const read = (p: string) => (p === "prd/PRD-009-v9.md" ? PRD : undefined);
const mandate = (id: string, criterion = true): EnterpriseMandate => ({ id, title: id, scope: "every-job", status: "in-force", concepts: [], criteria: criterion ? [{ id: `${id}-C1`, text: "Kept", check: "no-secrets" }] : [] });

/** A product whose one criterion is proven, holding these mandates; checks gives the result of each one's check. */
async function product(mandates: EnterpriseMandate[], checks: Record<string, boolean>, criterionPassed = true) {
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read), mandates });
  const prove = async (node: string, criterion: string, types: readonly string[], passed: boolean) => {
    await s.addNode({ id: node, graph: "exploration", kind: "test", title: node, payload: {} });
    await s.addEdge({ src: node, dst: criterion, kind: "proves" });
    for (const checkType of types) await s.recordEvidence({ testNode: node, checkType: checkType as never, passed, runAt: new Date(0), commit: "a".repeat(40), runLink: "l", criteria: [criterion] });
  };
  await prove("tests/J-50/a.spec.ts", "PRD-009-C1", PRODUCT_CHECKS, criterionPassed);
  for (const [id, passed] of Object.entries(checks)) await prove(`enterprise/${id}-C1`, `${id}-C1`, ["static"], passed);
  return s;
}

test("an unmet mandate with a current waiver is waived and leaves proof green; once it expires it is unmet again", async () => {
  const s = await product([mandate("ER-901"), mandate("ADR-9001")], { "ER-901": false, "ADR-9001": false });
  const waivers = [GOOD, { ...GOOD, mandate: "ADR-9001", approvedBy: "owner" }];
  const at = async (now: Date, list = waivers) => {
    const waived = waiversFor(list, "acme/widget", now);
    return { status: Object.fromEntries(await mandateStatus(s, now, waived)), proof: await proofVerdict(s, PRODUCT_CHECKS, now, { waived }) };
  };
  const current = await at(BEFORE);
  assert.deepEqual(current.status, { "ER-901": "waived", "ADR-9001": "waived" });
  assert.equal(current.proof.green, true);
  assert.deepEqual(current.proof.summary, []);
  const expired = await at(EXPIRED);
  assert.deepEqual(expired.status, { "ER-901": "unmet", "ADR-9001": "unmet" });
  assert.deepEqual(expired.proof, { green: false, summary: ["ER-901 is unmet", "ADR-9001 is unmet"] });
  const one = await at(BEFORE, [GOOD]);
  assert.deepEqual(one.proof.summary, ["ADR-9001 is unmet"], "a waiver covers its own mandate only");
});

test("a waiver changes only what is red: a met, unchecked or guidance mandate stays as it is, and no criterion is waived", async () => {
  const ids = ["ER-901", "ER-902", "ER-903", "ER-904"];
  const guidance = { ...mandate("ER-904", false), concepts: [{ id: "ER-904-K1", text: "Guidance" }] };
  const s = await product([mandate("ER-901"), mandate("ER-902"), mandate("ER-903", false), guidance], { "ER-901": true }, false);
  const waived = waiversFor(ids.map((m) => ({ ...GOOD, mandate: m })), "acme/widget", BEFORE);
  assert.deepEqual(Object.fromEntries(await mandateStatus(s, BEFORE, waived)), { "ER-901": "met", "ER-902": "pending", "ER-903": "waived", "ER-904": "guidance" });
  const v = await proofVerdict(s, PRODUCT_CHECKS, BEFORE, { waived });
  assert.equal(v.green, false, "the product's own criterion is still red");
  assert.ok(v.summary.every((x) => x.startsWith("PRD-009")), v.summary.join("; "));
});

test("the proof check shows every waiver in use, green or red", async () => {
  const show = async (criterionPassed: boolean, list = [GOOD]) => {
    const s = await product([mandate("ER-901")], { "ER-901": list.length === 0 }, criterionPassed);
    const v = await proofVerdict(s, PRODUCT_CHECKS, BEFORE, { waived: waiversFor(list, "acme/widget", BEFORE) });
    return { v, run: proofCheckRun(v, "a".repeat(40)) };
  };
  for (const passed of [true, false]) {
    const { v, run } = await show(passed);
    assert.equal(run.conclusion, passed ? "success" : "failure");
    assert.equal(v.waived?.length, 1);
    for (const part of ["ER-901", "secops", GOOD.reason, GOOD.expires]) assert.ok(run.output.summary.includes(part), `${part} in: ${run.output.summary}`);
  }
  const none = await show(true, []);
  assert.deepEqual(none.v, { green: true, summary: [] });
  assert.doesNotMatch(none.run.output.summary, /waived/i);
});

test("the factory's own waivers are valid, each mandate has an owner, and every reader of a product's mandates applies them", () => {
  const owners = mandateOwners(ENTERPRISE, ADR);
  assert.deepEqual([...owners.keys()].sort(), [...readEnterpriseMandates(ENTERPRISE), ...readArchitectureMandates(ADR)].map((m) => m.id).sort());
  for (const [id, owner] of owners) assert.ok(owner.trim() !== "", id);
  assert.equal(owners.get("ER-001"), JSON.parse(readFileSync(join(ENTERPRISE, "ER-001/requirement.json"), "utf8")).owner);
  assert.equal(owners.get("ADR-0009"), "owner");
  assert.doesNotThrow(() => readWaivers(join(ENTERPRISE, "waivers.json"), owners));
  const ownerless = mkdtempSync(join(tmpdir(), "j166-er-"));
  mkdirSync(join(ownerless, "ER-901"));
  writeFileSync(join(ownerless, "ER-901/requirement.json"), JSON.stringify({ id: "ER-901", title: "x", scope: "every-job", status: "in-force" }));
  assert.throws(() => mandateOwners(ownerless, ADR), /ER-901/, "a requirement with no owner has nobody to waive it");
  for (const p of ["src/proof/product-verdict.ts", "src/measure/product-measures-cli.ts"]) {
    const text = readFileSync(new URL(p, ROOT), "utf8");
    assert.match(text, /readWaivers\(/, p);
    assert.match(text, /waiversFor\(/, p);
  }
});
