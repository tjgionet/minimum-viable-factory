// J-306: The agent access stack exists, and only agent jobs on main can use it (PRD-003, ADR-0012, ADR-0013, ADR-0015, ADR-0019).
// Tests run against the synthesized CloudFormation template and the preflight script's pure function. No AWS or GitHub calls.
// These tests are locked once merged: an implementation pull request may not change them (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { factoryAgentAccess, type Template } from "../../infra/stacks/factory-agent-access.ts";
import { readExpectedSubject } from "../../infra/setup/preflight.ts";

const SUBJECT = "repo:tjgionet@14298783/minimum-viable-factory@1493830813:environment:factory-agents";
const MODELS = [
  "arn:aws:bedrock:us-east-1:111122223333:inference-profile/us.anthropic.claude-sonnet-5-5-20261001-v1:0",
  "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-haiku-5-5-20261001-v1:0",
];
const INPUT = {
  subject: SUBJECT,
  modelIds: MODELS,
  region: "us-east-1",
  accountId: "111122223333",
  alertEmail: "owner@example.com",
  monthlyBudgetUsd: 50,
} as const;

const template: Template = factoryAgentAccess(INPUT);

// Resources of one CloudFormation type, with their logical IDs.
function ofType(type: string): Array<[string, any]> {
  return Object.entries(template.Resources).filter(([, r]) => r.Type === type);
}

// Every statement of every policy document in the template, flattened.
function allStatements(): any[] {
  const out: any[] = [];
  for (const r of Object.values(template.Resources)) {
    const p = r.Properties ?? {};
    const docs = [p.AssumeRolePolicyDocument, ...(p.PolicyDocument ? [p.PolicyDocument] : []), ...(p.Policies ?? []).map((x: any) => x.PolicyDocument)];
    for (const d of docs) if (d) out.push(...(Array.isArray(d.Statement) ? d.Statement : [d.Statement]));
  }
  return out;
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v : [v]) as string[];

test("the stack creates the GitHub OIDC provider and trusts GitHub's token issuer", () => {
  const providers = ofType("AWS::IAM::OIDCProvider");
  assert.equal(providers.length, 1);
  const [, p] = providers[0]!;
  assert.equal(p.Properties.Url, "https://token.actions.githubusercontent.com");
  assert.ok(asList(p.Properties.ClientIdList).includes("sts.amazonaws.com"));
});

test("the agents' role trusts only the exact subject GitHub sends for the factory-agents environment", () => {
  const roles = ofType("AWS::IAM::Role").filter(([, r]) => JSON.stringify(r.Properties.AssumeRolePolicyDocument).includes("sts:AssumeRoleWithWebIdentity"));
  assert.equal(roles.length, 1, "exactly one role is assumable from GitHub");
  const [, role] = roles[0]!;
  const trust = role.Properties.AssumeRolePolicyDocument.Statement;
  const statements = Array.isArray(trust) ? trust : [trust];
  assert.equal(statements.length, 1);
  const condition = statements[0].Condition;
  // Exact match on the subject, no wildcard operators anywhere in the trust policy.
  assert.deepEqual(condition, {
    StringEquals: {
      "token.actions.githubusercontent.com:sub": SUBJECT,
      "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
    },
  });
  assert.doesNotMatch(JSON.stringify(role.Properties.AssumeRolePolicyDocument), /StringLike|\*/);
});

test("the agents' role allows only the two Bedrock invoke actions, on the pinned models and nothing else", () => {
  const permissionStatements = allStatements().filter((s) => s.Effect === "Allow" && !JSON.stringify(s).includes("sts:AssumeRoleWithWebIdentity"));
  const actions = permissionStatements.flatMap((s) => asList(s.Action)).sort();
  assert.deepEqual(actions, ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"]);
  const resources = permissionStatements.flatMap((s) => asList(s.Resource)).sort();
  assert.deepEqual(resources, [...MODELS].sort());
  assert.ok(!resources.some((r) => r.includes("*")), "no wildcard resource");
});

test("no statement anywhere in the stack allows everything, and no long-lived access key exists", () => {
  for (const s of allStatements()) {
    if (s.Effect !== "Allow") continue;
    assert.ok(!asList(s.Action).some((a) => a === "*" || a.endsWith(":*")), `wildcard action in ${JSON.stringify(s)}`);
  }
  assert.equal(ofType("AWS::IAM::AccessKey").length, 0);
  assert.equal(ofType("AWS::IAM::User").length, 0);
});

test("the Bedrock spend alert is a budget for Bedrock at the owner's amount, emailed to the owner", () => {
  const budgets = ofType("AWS::Budgets::Budget");
  assert.equal(budgets.length, 1);
  const b = budgets[0]![1].Properties;
  assert.equal(b.Budget.BudgetType, "COST");
  assert.equal(b.Budget.TimeUnit, "MONTHLY");
  assert.equal(Number(b.Budget.BudgetLimit.Amount), 50);
  assert.equal(b.Budget.BudgetLimit.Unit, "USD");
  assert.ok(JSON.stringify(b.Budget).includes("Amazon Bedrock"), "the budget is filtered to Bedrock spend");
  const notif = b.NotificationsWithSubscribers.flatMap((n: any) => n.Subscribers);
  assert.ok(notif.some((s: any) => s.Address === "owner@example.com" && s.SubscriptionType === "EMAIL"));
});

test("a CloudTrail trail records management events into a CloudWatch Logs group with a retention period", () => {
  const trails = ofType("AWS::CloudTrail::Trail");
  assert.equal(trails.length, 1);
  const t = trails[0]![1].Properties;
  assert.equal(t.IsLogging, true);
  assert.ok(t.CloudWatchLogsLogGroupArn, "trail delivers to CloudWatch Logs");
  const groups = ofType("AWS::Logs::LogGroup");
  assert.ok(groups.length >= 1);
  for (const [, g] of groups) assert.ok(Number(g.Properties.RetentionInDays) > 0, "every log group has a retention period");
});

test("a metric filter counts failed role assumptions and Bedrock access errors, and an alarm emails the owner", () => {
  const filters = ofType("AWS::Logs::MetricFilter");
  assert.ok(filters.length >= 1);
  const patterns = filters.map(([, f]) => JSON.stringify(f.Properties.FilterPattern ?? f.Properties));
  assert.ok(patterns.some((p) => p.includes("AssumeRoleWithWebIdentity")), "a filter matches failed AssumeRoleWithWebIdentity");
  assert.ok(patterns.some((p) => p.includes("AccessDenied") || p.includes("InvokeModel")), "a filter matches Bedrock access errors");

  const alarms = ofType("AWS::CloudWatch::Alarm");
  assert.ok(alarms.length >= 1);
  const topics = ofType("AWS::SNS::Topic");
  assert.equal(topics.length, 1);
  const [topicId] = topics[0]!;
  const subs = ofType("AWS::SNS::Subscription");
  assert.ok(subs.some(([, s]) => s.Properties.Protocol === "email" && s.Properties.Endpoint === "owner@example.com" && JSON.stringify(s.Properties.TopicArn).includes(topicId)));
  assert.ok(alarms.some(([, a]) => asList(a.Properties.AlarmActions ?? []).some((x: any) => JSON.stringify(x).includes(topicId))), "an alarm notifies the SNS topic");
});

test("a saved Logs Insights query shows each failure's error code, role, model and the subject GitHub sent", () => {
  const queries = ofType("AWS::Logs::QueryDefinition");
  assert.equal(queries.length, 1);
  const q = JSON.stringify(queries[0]![1].Properties.QueryString);
  for (const field of ["errorCode", "requestParameters.roleArn", "modelId", "subject"]) {
    assert.ok(q.includes(field), `query shows ${field}`);
  }
});

test("the template is deterministic: synthesizing twice gives the same output, and it is plain JSON", () => {
  const again = factoryAgentAccess(INPUT);
  assert.equal(JSON.stringify(again), JSON.stringify(template));
  assert.deepEqual(JSON.parse(JSON.stringify(template)), template);
});

test("the subject is taken from input, never built from a wildcard or a username", () => {
  assert.throws(() => factoryAgentAccess({ ...INPUT, subject: "repo:tjgionet/*:environment:*" }), /subject/);
  assert.throws(() => factoryAgentAccess({ ...INPUT, subject: "" }), /subject/);
});

// Preflight (ADR-0015 rule 6). GitHub's OIDC customization response for a repository that uses the immutable-ID format.
const IDS = { owner: "tjgionet", ownerId: "14298783", repo: "minimum-viable-factory", repoId: "1493830813" };

test("preflight writes the exact immutable-ID subject for the factory-agents environment", () => {
  const body = JSON.stringify({ use_default: true });
  assert.equal(readExpectedSubject(body, IDS, "factory-agents"), SUBJECT);
});

test("preflight refuses when GitHub's answer cannot be read, and says why", () => {
  assert.throws(() => readExpectedSubject("not json", IDS, "factory-agents"), /cannot read|could not read|unreadable/i);
  assert.throws(() => readExpectedSubject(JSON.stringify({ message: "Not Found" }), IDS, "factory-agents"), /cannot tell|unknown|format/i);
});

test("preflight's output is the subject the stack trusts, so the two cannot drift apart", () => {
  const fromPreflight = readExpectedSubject(JSON.stringify({ use_default: true }), IDS, "factory-agents");
  assert.equal(fromPreflight, INPUT.subject);
});
