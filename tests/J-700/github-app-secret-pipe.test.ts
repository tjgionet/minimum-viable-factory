// J-700: setup:github-app's secret write really reaches the AWS CLI on standard input (SETUP.md 4.2).
// Found on the first real run: Node gives a child process a socket for standard input, and the AWS CLI cannot open
// file:///dev/stdin on a socket ("No such device or address"), so the app was created but its secrets were lost.
// This test runs a stand-in for the aws command, as a real process, to check the value arrives through
// file:///dev/stdin and never appears among the command's arguments. No AWS calls.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is infra/setup/github-app.ts. It exports:
//   writeSecret(secretId, value, region, aws = "aws") -> void   runs putSecretCommand with value on standard input;
//                                                               throws if the command fails, without the value
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SECRET_IDS, writeSecret } from "../../infra/setup/github-app.ts";

// A stand-in for aws: records its arguments, and reads the file its --secret-string names, as the real CLI does.
function fakeAws(exitCode = 0) {
  const dir = mkdtempSync(join(tmpdir(), "fake-aws-"));
  const bin = join(dir, "aws");
  writeFileSync(
    bin,
    [
      "#!/bin/sh",
      `printf '%s\\n' "$@" > "${dir}/args"`,
      'while [ "$#" -gt 0 ]; do',
      '  if [ "$1" = "--secret-string" ]; then path="${2#file://}"; fi',
      "  shift",
      "done",
      `cat "$path" > "${dir}/value" || exit 9`,
      exitCode === 0 ? "echo version-1" : `echo "AccessDeniedException" >&2; exit ${exitCode}`,
      "",
    ].join("\n"),
  );
  chmodSync(bin, 0o700);
  return { bin, read: (name: string) => readFileSync(join(dir, name), "utf8") };
}

const VALUE = "fixture0client0secret0abcdef0123456789abcd\nsecond line\n";

test("the secret reaches the command through file:///dev/stdin, and is not among its arguments", () => {
  const aws = fakeAws();
  writeSecret(SECRET_IDS.clientSecret, VALUE, "us-east-1", aws.bin);
  assert.equal(aws.read("value"), VALUE, "the command read the whole value from standard input");
  const args = aws.read("args");
  assert.ok(args.includes(SECRET_IDS.clientSecret));
  assert.ok(args.includes("file:///dev/stdin"));
  assert.ok(!args.includes("fixture0client0secret"), "the value is not on the command line");
});

test("a failed write throws, and the error does not carry the value", () => {
  const aws = fakeAws(254);
  let error: unknown;
  try {
    writeSecret(SECRET_IDS.privateKey, VALUE, "us-east-1", aws.bin);
  } catch (e) {
    error = e;
  }
  assert.ok(error instanceof Error, "it throws");
  assert.match(error.message, /AccessDeniedException/);
  assert.ok(!error.message.includes("fixture0client0secret"));
});
