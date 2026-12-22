// J-102 with J-113: a long Converse reply is waited for, not cut off by the AWS CLI's 60-second default read timeout.
// Why: build-job run 50970036092 (J-21 implementation) failed with `aws: [ERROR]: Read timeout on endpoint URL`
// while the model was still writing; a build's reply with whole files can take minutes.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/run/bedrock-cli.ts: converseArgs(region) includes "--cli-read-timeout" followed by a
// whole number of seconds from 300 to 3600 (the run's own deadline still bounds it; 0, meaning no timeout, is not allowed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { converseArgs } from "../../src/run/bedrock-cli.ts";

test("converseArgs sets a read timeout of 5 to 60 minutes", () => {
  const args = converseArgs("us-east-1");
  const i = args.indexOf("--cli-read-timeout");
  assert.ok(i >= 0, `no --cli-read-timeout in ${JSON.stringify(args)}`);
  const seconds = Number(args[i + 1]);
  assert.ok(Number.isInteger(seconds) && seconds >= 300 && seconds <= 3600, `read timeout ${args[i + 1]}`);
});

test("converseArgs still starts with the converse command and keeps its region", () => {
  const args = converseArgs("eu-west-1");
  assert.deepEqual(args.slice(0, 2), ["bedrock-runtime", "converse"]);
  assert.equal(args[args.indexOf("--region") + 1], "eu-west-1");
});
