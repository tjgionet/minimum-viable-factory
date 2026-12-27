// J-700: the console stack (PRD-007, ADR-0021, ADR-0015, ADR-0012).
// Plain TypeScript, no packages: returns a CloudFormation template as a plain object. Deployed by the owner (ADR-0021).
// Tests: tests/J-700/console-stack.test.ts.
//
// Two functions, each with its own role holding only its row of ADR-0021:
//   front  — the one public address: page, sign-in and chat. Calls the pinned model, reads and writes drafts, reads
//            the GitHub App's client secret and the session signing key, and may invoke pusher.
//   pusher — no URL, no model. Reads the approved draft, the GitHub App's private key and the signing key.
// With `front` configured, front runs the console (src/console/lambda-front.ts, bundled by infra/bundle.ts); without
// it, front refuses every request with reason code no_session (ADR-0015). Likewise pusher runs
// src/console/lambda-pusher.ts with `pusher` configured (J-703), and refuses everything without it.

export interface ConsoleConfig {
  region: string;
  accountId: string;
  /** Pinned Bedrock model or inference-profile ARNs front may call (ADR-0012, ADR-0017). */
  modelIds: string[];
  /** Reserved concurrency for front, which also caps its spend (ADR-0021 rule 7). */
  frontReservedConcurrency: number;
  /** front's console code and what it needs to know. Without it, front refuses every request. */
  front?: {
    /** The owner's numeric GitHub user ID: the only user who gets a session (J-701). */
    ownerId: number;
    /** The GitHub App's client ID (not secret). */
    clientId: string;
    /** owner/name of the repository whose factory workflow the Run button opens (J-704). */
    repository: string;
    /** The model the chat calls: one of modelIds (ADR-0017). */
    chatModelId: string;
    /**
     * The public product repository whose records the page shows (J-705), the check types a job needs to be proven,
     * and the branch its records are on (its default branch if not given). Without it, the status is not set up.
     */
    status?: { repository: string; requiredChecks: readonly CheckType[]; ref?: string; /** The page shows any of the factory's projects, this one first (J-178). */ everyProject?: boolean };
  };
  /** What the chat spends of each project's month (J-181, ADR-0048 point 5). Needs front.status.everyProject. */
  chatSpend?: {
    /** The most one paid job may cost (the repository variable FACTORY_CAP_COST_USD). */
    runCapUsd: number;
    /** The one subject whose jobs may read the amount: the paid runs' (infra/out/subject.json). */
    agentSubject: string;
  };
  /** Where the owner is told of what waits for them (J-179, ADR-0049 point 7). Needs chatSpend, whose run cap says when a budget is reached. */
  mailbox?: { email: string };
  /** pusher's code and the console GitHub App it opens pull requests with (J-703). Needs `front`. */
  pusher?: {
    /** The console GitHub App's numeric ID (not secret). */
    appId: number;
  };
}

export interface Resource {
  Type: string;
  Properties: Record<string, any>;
  DependsOn?: string[];
  DeletionPolicy?: "Retain" | "Delete";
  UpdateReplacePolicy?: "Retain" | "Delete";
}

export interface Template {
  AWSTemplateFormatVersion: string;
  Description: string;
  Resources: Record<string, Resource>;
  Outputs?: Record<string, { Description: string; Value: unknown }>;
}

import { fileURLToPath } from "node:url";
import { bundle } from "../bundle.ts";
import { runPageUrl } from "../../src/console/run-link.ts";
import { CHECK_TYPES } from "../../src/console/status.ts";
import { CHAT_SPEND_TABLE } from "../../src/run/chat-spend.ts";
import type { CheckType } from "../../src/store/graph-store.ts";

const LOG_RETENTION_DAYS = 90;
const RUNTIME = "nodejs24.x";
const MODEL_ARN_PATTERN = /^arn:aws:bedrock:[a-z0-9-]*:(\d{12})?:(inference-profile|foundation-model)\/[A-Za-z0-9._:-]+$/;

// Until J-701, no session can exist, so each function refuses every request and logs one line saying why.
// The line carries the reason code only: no token, header or session value (ADR-0015).
function refusingHandler(fn: "front" | "pusher"): string {
  return [
    "exports.handler = async () => {",
    `  console.log(JSON.stringify({ fn: ${JSON.stringify(fn)}, outcome: "refused", reason: "no_session" }));`,
    '  return { statusCode: 401, headers: { "content-type": "text/plain" }, body: "Sign in required." };',
    "};",
  ].join("\n");
}

function validate(c: ConsoleConfig): void {
  if (!/^\d{12}$/.test(c.accountId)) throw new Error("accountId must be a 12-digit string");
  if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(c.region)) throw new Error(`region must look like us-east-1, got "${c.region}"`);
  if (c.modelIds.length === 0) throw new Error("modelIds must not be empty");
  for (const m of c.modelIds) {
    if (!MODEL_ARN_PATTERN.test(m)) throw new Error(`modelIds must be exact Bedrock ARNs with no wildcards, got "${m}"`);
  }
  if (!Number.isInteger(c.frontReservedConcurrency) || c.frontReservedConcurrency < 1) {
    throw new Error(`frontReservedConcurrency must be a positive integer, got ${c.frontReservedConcurrency}`);
  }
  if (c.front !== undefined) {
    const f = c.front;
    if (!Number.isSafeInteger(f.ownerId) || f.ownerId < 1) throw new Error(`front.ownerId must be a GitHub user ID, got ${f.ownerId}`);
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(f.clientId)) throw new Error(`front.clientId must be a GitHub App client ID, got "${f.clientId}"`);
    runPageUrl(f.repository); // throws unless owner/name
    if (!c.modelIds.includes(f.chatModelId)) throw new Error(`front.chatModelId must be one of modelIds, got "${f.chatModelId}"`);
    if (f.status !== undefined) {
      const st = f.status;
      runPageUrl(st.repository); // throws unless owner/name
      const checks = st.requiredChecks;
      if (checks.length === 0 || !checks.every((k) => CHECK_TYPES.includes(k)) || new Set(checks).size !== checks.length) {
        throw new Error(`front.status.requiredChecks must be distinct check types (${CHECK_TYPES.join(", ")}), got "${checks.join(",")}"`);
      }
      if (st.ref !== undefined && (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(st.ref) || st.ref.split("/").some((p) => p === "." || p === ".."))) {
        throw new Error(`front.status.ref must be a branch name, got "${st.ref}"`);
      }
    }
  }
  if (c.chatSpend !== undefined) {
    if (c.front?.status?.everyProject !== true) throw new Error("chatSpend needs front.status.everyProject: the chat spends from a project's budget");
    if (!Number.isFinite(c.chatSpend.runCapUsd) || c.chatSpend.runCapUsd <= 0) throw new Error(`chatSpend.runCapUsd must be a positive amount, got ${c.chatSpend.runCapUsd}`);
    if (!/^repo:[^*?]+:environment:factory-agents$/.test(c.chatSpend.agentSubject)) throw new Error("chatSpend.agentSubject must be the exact factory-agents subject, with no wildcard");
  }
  if (c.mailbox !== undefined) {
    if (c.chatSpend === undefined) throw new Error("mailbox needs chatSpend");
    if (!/^[^\s@]+@[^\s@]+$/.test(c.mailbox.email)) throw new Error("mailbox.email must be an email address");
  }
  if (c.pusher !== undefined) {
    if (c.front === undefined) throw new Error("pusher needs front's config: the owner and the repository");
    if (!Number.isSafeInteger(c.pusher.appId) || c.pusher.appId < 1) throw new Error(`pusher.appId must be a GitHub App ID, got ${c.pusher.appId}`);
  }
}

// pusher's code: src/console/lambda-pusher.ts and what it imports. A plain handler: front invokes it directly.
function pusherCode(): string {
  const entry = fileURLToPath(new URL("../../src/console/lambda-pusher.ts", import.meta.url));
  return bundle(entry, [
    "exports.handler = __entry().makePusherHandler({",
    "  require, env: process.env, fetch: globalThis.fetch, log: (line) => console.log(line),",
    "});",
  ].join("\n"));
}

// front's console code: src/console/lambda-front.ts and what it imports, as one CommonJS file. The Lambda runtime
// provides awslambda (response streaming) and the AWS SDK.
function frontCode(): string {
  const entry = fileURLToPath(new URL("../../src/console/lambda-front.ts", import.meta.url));
  return bundle(entry, [
    "exports.handler = __entry().makeHandler({",
    "  awslambda, require, env: process.env, fetch: globalThis.fetch, log: (line) => console.log(line),",
    "});",
  ].join("\n"));
}

const arn = (id: string) => ({ "Fn::GetAtt": [id, "Arn"] });

const lambdaTrust = {
  Version: "2012-10-17",
  Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
};

// A function writes only to its own log group; the group is created here, so the role needs no CreateLogGroup.
const writeLogs = (group: string) => ({
  Effect: "Allow",
  Action: ["logs:CreateLogStream", "logs:PutLogEvents"],
  Resource: arn(group),
});

const policy = (name: string, statements: unknown[]) => [
  { PolicyName: name, PolicyDocument: { Version: "2012-10-17", Statement: statements } },
];

/** Synthesizes the FactoryConsole stack. Throws before generating anything if the config is invalid. */
export function factoryConsole(c: ConsoleConfig): Template {
  validate(c);
  const r: Record<string, Resource> = {};

  // Secrets. The owner puts in the GitHub App's two (setup:github-app); the stack generates the signing key, so
  // no person ever sees it. None has a value in this template.
  r.GitHubAppPrivateKey = {
    Type: "AWS::SecretsManager::Secret",
    Properties: {
      Name: "factory-console/github-app-private-key",
      Description: "The GitHub App's private key. Read only by pusher. Put in by npm run setup:github-app.",
    },
  };
  r.GitHubAppClientSecret = {
    Type: "AWS::SecretsManager::Secret",
    Properties: {
      Name: "factory-console/github-app-client-secret",
      Description: "The GitHub App's client secret. Read by front to complete sign-in. Put in by npm run setup:github-app.",
    },
  };
  r.SessionSigningKey = {
    Type: "AWS::SecretsManager::Secret",
    Properties: {
      Name: "factory-console/session-signing-key",
      Description: "Signs console sessions. Generated by the stack; no person sees it.",
      GenerateSecretString: { PasswordLength: 64, ExcludePunctuation: true },
    },
  };

  // The drafts the product owner agent writes, each with the conversation that produced it (J-702).
  r.DraftsTable = {
    Type: "AWS::DynamoDB::Table",
    DeletionPolicy: "Retain",
    UpdateReplacePolicy: "Retain",
    Properties: {
      BillingMode: "PAY_PER_REQUEST",
      AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
      // Sign-in states (J-701) are kept here until they expire, so each works once.
      TimeToLiveSpecification: { AttributeName: "expires", Enabled: true },
      KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
      SSESpecification: { SSEEnabled: true },
    },
  };

  // J-181: what the chat has spent, one item per project and month. The paid runs read it with a role that can do only
  // that: the agents' own role can call models and nothing else (ADR-0012 point 2).
  if (c.chatSpend !== undefined) {
    r.ChatSpendTable = {
      Type: "AWS::DynamoDB::Table",
      DeletionPolicy: "Retain",
      UpdateReplacePolicy: "Retain",
      Properties: {
        TableName: CHAT_SPEND_TABLE,
        BillingMode: "PAY_PER_REQUEST",
        AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
        KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
        PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
        SSESpecification: { SSEEnabled: true },
      },
    };
    r.ChatSpendReaderRole = {
      Type: "AWS::IAM::Role",
      Properties: {
        RoleName: "factory-chat-spend-reader",
        MaxSessionDuration: 3600,
        AssumeRolePolicyDocument: {
          Version: "2012-10-17",
          Statement: [{
            Effect: "Allow",
            Principal: { Federated: `arn:aws:iam::${c.accountId}:oidc-provider/token.actions.githubusercontent.com` },
            Action: "sts:AssumeRoleWithWebIdentity",
            Condition: { StringEquals: { "token.actions.githubusercontent.com:sub": c.chatSpend.agentSubject, "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" } },
          }],
        },
        Policies: policy("read-chat-spend", [{ Effect: "Allow", Action: "dynamodb:GetItem", Resource: arn("ChatSpendTable") }]),
      },
    };
  }

  r.FrontLogGroup = { Type: "AWS::Logs::LogGroup", Properties: { RetentionInDays: LOG_RETENTION_DAYS } };
  r.PusherLogGroup = { Type: "AWS::Logs::LogGroup", Properties: { RetentionInDays: LOG_RETENTION_DAYS } };

  // front's row (ADR-0021): the pinned models, the drafts, its two secrets, invoking pusher, its own logs.
  r.FrontRole = {
    Type: "AWS::IAM::Role",
    Properties: {
      AssumeRolePolicyDocument: lambdaTrust,
      Policies: policy("front-row", [
        { Effect: "Allow", Action: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"], Resource: [...c.modelIds] },
        {
          Effect: "Allow",
          Action: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query", "dynamodb:UpdateItem"],
          Resource: arn("DraftsTable"),
        },
        { Effect: "Allow", Action: "lambda:InvokeFunction", Resource: arn("PusherFunction") },
        { Effect: "Allow", Action: "secretsmanager:GetSecretValue", Resource: [{ Ref: "GitHubAppClientSecret" }, { Ref: "SessionSigningKey" }] },
        ...(c.chatSpend === undefined ? [] : [{ Effect: "Allow", Action: ["dynamodb:GetItem", "dynamodb:UpdateItem"], Resource: arn("ChatSpendTable") }]),
        ...(c.mailbox === undefined ? [] : [{ Effect: "Allow", Action: "sns:Publish", Resource: { Ref: "MailboxTopic" } }]),
        writeLogs("FrontLogGroup"),
      ]),
    },
  };

  // pusher's row (ADR-0021): read the approved draft, the GitHub App's private key, the signing key, its own logs.
  // No Bedrock: pusher runs no model.
  r.PusherRole = {
    Type: "AWS::IAM::Role",
    Properties: {
      AssumeRolePolicyDocument: lambdaTrust,
      Policies: policy("pusher-row", [
        { Effect: "Allow", Action: "dynamodb:GetItem", Resource: arn("DraftsTable") },
        { Effect: "Allow", Action: "secretsmanager:GetSecretValue", Resource: [{ Ref: "GitHubAppPrivateKey" }, { Ref: "SessionSigningKey" }] },
        writeLogs("PusherLogGroup"),
      ]),
    },
  };

  r.PusherFunction = {
    Type: "AWS::Lambda::Function",
    Properties: {
      Description: "Opens the pull request for an approved outcome. No URL; invoked only by front's approval handler.",
      Runtime: RUNTIME,
      Handler: "index.handler",
      Code: { ZipFile: c.pusher === undefined ? refusingHandler("pusher") : pusherCode() },
      Role: arn("PusherRole"),
      Timeout: 30,
      MemorySize: 256,
      LoggingConfig: { LogGroup: { Ref: "PusherLogGroup" }, LogFormat: "Text" },
      ...(c.pusher === undefined || c.front === undefined ? {} : {
        Environment: {
          Variables: {
            DRAFTS_TABLE: { Ref: "DraftsTable" },
            PRIVATE_KEY_ARN: { Ref: "GitHubAppPrivateKey" },
            SIGNING_KEY_ARN: { Ref: "SessionSigningKey" },
            OWNER_ID: String(c.front.ownerId),
            GITHUB_APP_ID: String(c.pusher.appId),
            REPOSITORY: c.front.repository,
          },
        },
      }),
    },
  };

  r.FrontFunction = {
    Type: "AWS::Lambda::Function",
    Properties: {
      Description: "The console's one public address: page, sign-in and chat.",
      Runtime: RUNTIME,
      Handler: "index.handler",
      Code: { ZipFile: c.front === undefined ? refusingHandler("front") : frontCode() },
      Role: arn("FrontRole"),
      Timeout: 60,
      MemorySize: 512,
      ReservedConcurrentExecutions: c.frontReservedConcurrency,
      LoggingConfig: { LogGroup: { Ref: "FrontLogGroup" }, LogFormat: "Text" },
      Environment: {
        Variables: {
          DRAFTS_TABLE: { Ref: "DraftsTable" },
          PUSHER_FUNCTION: { Ref: "PusherFunction" },
          CLIENT_SECRET_ARN: { Ref: "GitHubAppClientSecret" },
          SIGNING_KEY_ARN: { Ref: "SessionSigningKey" },
          ...(c.front === undefined
            ? {}
            : {
                OWNER_ID: String(c.front.ownerId),
                GITHUB_CLIENT_ID: c.front.clientId,
                REPOSITORY: c.front.repository,
                MODEL_ID: c.front.chatModelId,
                ...(c.front.status === undefined ? {} : {
                  STATUS_REPOSITORY: c.front.status.repository,
                  REQUIRED_CHECKS: c.front.status.requiredChecks.join(","),
                  ...(c.front.status.ref === undefined ? {} : { STATUS_REF: c.front.status.ref }),
                  ...(c.front.status.everyProject === true ? { EVERY_PROJECT: "1" } : {}),
                }),
                ...(c.chatSpend === undefined ? {} : { CHAT_SPEND_TABLE: { Ref: "ChatSpendTable" }, RUN_CAP_USD: String(c.chatSpend.runCapUsd) }),
                ...(c.mailbox === undefined ? {} : { MAILBOX_TOPIC_ARN: { Ref: "MailboxTopic" } }),
              }),
        },
      },
    },
  };

  // The one public address. Sign-in is checked by the function itself (J-701), so the URL is open to the
  // internet and every request without a valid session is refused. No CORS rule: browsers then allow only
  // requests from the URL's own origin, where the page is served.
  r.FrontUrl = {
    Type: "AWS::Lambda::Url",
    // Replies stream to the browser as the model writes them (J-702).
    Properties: { AuthType: "NONE", TargetFunctionArn: arn("FrontFunction"), InvokeMode: "RESPONSE_STREAM" },
  };
  r.FrontUrlPermission = {
    Type: "AWS::Lambda::Permission",
    Properties: {
      Action: "lambda:InvokeFunctionUrl",
      FunctionName: { Ref: "FrontFunction" },
      Principal: "*",
      FunctionUrlAuthType: "NONE",
    },
  };
  r.FrontUrlInvokePermission = {
    Type: "AWS::Lambda::Permission",
    Properties: {
      Action: "lambda:InvokeFunction",
      FunctionName: { Ref: "FrontFunction" },
      Principal: "*",
      InvokedViaFunctionUrl: true,
    },
  };

  // J-179: every half hour front looks at what waits for the owner and sends one email for each new entry.
  if (c.mailbox !== undefined) {
    r.MailboxTopic = { Type: "AWS::SNS::Topic", Properties: { DisplayName: "factory-mailbox" } };
    r.MailboxSubscription = { Type: "AWS::SNS::Subscription", Properties: { Protocol: "email", Endpoint: c.mailbox.email, TopicArn: { Ref: "MailboxTopic" } } };
    r.MailboxSchedule = {
      Type: "AWS::Events::Rule",
      Properties: {
        ScheduleExpression: "rate(30 minutes)",
        Targets: [{ Id: "front", Arn: arn("FrontFunction"), Input: { "Fn::Sub": '{"tellOwner":"${FrontUrl.FunctionUrl}"}' } }],
      },
    };
    r.MailboxSchedulePermission = {
      Type: "AWS::Lambda::Permission",
      Properties: { Action: "lambda:InvokeFunction", FunctionName: { Ref: "FrontFunction" }, Principal: "events.amazonaws.com", SourceArn: arn("MailboxSchedule") },
    };
  }

  return {
    AWSTemplateFormatVersion: "2010-09-09",
    Description: "Factory console: one front door and a pull-request function (ADR-0021). Generated by infra/stacks/factory-console.ts.",
    Resources: r,
    Outputs: {
      ConsoleUrl: { Description: "The console's address", Value: { "Fn::GetAtt": ["FrontUrl", "FunctionUrl"] } },
    },
  };
}
