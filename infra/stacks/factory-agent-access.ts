// J-306: the agent access stack (PRD-003, ADR-0012, ADR-0015, ADR-0019).
// Plain TypeScript, no packages: returns a CloudFormation template as a plain object. Deployed by the owner (ADR-0021).
// Tests: tests/J-306/agent-access.test.ts.

export interface AccessConfig {
  region: string;
  accountId: string;
  alertEmail: string;
  monthlyBudgetUsd: number;
  /** The exact subject GitHub sends for the factory-agents environment (from preflight). */
  subject: string;
  /** Pinned Bedrock model or inference-profile ARNs the agents may call. */
  modelIds: string[];
}

export interface Resource {
  Type: string;
  Properties: Record<string, any>;
  DependsOn?: string[];
}

export interface Template {
  AWSTemplateFormatVersion: string;
  Description: string;
  Resources: Record<string, Resource>;
}

// GitHub's OIDC identity provider certificate thumbprint, as published in GitHub's documentation.
const GITHUB_OIDC_THUMBPRINT = "6938fd4d98bab03faadb97b34396831e3780aea1";
const LOG_RETENTION_DAYS = 90;
const SUBJECT_PATTERN = /^repo:[A-Za-z0-9-]+@\d+\/[A-Za-z0-9._-]+@\d+:environment:factory-agents$/;
const MODEL_ARN_PATTERN = /^arn:aws:bedrock:[a-z0-9-]*:(\d{12})?:(inference-profile|foundation-model)\/[A-Za-z0-9._:-]+$/;

function validate(c: AccessConfig): void {
  if (!/^\d{12}$/.test(c.accountId)) throw new Error("accountId must be a 12-digit string");
  if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(c.region)) throw new Error(`region must look like us-east-1, got "${c.region}"`);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.alertEmail)) throw new Error("alertEmail must be an email address");
  if (!Number.isFinite(c.monthlyBudgetUsd) || c.monthlyBudgetUsd <= 0) throw new Error("monthlyBudgetUsd must be a positive number");
  if (!SUBJECT_PATTERN.test(c.subject)) throw new Error(`subject must be the exact factory-agents subject with no wildcards, got "${c.subject}"`);
  if (c.modelIds.length === 0) throw new Error("modelIds must not be empty");
  for (const m of c.modelIds) {
    if (!MODEL_ARN_PATTERN.test(m)) throw new Error(`modelIds must be exact Bedrock ARNs with no wildcards, got "${m}"`);
  }
}

/** J-177: the service AWS bills a model as, which is not "Amazon Bedrock" but one of its own, by the model's name. */
function billedAs(modelId: string): string {
  const m = /anthropic\.claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?![0-9])/.exec(modelId);
  if (m === null) throw new Error(`the service AWS bills "${modelId}" as is not known, so the spend alert would miss it`);
  return `Claude ${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] === undefined ? "" : `.${m[3]}`} (Amazon Bedrock Edition)`;
}

/** Synthesizes the FactoryAgentAccess stack. Throws before generating anything if the config is invalid. */
export function factoryAgentAccess(c: AccessConfig): Template {
  validate(c);
  const r: Record<string, Resource> = {};

  // Identity: GitHub's OIDC provider, and one role the factory's agent jobs assume (ADR-0012).
  r.GitHubOidcProvider = {
    Type: "AWS::IAM::OIDCProvider",
    Properties: {
      Url: "https://token.actions.githubusercontent.com",
      ClientIdList: ["sts.amazonaws.com"],
      ThumbprintList: [GITHUB_OIDC_THUMBPRINT],
    },
  };
  r.AgentRole = {
    Type: "AWS::IAM::Role",
    Properties: {
      RoleName: "factory-agents-bedrock",
      MaxSessionDuration: 3600,
      AssumeRolePolicyDocument: {
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Principal: { Federated: { "Fn::GetAtt": ["GitHubOidcProvider", "Arn"] } },
            Action: "sts:AssumeRoleWithWebIdentity",
            Condition: {
              StringEquals: {
                "token.actions.githubusercontent.com:sub": c.subject,
                "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
              },
            },
          },
        ],
      },
      Policies: [
        {
          PolicyName: "InvokePinnedModelsOnly",
          PolicyDocument: {
            Version: "2012-10-17",
            Statement: [
              {
                Effect: "Allow",
                Action: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
                Resource: [...c.modelIds],
              },
            ],
          },
        },
      ],
    },
  };

  // Spend: one monthly Bedrock budget, emailed to the owner (ADR-0012 rule 7).
  r.BedrockBudget = {
    Type: "AWS::Budgets::Budget",
    Properties: {
      Budget: {
        BudgetName: "factory-bedrock-monthly",
        BudgetType: "COST",
        TimeUnit: "MONTHLY",
        BudgetLimit: { Amount: String(c.monthlyBudgetUsd), Unit: "USD" },
        CostFilters: { Service: ["Amazon Bedrock", ...new Set(c.modelIds.map(billedAs))] },
        CostTypes: { IncludeCredit: false, IncludeRefund: false },
      },
      NotificationsWithSubscribers: [
        {
          Notification: {
            NotificationType: "ACTUAL",
            ComparisonOperator: "GREATER_THAN",
            Threshold: 100,
            ThresholdType: "PERCENTAGE",
          },
          Subscribers: [{ SubscriptionType: "EMAIL", Address: c.alertEmail }],
        },
      ],
    },
  };

  // Logs: CloudTrail management events into CloudWatch Logs, with a retention period (ADR-0015 rule 1).
  r.TrailLogGroup = {
    Type: "AWS::Logs::LogGroup",
    Properties: { LogGroupName: "factory-cloudtrail", RetentionInDays: LOG_RETENTION_DAYS },
  };
  r.TrailDeliveryRole = {
    Type: "AWS::IAM::Role",
    Properties: {
      AssumeRolePolicyDocument: {
        Version: "2012-10-17",
        Statement: [{ Effect: "Allow", Principal: { Service: "cloudtrail.amazonaws.com" }, Action: "sts:AssumeRole" }],
      },
      Policies: [
        {
          PolicyName: "WriteTrailLogs",
          PolicyDocument: {
            Version: "2012-10-17",
            Statement: [
              {
                Effect: "Allow",
                Action: ["logs:CreateLogStream", "logs:PutLogEvents"],
                Resource: { "Fn::GetAtt": ["TrailLogGroup", "Arn"] },
              },
            ],
          },
        },
      ],
    },
  };
  r.TrailBucket = {
    Type: "AWS::S3::Bucket",
    Properties: {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    },
  };
  r.TrailBucketPolicy = {
    Type: "AWS::S3::BucketPolicy",
    Properties: {
      Bucket: { Ref: "TrailBucket" },
      PolicyDocument: {
        Version: "2012-10-17",
        Statement: [
          {
            Sid: "CloudTrailAclCheck",
            Effect: "Allow",
            Principal: { Service: "cloudtrail.amazonaws.com" },
            Action: "s3:GetBucketAcl",
            Resource: { "Fn::GetAtt": ["TrailBucket", "Arn"] },
          },
          {
            Sid: "CloudTrailWrite",
            Effect: "Allow",
            Principal: { Service: "cloudtrail.amazonaws.com" },
            Action: "s3:PutObject",
            Resource: { "Fn::Sub": `\${TrailBucket.Arn}/AWSLogs/${c.accountId}/*` },
            Condition: { StringEquals: { "s3:x-amz-acl": "bucket-owner-full-control" } },
          },
        ],
      },
    },
  };
  r.FactoryTrail = {
    Type: "AWS::CloudTrail::Trail",
    DependsOn: ["TrailBucketPolicy"],
    Properties: {
      IsLogging: true,
      IsMultiRegionTrail: false,
      IncludeGlobalServiceEvents: true,
      S3BucketName: { Ref: "TrailBucket" },
      CloudWatchLogsLogGroupArn: { "Fn::GetAtt": ["TrailLogGroup", "Arn"] },
      CloudWatchLogsRoleArn: { "Fn::GetAtt": ["TrailDeliveryRole", "Arn"] },
    },
  };

  // Alerts: one topic, emailed to the owner; a metric filter and alarm for each kind of failure (ADR-0015 rule 2).
  r.AlertTopic = { Type: "AWS::SNS::Topic", Properties: { DisplayName: "factory-auth-failures" } };
  r.AlertSubscription = {
    Type: "AWS::SNS::Subscription",
    Properties: { Protocol: "email", Endpoint: c.alertEmail, TopicArn: { Ref: "AlertTopic" } },
  };
  r.RoleAssumeFailureFilter = {
    Type: "AWS::Logs::MetricFilter",
    Properties: {
      LogGroupName: { Ref: "TrailLogGroup" },
      FilterPattern: '{ ($.eventName = "AssumeRoleWithWebIdentity") && ($.errorCode = "*") }',
      MetricTransformations: [{ MetricName: "AssumeRoleFailures", MetricNamespace: "Factory/Auth", MetricValue: "1" }],
    },
  };
  r.BedrockAccessFailureFilter = {
    Type: "AWS::Logs::MetricFilter",
    Properties: {
      LogGroupName: { Ref: "TrailLogGroup" },
      FilterPattern:
        '{ ($.eventSource = "bedrock.amazonaws.com") && ($.errorCode = "*") && (($.eventName = "InvokeModel") || ($.eventName = "InvokeModelWithResponseStream")) }',
      MetricTransformations: [{ MetricName: "BedrockAccessFailures", MetricNamespace: "Factory/Auth", MetricValue: "1" }],
    },
  };
  for (const [id, metric] of [
    ["AssumeRoleFailureAlarm", "AssumeRoleFailures"],
    ["BedrockAccessFailureAlarm", "BedrockAccessFailures"],
  ] as const) {
    r[id] = {
      Type: "AWS::CloudWatch::Alarm",
      Properties: {
        AlarmDescription: `Factory auth failure: ${metric}. See the saved query "factory-auth-failures" in CloudWatch Logs Insights.`,
        Namespace: "Factory/Auth",
        MetricName: metric,
        Statistic: "Sum",
        Period: 300,
        EvaluationPeriods: 1,
        Threshold: 1,
        ComparisonOperator: "GreaterThanOrEqualToThreshold",
        TreatMissingData: "notBreaching",
        AlarmActions: [{ Ref: "AlertTopic" }],
      },
    };
  }

  // The saved query that explains each failure: error code, role, model, and the subject GitHub sent.
  r.FailureQuery = {
    Type: "AWS::Logs::QueryDefinition",
    Properties: {
      Name: "factory-auth-failures",
      LogGroupNames: [{ Ref: "TrailLogGroup" }],
      QueryString: [
        // A refused AssumeRoleWithWebIdentity has no requestParameters: CloudTrail puts the role in resources[0].ARN and
        // the token's subject in userIdentity.userName (seen 2026-12-18). A successful one carries them in
        // requestParameters.roleArn and responseElements.subjectFromWebIdentityToken, so the query shows both.
        "fields @timestamp, eventName, errorCode, errorMessage,",
        "  requestParameters.roleArn, resources.0.ARN, requestParameters.modelId,",
        "  userIdentity.userName, responseElements.subjectFromWebIdentityToken",
        '| filter eventName in ["AssumeRoleWithWebIdentity", "InvokeModel", "InvokeModelWithResponseStream"] and ispresent(errorCode)',
        "| sort @timestamp desc",
        "| limit 100",
      ].join("\n"),
    },
  };

  return {
    AWSTemplateFormatVersion: "2010-09-09",
    Description: "Minimum viable factory: agent access to Bedrock through GitHub OIDC (J-306).",
    Resources: r,
  };
}
