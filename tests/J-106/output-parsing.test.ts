// A stage's model reply stays strictly parsed (tests/J-106/build-job.test.ts), but a refused reply now explains
// itself: the refusal says how long the reply was and how it starts. Live run 50519290613 refused J-2's
// implementation reply as "not one JSON object" with nothing to go on.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// Implementation: src/build-job/build-job.ts parseFilesOutput(output).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFilesOutput } from "../../src/build-job/build-job.ts";

test("a refused reply says how long it was and how it starts, in a short, single-line detail", () => {
  const reply = "I'm sorry, but here is my plan instead: first, ...";
  const r = parseFilesOutput(reply);
  assert.equal(r.ok, false);
  const detail = (r as any).detail as string;
  assert.match(detail, /not one JSON object/);
  assert.ok(detail.includes(`(${Buffer.byteLength(reply, "utf8")} bytes,`), detail);
  assert.ok(detail.includes("I'm sorry, but here is"), detail);
  const long = parseFilesOutput("y".repeat(5000));
  assert.ok((long as any).detail.length < 200, "only the start is shown");
  const control = parseFilesOutput("\u0000\u001b[31mred\nnext line");
  assert.doesNotMatch((control as any).detail, /[\u0000-\u001f]/, "no control characters or line breaks reach the log");
});

test("parsing is as strict as before", () => {
  const body = { files: [{ path: "src/a.ts", content: "export const a = 1;\n" }] };
  assert.equal(parseFilesOutput(`Here: ${JSON.stringify(body)}`).ok, false);
  assert.deepEqual(parseFilesOutput(JSON.stringify(body)), { ok: true, files: body.files });
});
