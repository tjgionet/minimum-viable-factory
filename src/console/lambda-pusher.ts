// pusher's Lambda entry: connects pusherApp to the Lambda runtime's AWS SDK and to GitHub (ADR-0011: no packages).
// front's approval handler invokes it directly; it has no URL. Tests: tests/J-703/approve.test.ts, which load the
// bundle the stack deploys.
import { pusherApp } from "./pusher.ts";
import { githubAppClient } from "./github-write.ts";

export interface PusherRuntime {
  require(name: string): any;
  env: Record<string, string | undefined>;
  fetch: (url: string, init?: any) => Promise<Response>;
  log(line: string): void;
}

function need(env: PusherRuntime["env"], name: string): string {
  const v = env[name];
  if (v === undefined || v === "") throw new Error(`pusher is missing ${name}`);
  return v;
}

export function makePusherHandler(rt: PusherRuntime) {
  const env = rt.env;
  const table = need(env, "DRAFTS_TABLE");
  const repository = need(env, "REPOSITORY");
  const appId = Number(need(env, "GITHUB_APP_ID"));
  const sm = rt.require("@aws-sdk/client-secrets-manager");
  const ddb = rt.require("@aws-sdk/client-dynamodb");
  const secrets = new sm.SecretsManagerClient({});
  const db = new ddb.DynamoDBClient({});

  // Read once per container, kept in memory, never logged.
  const cache = new Map<string, Promise<string>>();
  const secret = (arn: string): Promise<string> => {
    const cached = cache.get(arn);
    if (cached !== undefined) return cached;
    const p: Promise<string> = secrets.send(new sm.GetSecretValueCommand({ SecretId: arn })).then((out: { SecretString?: unknown }) => {
      if (typeof out.SecretString !== "string" || out.SecretString === "") throw new Error("a console secret is empty");
      return out.SecretString;
    });
    p.catch(() => cache.delete(arn));
    cache.set(arn, p);
    return p;
  };

  // The private key is read only once a request has passed the session check and its own checks.
  const github = async () => githubAppClient({ fetch: rt.fetch, appId, privateKey: await secret(need(env, "PRIVATE_KEY_ARN")), repository, now: () => new Date() });

  const handle = pusherApp({
    signingKey: () => secret(need(env, "SIGNING_KEY_ARN")),
    ownerId: Number(need(env, "OWNER_ID")),
    repository,
    drafts: {
      async get(id: string): Promise<{ id: string; path?: string; content?: string } | undefined> {
        const out = await db.send(new ddb.GetItemCommand({ TableName: table, Key: { id: { S: id } }, ConsistentRead: true }));
        const doc = out.Item?.doc?.S;
        return typeof doc === "string" ? JSON.parse(doc) : undefined;
      },
    },
    github,
    projects: github,
    mapped: true,
    promised: true,
    now: () => new Date(),
    log: rt.log,
  });
  return (event: unknown) => handle(event);
}
