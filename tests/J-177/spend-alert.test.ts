// J-177 (ADR-0012): the AWS alert counts what the pinned models really cost. AWS bills each model as a service of its own,
// "Claude Sonnet 4.6 (Amazon Bedrock Edition)", and a cost after credits read $0 at $43.15 of usage.
// These tests are locked once merged: an implementation pull request may not change them (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { factoryAgentAccess } from "../../infra/stacks/factory-agent-access.ts";

const budgetFor = (modelIds: string[]): any => {
  const t = factoryAgentAccess({
    region: "us-east-1", accountId: "111122223333", alertEmail: "owner@example.com", monthlyBudgetUsd: 50, modelIds,
    subject: "repo:tjgionet@14298783/minimum-viable-factory@1493830813:environment:factory-agents",
  });
  return Object.values(t.Resources).find((r) => r.Type === "AWS::Budgets::Budget")!.Properties.Budget;
};

test("the budget covers the pinned models' own services, each once", () => {
  const b = budgetFor([
    "arn:aws:bedrock:us-east-1:111122223333:inference-profile/us.anthropic.claude-sonnet-4-6",
    "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-sonnet-4-6",
    "arn:aws:bedrock:us-east-2::foundation-model/anthropic.claude-sonnet-4-6",
    "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-haiku-5-5-20261001-v1:0",
    "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-opus-5-20261001-v1:0",
  ]);
  assert.deepEqual([...b.CostFilters.Service].sort(), [
    "Amazon Bedrock",
    "Claude Haiku 5.5 (Amazon Bedrock Edition)",
    "Claude Opus 5 (Amazon Bedrock Edition)",
    "Claude Sonnet 4.6 (Amazon Bedrock Edition)",
  ]);
});

test("the budget counts usage before credits and refunds", () => {
  const b = budgetFor(["arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-sonnet-4-6"]);
  assert.equal(b.CostTypes?.IncludeCredit, false);
  assert.equal(b.CostTypes?.IncludeRefund, false);
});

test("a model whose service cannot be named is refused, so the alert never misses one in silence", () => {
  assert.throws(() => budgetFor(["arn:aws:bedrock:us-east-1::foundation-model/example.other-model-v1:0"]), /example\.other-model/);
});
