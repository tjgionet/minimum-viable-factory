// J-102: the FactoryGate stack (ADR-0022 point 6, ADR-0012, ADR-0015, ADR-0021).
// Holds the gate GitHub App's private key. Only the gate's role reads it, and only a gate job on main in the
// factory-gate environment can assume that role, through the GitHub OIDC provider FactoryAgentAccess creates.
// Nothing secret is in GitHub. Plain TypeScript, no packages. Tests: tests/J-102/gate-app.test.ts.
import type { Resource, Template } from "./factory-agent-access.ts";

export const GATE_SECRET_ID = "factory-gate/github-app-private-key";
export const GATE_ROLE_NAME = "factory-gate";
export const GATE_ENVIRONMENT = "factory-gate";

export interface GateConfig {
  region: string;
  accountId: string;
  /** The exact subject GitHub sends for the factory-gate environment (gateSubject). */
  subject: string;
}

const SUBJECT = (environment: string) =>
  new RegExp(`^(repo:[A-Za-z0-9-]+@\\d+/[A-Za-z0-9._-]+@\\d+):environment:${environment}$`);

/** The factory-gate subject for the repository whose factory-agents subject preflight wrote (infra/out/subject.json). */
export function gateSubject(agentsSubject: string): string {
  const m = SUBJECT("factory-agents").exec(agentsSubject);
  if (!m) throw new Error(`not the exact factory-agents subject preflight writes: "${agentsSubject}"`);
  return `${m[1]}:environment:${GATE_ENVIRONMENT}`;
}

function validate(c: GateConfig): void {
  if (!/^\d{12}$/.test(c.accountId)) throw new Error("accountId must be a 12-digit string");
  if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(c.region)) throw new Error(`region must look like us-east-1, got "${c.region}"`);
  if (!SUBJECT(GATE_ENVIRONMENT).test(c.subject)) {
    throw new Error(`subject must be the exact factory-gate subject with no wildcards, got "${c.subject}"`);
  }
}

/** Synthesizes the FactoryGate stack. Throws before generating anything if the config is invalid. */
export function factoryGate(c: GateConfig): Template {
  validate(c);
  const roleArn = `arn:aws:iam::${c.accountId}:role/${GATE_ROLE_NAME}`;
  const r: Record<string, Resource> = {};

  r.GateAppPrivateKey = {
    Type: "AWS::SecretsManager::Secret",
    Properties: {
      Name: GATE_SECRET_ID,
      Description: "The gate GitHub App's private key. Read only by the gate's role. Put in by npm run setup:gate-app.",
    },
  };
  // Readable by the gate's role and no one else, whatever their own IAM policies allow. Writing is not refused,
  // so setup:gate-app can put a new key in.
  r.GateAppPrivateKeyPolicy = {
    Type: "AWS::SecretsManager::ResourcePolicy",
    Properties: {
      SecretId: { Ref: "GateAppPrivateKey" },
      BlockPublicPolicy: true,
      ResourcePolicy: {
        Version: "2012-10-17",
        Statement: [{
          Sid: "OnlyTheGateReads",
          Effect: "Deny",
          Principal: "*",
          Action: "secretsmanager:GetSecretValue",
          Resource: "*",
          Condition: { ArnNotEquals: { "aws:PrincipalArn": roleArn } },
        }],
      },
    },
  };

  r.GateRole = {
    Type: "AWS::IAM::Role",
    Properties: {
      RoleName: GATE_ROLE_NAME,
      MaxSessionDuration: 3600,
      AssumeRolePolicyDocument: {
        Version: "2012-10-17",
        Statement: [{
          Effect: "Allow",
          Principal: { Federated: `arn:aws:iam::${c.accountId}:oidc-provider/token.actions.githubusercontent.com` },
          Action: "sts:AssumeRoleWithWebIdentity",
          Condition: {
            StringEquals: {
              "token.actions.githubusercontent.com:sub": c.subject,
              "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
            },
          },
        }],
      },
      Policies: [{
        PolicyName: "ReadTheGateKeyOnly",
        PolicyDocument: {
          Version: "2012-10-17",
          Statement: [{ Effect: "Allow", Action: "secretsmanager:GetSecretValue", Resource: { Ref: "GateAppPrivateKey" } }],
        },
      }],
    },
  };

  return {
    AWSTemplateFormatVersion: "2010-09-09",
    Description: "Minimum viable factory: the gate GitHub App's key, readable only by the gate (J-102, ADR-0022).",
    Resources: r,
  };
}
