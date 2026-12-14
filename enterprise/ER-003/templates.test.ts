// ER-003 Reachable only from the intended source, by the intended identity (PRD-006, J-603; ADR-0016 rules 4 and 5).
// The requirement's own locked tests. The template check reads CloudFormation templates in JSON. Each fixture below
// breaks one rule; a template that breaks none passes; infrastructure in a form the check does not read fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkInfrastructure, checkTemplate } from "../../src/enterprise/templates.ts";
import { factoryAgentAccess } from "../../infra/stacks/factory-agent-access.ts";

type Resources = Record<string, { Type: string; Properties: Record<string, unknown> }>;
const template = (Resources: Resources) => ({ AWSTemplateFormatVersion: "2010-09-09", Resources });
const rules = (t: unknown, entrypoints: string[] = []) => checkTemplate(t, entrypoints).map((p) => p.rule).sort();

const SUBJECT = "repo:owner@1/repo@2:environment:factory-agents";
const trust = (statement: Record<string, unknown>) => ({
  Role: { Type: "AWS::IAM::Role", Properties: { AssumeRolePolicyDocument: { Version: "2012-10-17", Statement: [{ Effect: "Allow", ...statement }] } } },
});
const oidc = (condition: Record<string, unknown>) => trust({
  Principal: { Federated: "arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com" },
  Action: "sts:AssumeRoleWithWebIdentity",
  Condition: condition,
});
const policyRole = (statement: Record<string, unknown>) => ({
  Role: {
    Type: "AWS::IAM::Role",
    Properties: {
      AssumeRolePolicyDocument: { Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }] },
      Policies: [{ PolicyName: "p", PolicyDocument: { Statement: [{ Effect: "Allow", ...statement }] } }],
    },
  },
});
const bucketPolicy = (statement: Record<string, unknown>) => ({
  Policy: { Type: "AWS::S3::BucketPolicy", Properties: { Bucket: "b", PolicyDocument: { Statement: [{ Effect: "Allow", Action: "s3:GetObject", Resource: "arn:aws:s3:::b/*", ...statement }] } } },
});

const GOOD: Resources = {
  ...oidc({ StringEquals: { "token.actions.githubusercontent.com:sub": SUBJECT, "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" } }),
  Invoke: policyRole({ Action: "bedrock:InvokeModel", Resource: ["arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-opus-5-5"] }).Role,
  Web: { Type: "AWS::EC2::SecurityGroup", Properties: { GroupDescription: "web", SecurityGroupIngress: [{ IpProtocol: "tcp", FromPort: 443, ToPort: 443, CidrIp: "10.0.0.0/16" }] } },
  Url: { Type: "AWS::Lambda::Url", Properties: { AuthType: "AWS_IAM", TargetFunctionArn: "arn" } },
  ...bucketPolicy({ Principal: { Service: "cloudtrail.amazonaws.com" } }),
};

test("a template that breaks no rule passes", () => {
  assert.deepEqual(rules(template(GOOD)), []);
});

// The PRD-006 tests for ER-003, one rule at a time.
test("a role that trusts \"*\" fails", () => {
  for (const Principal of ["*", { AWS: "*" }, { AWS: ["arn:aws:iam::111122223333:root", "*"] }]) {
    assert.deepEqual(rules(template({ ...GOOD, ...trust({ Principal, Action: "sts:AssumeRole" }) })), ["trust-anyone"], JSON.stringify(Principal));
  }
});

test("an OIDC trust with a wildcard subject, or none, fails", () => {
  for (const condition of [
    { StringLike: { "token.actions.githubusercontent.com:sub": "repo:owner/*" } },
    { StringEquals: { "token.actions.githubusercontent.com:sub": "repo:owner/repo:*" } },
    { StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" } },
    {},
  ]) {
    assert.deepEqual(rules(template({ ...GOOD, ...oidc(condition) })), ["oidc-wildcard-subject"], JSON.stringify(condition));
  }
});

test("a bucket policy open to \"*\" with no source condition fails; with one it passes", () => {
  assert.deepEqual(rules(template({ ...GOOD, ...bucketPolicy({ Principal: "*" }) })), ["bucket-open"]);
  assert.deepEqual(rules(template({ ...GOOD, ...bucketPolicy({ Principal: { AWS: "*" } }) })), ["bucket-open"]);
  assert.deepEqual(rules(template({ ...GOOD, ...bucketPolicy({ Principal: "*", Condition: { StringEquals: { "aws:SourceVpce": "vpce-1a2b3c4d" } } }) })), []);
});

test("a Bedrock grant on \"*\" fails", () => {
  for (const statement of [
    { Action: "bedrock:InvokeModel", Resource: "*" },
    { Action: ["bedrock:*"], Resource: ["*"] },
    { Action: "*", Resource: "*" },
    { Action: "bedrock:InvokeModel", Resource: "arn:aws:bedrock:*" },
  ]) {
    assert.deepEqual(rules(template({ ...GOOD, Invoke: policyRole(statement).Role })), ["bedrock-any-resource"], JSON.stringify(statement));
  }
  const managed = { Type: "AWS::IAM::ManagedPolicy", Properties: { PolicyDocument: { Statement: [{ Effect: "Allow", Action: "bedrock:InvokeModel", Resource: "*" }] } } };
  assert.deepEqual(rules(template({ ...GOOD, Managed: managed })), ["bedrock-any-resource"], "a managed policy");
});

test("an ingress rule from 0.0.0.0/0 fails", () => {
  const open = { Type: "AWS::EC2::SecurityGroup", Properties: { GroupDescription: "web", SecurityGroupIngress: [{ IpProtocol: "tcp", FromPort: 22, ToPort: 22, CidrIp: "0.0.0.0/0" }] } };
  assert.deepEqual(rules(template({ ...GOOD, Web: open })), ["ingress-anywhere"]);
  const v6 = { Type: "AWS::EC2::SecurityGroupIngress", Properties: { GroupId: "sg", IpProtocol: "tcp", FromPort: 443, ToPort: 443, CidrIpv6: "::/0" } };
  assert.deepEqual(rules(template({ ...GOOD, Extra: v6 })), ["ingress-anywhere"]);
});

test("a function URL with no IAM auth fails unless public-entrypoints.json lists it", () => {
  const url = { Type: "AWS::Lambda::Url", Properties: { AuthType: "NONE", TargetFunctionArn: "arn" } };
  assert.deepEqual(rules(template({ ...GOOD, Url: url })), ["public-function-url"]);
  assert.deepEqual(rules(template({ ...GOOD, Url: url }), ["Url"]), []);
});

test("a template the check cannot read fails", () => {
  for (const bad of [null, "Resources: {}", { Resources: "none" }, [], { Resources: { R: { Type: 5 } } }]) {
    assert.deepEqual(rules(bad), ["unread-infrastructure"], JSON.stringify(bad));
  }
});

test("infrastructure in a form the check does not read fails; JSON CloudFormation is checked", () => {
  for (const [file, text] of [
    ["main.tf", "resource \"aws_s3_bucket\" \"b\" {}\n"],
    ["template.yaml", "AWSTemplateFormatVersion: '2010-09-09'\nResources: {}\n"],
    ["cdk.json", "{ \"app\": \"npx ts-node bin/app.ts\" }\n"],
    ["serverless.yml", "service: x\n"],
    ["Pulumi.yaml", "name: x\n"],
  ] as const) {
    const dir = mkdtempSync(join(tmpdir(), "er003-"));
    writeFileSync(join(dir, file), text);
    assert.deepEqual(checkInfrastructure(dir, []).map((p) => p.rule), ["unread-infrastructure"], file);
  }
  const dir = mkdtempSync(join(tmpdir(), "er003-"));
  mkdirSync(join(dir, "out"));
  writeFileSync(join(dir, "out", "Stack.template.json"), JSON.stringify(template(GOOD)));
  writeFileSync(join(dir, "package.json"), "{}");
  assert.deepEqual(checkInfrastructure(dir, []), []);
  writeFileSync(join(dir, "out", "Open.template.json"), JSON.stringify(template({ ...GOOD, ...trust({ Principal: "*", Action: "sts:AssumeRole" }) })));
  assert.deepEqual(checkInfrastructure(dir, []).map((p) => p.rule), ["trust-anyone"]);
});

// The PRD-006 test for ER-003 on the factory itself. The console (J-700) is not built yet; its stack joins this
// test when it is, with its function URLs listed in public-entrypoints.json.
test("the factory's own agent access stack passes", () => {
  const entrypoints = JSON.parse(readFileSync(new URL("./public-entrypoints.json", import.meta.url), "utf8")) as string[];
  const t = factoryAgentAccess({
    region: "us-east-1",
    accountId: "111122223333",
    alertEmail: "alerts@example.invalid",
    monthlyBudgetUsd: 10,
    subject: "repo:tjgionet@14298783/minimum-viable-factory@1493830813:environment:factory-agents",
    modelIds: ["arn:aws:bedrock:us-east-1:111122223333:inference-profile/us.anthropic.claude-opus-5-5", "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-opus-5-5"],
  });
  assert.deepEqual(checkTemplate(t, entrypoints), []);
});
