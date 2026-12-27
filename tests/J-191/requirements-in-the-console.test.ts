// J-191 (ADR-0044 point 4): the console gives the chat the constraints it read, goes on without them if it cannot read
// them (the paid run checks the outcome against them again), and links to them where the owner writes an outcome.
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { frontApp } from "../../src/console/front.ts";
import { COOKIE_NAME, issueSession } from "../../src/console/session.ts";

const NOW = new Date("2026-12-27T12:00:00Z"), KEY = "k".repeat(43), OWNER_ID = 42;

async function request(method: string, path: string, body?: unknown, constraints?: () => Promise<any>) {
  const systems: string[] = [], logs: any[] = [];
  const deps: any = {
    config: { ownerId: OWNER_ID, clientId: "Iv1.x", repository: "acme/factory", modelId: "m" },
    secrets: async () => ({ signingKey: KEY, clientSecret: "s".repeat(32) }),
    drafts: { get: async () => undefined, put: async () => {} }, states: { consume: async () => true },
    model: (input: any) => { systems.push(input.system.map((s: any) => s.text).join("")); return (async function* () { yield { contentBlockDelta: { delta: { text: "hello" } } }; })(); },
    github: () => { throw new Error("GitHub is not called"); }, now: () => NOW, newId: () => "11111111-1111-4111-8111-111111111111", log: (l: string) => logs.push(JSON.parse(l)),
    ...(constraints === undefined ? {} : { constraints }),
  };
  let status = 0, text = "";
  await frontApp(deps)({ rawPath: path, rawQueryString: "", queryStringParameters: {}, cookies: [`${COOKIE_NAME}=${issueSession(KEY, OWNER_ID, NOW)}`], headers: { "content-type": "application/json" }, isBase64Encoded: false,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), requestContext: { http: { method, path } } } as any, ((h: any) => { status = h.statusCode; return { write: (c: string) => { text += c; }, end: () => {} }; }) as any);
  return { status, text, system: systems[0] ?? "", logs };
}

test("a message reaches the model with the constraints the console read", async () => {
  const r = await request("POST", "/chat", { text: "A card game" }, async () => [{ id: "ER-009", title: "Nothing public", text: "No endpoint is open." }]);
  assert.deepEqual([r.status, r.text], [200, "hello"]);
  assert.ok(r.system.includes("ER-009 Nothing public: No endpoint is open."));
});

test("if they cannot be read, the chat goes on, says so, and the failure is logged", async () => {
  const r = await request("POST", "/chat", { text: "A card game" }, async () => { throw new Error("down"); });
  assert.deepEqual([r.status, r.text], [200, "hello"]);
  assert.match(r.system, /could not be read/);
  assert.ok(r.logs.some((l) => l.reason === "constraints_failed"));
});

test("the page where an outcome is written links to the requirements", async () => {
  const r = await request("GET", "/");
  assert.match(r.text, /<a href="https:\/\/github\.com\/acme\/factory\/tree\/main\/enterprise"[^>]*>/);
});
