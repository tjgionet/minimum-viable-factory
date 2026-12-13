// J-306: The agent access stack exists, and only agent jobs on main can use it (PRD-003, ADR-0012, ADR-0013, ADR-0015, ADR-0019).
// Tests run against the synthesized CloudFormation template and the preflight script's pure functions. No AWS or GitHub calls.
// These tests are locked once merged: an implementation pull request may not change them (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { factoryAgentAccess, type AccessConfig, type Template } from "../../infra/stacks/factory-agent-access.ts";
import { formatSubject, parseSubjectTemplate, readExpectedSubject, type RepoIds } from "../../infra/setup/preflight.ts";

const IDS: RepoIds = { owner: "tjgionet", ownerId: "14298783", repo: "minimum-viable-factory", repoId: "1493830813" };
const SUBJECT = "repo:tjgionet@14298783/minimum-viable-factory@1493830813:environment:factory-agents";
const REVIEW_SUBJECT = "repo:tjgionet@14298783/minimum-viable-factory@1493830813:environment:factory-review";

const SONNET = "arn:aws:bedrock:us-east-1:111122223333:inference-profile/us.anthropic.claude-sonnet-5-5-20261001-v1:0";
const HAIKU = "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-haiku-5-5-20261001-v1:0";

// Two agents, as the owner expects: each has its own environment, subject and pinned models.
const CONFIG: AccessConfig = {
  region: "us-east-1",
  accountId: "111122223333",
  alertEmail: "owner@example.com",
  monthlyBudgetUsd: 50,
  agents: [
    { name: "Build", subject: SUBJECT, modelIds: [SONNET] },
    { name: "Review", subject: REVIEW_SUBJECT, modelIds: [HAIKU] },
  ],
};

const template: Template = factoryAgentAccess(CONFIG);

function ofType(type: string): Array<[string, any]> {
  return Object.entries(template.Resources).filter(([, r]) => r.Type === type);
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v : [v]) as string[];

// Roles that GitHub's OIDC identity may assume, one per agent.
function agentRoles(): Array<[string, any]> {
  return ofType("AWS::IAM::Role").filter(([, r]) => JSON.stringify(r.Properties.AssumeRolePolicyDocument).includes("sts:AssumeRoleWithWebIdentity"));
}

// Every permission statement attached to a role, trust statement excluded.
function permissionsOf(role: any): any[] {
  const p = role.Properties;
  const docs = (p.Policies ?? []).map((x: any) => x.PolicyDocument);
  return docs.flatMap((d: any) => asList(d.Statement));
}

test("the stack creates the GitHub OIDC provider and trusts GitHub's token issuer", () => {
  const providers = ofType("AWS::IAM::OIDCProvider");
  assert.equal(providers.length, 1);
  const [, p] = providers[0]!;
  assert.equal(p.Properties.Url, "https://token.actions.githubusercontent.com");
  assert.ok(asList(p.Properties.ClientIdList).includes("sts.amazonaws.com"));
});

test("there is one role per agent, and each trusts exactly its own subject with no wildcard", () => {
  const roles = agentRoles();
  assert.equal(roles.length, CONFIG.agents.length);
  const trusted = roles.map(([, r]) => {
    const st = asList(r.Properties.AssumeRolePolicyDocument.Statement);
    assert.equal(st.length, 1);
    assert.deepEqual(st[0].Condition, {
      StringEquals: {
        "token.actions.githubusercontent.com:sub": st[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"],
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
      },
    });
    assert.doesNotMatch(JSON.stringify(r.Properties.AssumeRolePolicyDocument), /StringLike|\*/);
    return st[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"];
  });
  assert.deepEqual(trusted.sort(), [SUBJECT, REVIEW_SUBJECT].sort());
});

test("each role allows only the two Bedrock invoke actions, on its own pinned models and no others", () => {
  const roles = agentRoles();
  for (const [, role] of roles) {
    const stmts = permissionsOf(role).filter((s) => s.Effect === "Allow");
    assert.deepEqual(stmts.flatMap((s) => asList(s.Action)).sort(), ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"]);
  }
  const resourcesByRole = roles.map(([, role]) => permissionsOf(role).flatMap((s) => asList(s.Resource)).sort());
  const expected = CONFIG.agents.map((a) => [...a.modelIds].sort());
  assert.deepEqual(resourcesByRole.sort(), expected.sort());
  for (const r of resourcesByRole.flat()) assert.ok(!r.includes("*"), "no wildcard resource");
});

test("no statement allows everything, and the stack has no long-lived access keys or IAM users", () => {
  for (const [, r] of Object.entries(template.Resources)) {
    for (const s of [...permissionsOf(r), ...asList(r.Properties?.AssumeRolePolicyDocument?.Statement ?? [])]) {
      if (s.Effect !== "Allow") continue;
      assert.ok(!asList(s.Action).some((a) => a === "*" || a.endsWith(":*")), `wildcard action in ${JSON.stringify(s)}`);
    }
  }
  assert.equal(ofType("AWS::IAM::AccessKey").length, 0);
  assert.equal(ofType("AWS::IAM::User").length, 0);
});

test("one Bedrock budget at the owner's monthly amount, emailed to the owner", () => {
  const budgets = ofType("AWS::Budgets::Budget");
  assert.equal(budgets.length, 1, "one shared budget for the MVP");
  const b = budgets[0]![1].Properties;
  assert.equal(b.Budget.BudgetType, "COST");
  assert.equal(b.Budget.TimeUnit, "MONTHLY");
  assert.equal(Number(b.Budget.BudgetLimit.Amount), 50);
  assert.equal(b.Budget.BudgetLimit.Unit, "USD");
  assert.ok(JSON.stringify(b.Budget).includes("Amazon Bedrock"), "the budget is filtered to Bedrock spend");
  const subscribers = b.NotificationsWithSubscribers.flatMap((n: any) => n.Subscribers);
  assert.ok(subscribers.some((s: any) => s.Address === "owner@example.com" && s.SubscriptionType === "EMAIL"));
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

test("a metric filter counts failed role assumptions and Bedrock access errors, and an alarm emails the owner through SNS", () => {
  const filters = ofType("AWS::Logs::MetricFilter");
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

test("the template is deterministic and plain JSON", () => {
  assert.equal(JSON.stringify(factoryAgentAccess(CONFIG)), JSON.stringify(template));
  assert.deepEqual(JSON.parse(JSON.stringify(template)), template);
});

test("invalid config is refused before anything is generated", () => {
  const bad = (change: Partial<AccessConfig>) => () => factoryAgentAccess({ ...CONFIG, ...change });
  assert.throws(bad({ accountId: "1234" }), /accountId/);
  assert.throws(bad({ region: "Virginia" }), /region/);
  assert.throws(bad({ monthlyBudgetUsd: 0 }), /monthlyBudgetUsd/);
  assert.throws(bad({ monthlyBudgetUsd: Number.NaN }), /monthlyBudgetUsd/);
  assert.throws(bad({ agents: [] }), /agents/);
  assert.throws(bad({ agents: [CONFIG.agents[0]!, { ...CONFIG.agents[1]!, name: "Build" }] }), /duplicate|name/i);
  assert.throws(bad({ agents: [{ name: "Build", subject: "repo:tjgionet/*:environment:*", modelIds: [SONNET] }] }), /subject/);
  assert.throws(bad({ agents: [{ name: "Build", subject: SUBJECT, modelIds: [] }] }), /modelIds/);
  assert.throws(bad({ agents: [{ name: "Build", subject: SUBJECT, modelIds: ["arn:aws:bedrock:*"] }] }), /modelIds|wildcard/);
});

// Preflight (ADR-0015 rule 6). Parsing and formatting are separate, and an answer it does not recognise is refused.
test("the subject is formatted in GitHub's immutable-ID form for the given environment", () => {
  assert.equal(formatSubject(IDS, "factory-agents"), SUBJECT);
  assert.equal(formatSubject(IDS, "factory-review"), REVIEW_SUBJECT);
});

test("preflight writes the expected subject from a readable answer", () => {
  // Fixture only: the live response shape is not yet confirmed (the proxy blocks this endpoint). The owner's run confirms it.
  assert.equal(readExpectedSubject(JSON.stringify({ use_default: true }), IDS, "factory-agents"), SUBJECT);
});

test("preflight refuses an unreadable answer, and says why", () => {
  assert.throws(() => readExpectedSubject("not json", IDS, "factory-agents"), /cannot read|unreadable/i);
});

test("preflight refuses an answer in a format it does not recognise, so it never guesses", () => {
  assert.throws(() => readExpectedSubject(JSON.stringify({ message: "Not Found" }), IDS, "factory-agents"), /cannot tell|unknown format/i);
  assert.throws(() => parseSubjectTemplate(JSON.stringify({ use_default: false, include_claim_keys: ["*"] })), /cannot tell|unknown format/i);
});

test("preflight's subject for each agent is the subject the stack trusts, so the two cannot drift apart", () => {
  const body = JSON.stringify({ use_default: true });
  for (const agent of CONFIG.agents) {
    const env = agent.name === "Build" ? "factory-agents" : "factory-review";
    assert.equal(readExpectedSubject(body, IDS, env), agent.subject);
  }
});
