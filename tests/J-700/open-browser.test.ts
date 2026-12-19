// J-700: the setup scripts open the owner's browser without waiting for it to close (setup:github-app, and
// setup:gate-app for J-102). Each script serves its page from the same process, so waiting for the browser would
// stop the page from ever being served: on 2026-12-19, xdg-open started Firefox and setup:gate-app hung.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is infra/setup/cli.ts. It exports:
//   openInBrowser(url, opener?) -> ChildProcess: starts the opener on the address and returns at once
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openInBrowser } from "../../infra/setup/cli.ts";

test("the browser is started and the script carries on while it is still open", async () => {
  // `sleep 30` stands in for a browser that stays open.
  const started = Date.now();
  const child = openInBrowser("30", "sleep");
  const returnedAfter = Date.now() - started;
  try {
    assert.ok(returnedAfter < 1000, `returned after ${returnedAfter} ms`);
    assert.equal(child.exitCode, null, "the opener is still running");
    // The event loop is free: a timer fires while the opener runs.
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(child.exitCode, null);
  } finally {
    child.kill();
  }
});

test("an opener that does not exist does not stop the script", async () => {
  // Without a handler, the failed start would throw from the event loop and end the script (and this test).
  const child = openInBrowser("http://127.0.0.1:1/", "no-such-opener-for-this-test");
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(child.pid, undefined, "it never started");
});

test("neither setup script waits for the browser", () => {
  for (const f of ["infra/setup/github-app-cli.ts", "infra/setup/gate-app-cli.ts"]) {
    const text = readFileSync(f, "utf8");
    assert.match(text, /openInBrowser\(/, f);
    assert.doesNotMatch(text, /spawnSync\([^)]*(xdg-open|"open")/, `${f} must not wait for the browser`);
  }
});
