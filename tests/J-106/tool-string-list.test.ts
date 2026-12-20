// A forced tool's list field may arrive as a string holding JSON instead of a list. Live run 50562692351: J-5's tests
// stage was refused with "the output must have exactly files, a list" ($0.13), and the refusal did not say what the
// reply held. Two changes:
//   - bedrockCliModel decodes, once, a top-level field the tool's schema declares an array or object when it arrives
//     as a string that parses to exactly that; anything else is left as it came, for the strict parser to refuse.
//   - parseFilesOutput's refusal names the reply's keys and the type of files, never any content.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// Implementation: src/run/bedrock-cli.ts, src/build-job/build-job.ts parseFilesOutput.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";
import { FILES_TOOL, parseFilesOutput } from "../../src/build-job/build-job.ts";

const MODEL = "us.anthropic.claude-sonnet-4-6";
const usage = { inputTokens: 1000, outputTokens: 2000, totalTokens: 3000 };
const FILES = [{ path: "tests/J-5/result.spec.ts", content: "// a test\n" }];
const call = async (input: unknown) => {
  const reply = { output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t1", name: "write_files", input } }] } }, stopReason: "tool_use", usage };
  const exec = () => ({ status: 0, stdout: JSON.stringify(reply), stderr: "" });
  return bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 100, tool: FILES_TOOL, exec })({ intentId: "i", prompt: "p" });
};

test("a files list sent as a string of JSON is decoded once, and then parsed as strictly as ever", async () => {
  const r = await call({ files: JSON.stringify(FILES) });
  assert.deepEqual(JSON.parse(r.output), { files: FILES });
  assert.deepEqual(parseFilesOutput(r.output), { ok: true, files: FILES });
});

test("a string that is not a JSON list, or a list encoded twice, is not decoded, and the parser refuses it", async () => {
  for (const files of ["not json", JSON.stringify({ path: "a" }), JSON.stringify(JSON.stringify(FILES)), "42"]) {
    const r = await call({ files });
    assert.deepEqual(JSON.parse(r.output), { files }, files);
    assert.equal(parseFilesOutput(r.output).ok, false, files);
  }
});

test("a field the schema does not declare is never decoded", async () => {
  const r = await call({ files: FILES, extra: JSON.stringify([1]) });
  assert.deepEqual(JSON.parse(r.output), { files: FILES, extra: JSON.stringify([1]) });
  assert.equal(parseFilesOutput(r.output).ok, false);
});

test("the refusal names the reply's keys and the type of files, never any content", () => {
  const secret = "SHOULD-NOT-APPEAR";
  const cases: [unknown, RegExp][] = [
    [{ files: secret }, /keys: files; files is a string/],
    [{ files: [], notes: secret }, /keys: files, notes; files is a list/],
    [{ file: [{ path: secret }] }, /keys: file; files is missing/],
    [{ files: { path: secret } }, /files is an object/],
  ];
  for (const [v, want] of cases) {
    const r = parseFilesOutput(JSON.stringify(v));
    assert.equal(r.ok, false);
    const detail = (r as { detail: string }).detail;
    assert.match(detail, /the output must have exactly files, a list/);
    assert.match(detail, want);
    assert.doesNotMatch(detail, new RegExp(secret));
  }
});
