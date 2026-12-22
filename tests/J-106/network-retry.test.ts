// The gate asks GitHub again when a read loses its connection, instead of failing the run.
// Live run 50974069872 (2026-12-22): while the gate merged J-22's implementation, GitHub closed the connection on a
// file read (`fetch failed: other side closed`); the gate threw, the PR it had opened stayed unmerged, and the
// model's work had to be paid for again. A read (GET) is safe to repeat; a write is never repeated, since it may
// have landed. A GitHub answer, of any status, is returned as it is: only a thrown network error is retried.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// Implementation: src/gate/product-writer.ts
//   withNetworkRetry(fetch, { attempts, wait }) -> fetch   attempts >= 1 in all; wait(ms) is awaited between attempts
// and gateAppClient sends every request through withNetworkRetry(o.fetch, ...).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { withNetworkRetry } from "../../src/gate/product-writer.ts";

const noWait = async () => {};
const closed = () => { throw new TypeError("fetch failed", { cause: new Error("other side closed") }); };

test("a GET that loses its connection is asked again, and its answer returned", async () => {
  let n = 0;
  const f = withNetworkRetry(async () => { n++; if (n < 3) closed(); return new Response("ok", { status: 200 }); }, { attempts: 3, wait: noWait });
  const res = await f("https://api.github.com/x", { method: "GET" });
  assert.equal(await res.text(), "ok");
  assert.equal(n, 3);
});

test("a request with no method is a GET and is retried too", async () => {
  let n = 0;
  const f = withNetworkRetry(async () => { n++; if (n < 2) closed(); return new Response("ok", { status: 200 }); }, { attempts: 3, wait: noWait });
  assert.equal((await f("https://api.github.com/x")).status, 200);
  assert.equal(n, 2);
});

test("after the last attempt the network error is thrown", async () => {
  let n = 0;
  const f = withNetworkRetry(async () => { n++; return closed(); }, { attempts: 3, wait: noWait });
  await assert.rejects(f("https://api.github.com/x", { method: "GET" }), /fetch failed/);
  assert.equal(n, 3);
});

test("a write is never repeated", async () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    let n = 0;
    const f = withNetworkRetry(async () => { n++; return closed(); }, { attempts: 3, wait: noWait });
    await assert.rejects(f("https://api.github.com/x", { method }), /fetch failed/);
    assert.equal(n, 1, method);
  }
});

test("a GitHub answer of any status is returned as it is, not retried", async () => {
  for (const status of [404, 422, 500, 503]) {
    let n = 0;
    const f = withNetworkRetry(async () => { n++; return new Response("", { status }); }, { attempts: 3, wait: noWait });
    assert.equal((await f("https://api.github.com/x", { method: "GET" })).status, status);
    assert.equal(n, 1);
  }
});

test("it waits between attempts", async () => {
  const waits: number[] = [];
  let n = 0;
  const f = withNetworkRetry(async () => { n++; if (n < 3) closed(); return new Response("", { status: 200 }); }, { attempts: 3, wait: async (ms) => { waits.push(ms); } });
  await f("https://api.github.com/x", { method: "GET" });
  assert.equal(waits.length, 2);
  assert.ok(waits.every((ms) => ms > 0));
});

test("the gate app client sends its requests through withNetworkRetry", () => {
  const text = readFileSync(new URL("../../src/gate/product-writer.ts", import.meta.url), "utf8");
  assert.match(text, /withNetworkRetry\(o\.fetch/);
});
