// front's Lambda entry: connects frontApp to the AWS SDK and the streaming API that the Lambda runtime provides
// (ADR-0011: no packages of our own). The runtime's pieces are passed in, so the bundle's tests can fake them.
// Tests: tests/J-702/package.test.ts, tests/J-705/github-source.test.ts and tests/J-706/github-source.test.ts, which
// load the bundle the stack deploys.
import { randomUUID } from "node:crypto";
import { frontApp, type FrontDeps } from "./front.ts";
import { CHECK_TYPES, githubStatusSource } from "./status.ts";
import { githubResultSource } from "./result.ts";
import { githubProjects } from "./projects.ts";
import { projectSteps } from "../run/project-steps.ts";
import type { CheckType } from "../store/graph-store.ts";
import { bedrockModel } from "./chat.ts";
import { githubApi } from "./github-app.ts";
import { STATE_TTL_SECONDS } from "./session.ts";
import { DAILY_CAPS, type Meter } from "./spend.ts";
import { chatLedger } from "./chat-ledger.ts";
import type { ChatBudget } from "./chat-budget.ts";
import { unrecordedRunsUsd } from "../run/chat-spend.ts";
import { replayState } from "../store/records.ts";
import { githubConstraints } from "./constraints.ts";
import { githubRules, readMailbox, tellOwner, type Mailbox, type Told } from "./mailbox.ts";

export interface Runtime {
  awslambda: any;
  require(name: string): any;
  env: Record<string, string | undefined>;
  fetch: (url: string, init?: any) => Promise<Response>;
  log(line: string): void;
}

const STATE_PREFIX = "signin-state#";

function need(env: Runtime["env"], name: string): string {
  const v = env[name];
  if (v === undefined || v === "") throw new Error(`front is missing ${name}`);
  return v;
}

export function makeHandler(rt: Runtime) {
  const env = rt.env;
  const table = need(env, "DRAFTS_TABLE");
  const config = {
    ownerId: Number(need(env, "OWNER_ID")),
    clientId: need(env, "GITHUB_CLIENT_ID"),
    repository: need(env, "REPOSITORY"),
    modelId: need(env, "MODEL_ID"),
  };
  const sm = rt.require("@aws-sdk/client-secrets-manager");
  const ddb = rt.require("@aws-sdk/client-dynamodb");
  const br = rt.require("@aws-sdk/client-bedrock-runtime");
  const secretsClient = new sm.SecretsManagerClient({});
  const db = new ddb.DynamoDBClient({});
  const bedrock = new br.BedrockRuntimeClient({});

  // The secrets are read once per container and kept in memory, never logged.
  let secrets: Promise<{ signingKey: string; clientSecret: string }> | undefined;
  const read = async (arn: string) => {
    const out = await secretsClient.send(new sm.GetSecretValueCommand({ SecretId: arn }));
    if (typeof out.SecretString !== "string" || out.SecretString === "") throw new Error("a console secret is empty");
    return out.SecretString as string;
  };
  const loadSecrets = () =>
    (secrets ??= Promise.all([read(need(env, "SIGNING_KEY_ARN")), read(need(env, "CLIENT_SECRET_ARN"))])
      .then(([signingKey, clientSecret]) => ({ signingKey, clientSecret }))
      .catch((e) => { secrets = undefined; throw e; }));

  // Drafts are one item each: the ID, and the draft as JSON.
  const drafts = {
    async get(id: string) {
      const out = await db.send(new ddb.GetItemCommand({ TableName: table, Key: { id: { S: id } }, ConsistentRead: true }));
      const doc = out.Item?.doc?.S;
      return typeof doc === "string" ? JSON.parse(doc) : undefined;
    },
    async put(draft: { id: string }) {
      await db.send(new ddb.PutItemCommand({ TableName: table, Item: { id: { S: draft.id }, doc: { S: JSON.stringify(draft) } } }));
    },
  };

  // A sign-in state is used once: the first conditional write succeeds, any later one fails.
  const states = {
    async consume(state: string) {
      try {
        await db.send(new ddb.PutItemCommand({
          TableName: table,
          Item: { id: { S: STATE_PREFIX + state }, expires: { N: String(Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS) } },
          ConditionExpression: "attribute_not_exists(id)",
        }));
        return true;
      } catch (e) {
        if ((e as { name?: unknown } | null)?.name === "ConditionalCheckFailedException") return false;
        throw e;
      }
    },
  };

  // The day's spend, one item per UTC day in the drafts table. A call is reserved by one conditional, atomic add,
  // so two requests at once cannot both pass the cap; its tokens are added after it (J-707).
  const SPEND_PREFIX = "spend#";
  const names = { "#calls": "calls", "#tokens": "tokens", "#expires": "expires" };
  const keep = () => ({ N: String(Math.floor(Date.now() / 1000) + 3 * 24 * 3600) });
  const meter: Meter = {
    async canSpend(day) {
      const out = await db.send(new ddb.GetItemCommand({ TableName: table, Key: { id: { S: SPEND_PREFIX + day } }, ConsistentRead: true }));
      const calls = Number(out.Item?.calls?.N ?? 0);
      const tokens = Number(out.Item?.tokens?.N ?? 0);
      return calls < DAILY_CAPS.calls && tokens < DAILY_CAPS.tokens;
    },
    async reserve(day) {
      try {
        await db.send(new ddb.UpdateItemCommand({
          TableName: table,
          Key: { id: { S: SPEND_PREFIX + day } },
          UpdateExpression: "ADD #calls :one SET #expires = :expires",
          ConditionExpression: "(attribute_not_exists(#calls) OR #calls < :calls) AND (attribute_not_exists(#tokens) OR #tokens < :tokens)",
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: { ":one": { N: "1" }, ":calls": { N: String(DAILY_CAPS.calls) }, ":tokens": { N: String(DAILY_CAPS.tokens) }, ":expires": keep() },
        }));
        return true;
      } catch (e) {
        if ((e as { name?: unknown } | null)?.name === "ConditionalCheckFailedException") return false;
        throw e;
      }
    },
    async record(day, tokens) {
      await db.send(new ddb.UpdateItemCommand({
        TableName: table,
        Key: { id: { S: SPEND_PREFIX + day } },
        UpdateExpression: "ADD #tokens :n SET #expires = :expires",
        ExpressionAttributeNames: { "#tokens": "tokens", "#expires": "expires" },
        ExpressionAttributeValues: { ":n": { N: String(Math.max(0, Math.floor(tokens))) }, ":expires": keep() },
      }));
    },
  };

  // Approval: front invokes pusher and returns its answer (J-703). The Lambda client is loaded on first use.
  let lambda: { client: any; Invoke: any } | undefined;
  const invokePusher = env["PUSHER_FUNCTION"] === undefined ? undefined : async (request: object) => {
    if (lambda === undefined) {
      const m = rt.require("@aws-sdk/client-lambda");
      lambda = { client: new m.LambdaClient({}), Invoke: m.InvokeCommand };
    }
    const out = await lambda.client.send(new lambda.Invoke({
      FunctionName: env["PUSHER_FUNCTION"], InvocationType: "RequestResponse", Payload: new TextEncoder().encode(JSON.stringify(request)),
    }));
    if (out.FunctionError) throw new Error(`pusher failed: ${out.FunctionError}`);
    return JSON.parse(new TextDecoder().decode(out.Payload));
  };

  const approve: FrontDeps["approve"] = invokePusher;
  const startProject: FrontDeps["startProject"] = invokePusher; // J-180

  // The status (J-705): a public product repository's records, read with the runtime's fetch and no credential.
  // Set up only when the repository and the required check types are both configured and valid.
  // The results (J-706) come with the status: the product's graph from the same repository, its outcomes from this one.
  let status: FrontDeps["status"];
  let results: FrontDeps["results"];
  let projects: FrontDeps["projects"]; // J-178
  const statusRepository = env["STATUS_REPOSITORY"];
  const requiredChecks = (env["REQUIRED_CHECKS"] ?? "").split(",").map((c) => c.trim()).filter((c) => c !== "");
  if (statusRepository !== undefined && statusRepository !== "" && requiredChecks.length > 0) {
    try {
      if (!requiredChecks.every((c) => (CHECK_TYPES as readonly string[]).includes(c))) throw new Error("REQUIRED_CHECKS names an unknown check type");
      const ref = env["STATUS_REF"];
      const source = githubStatusSource({ fetch: rt.fetch, repository: statusRepository, ...(ref === undefined || ref === "" ? {} : { ref }) });
      status = { source, repository: statusRepository, requiredChecks: requiredChecks as CheckType[] };
      results = { source: githubResultSource({ fetch: rt.fetch, repository: statusRepository, factoryRepository: config.repository }) };
      if (env["EVERY_PROJECT"] === "1") projects = {
        ...githubProjects({ fetch: rt.fetch, factoryRepository: config.repository }),
        steps: (repository) => projectSteps({ fetch: rt.fetch, repository }),
        open: (repository) => ({
          status: githubStatusSource({ fetch: rt.fetch, repository, ...(ref === undefined || ref === "" ? {} : { ref }) }),
          results: githubResultSource({ fetch: rt.fetch, repository, factoryRepository: config.repository }),
        }),
      };
    } catch (e) {
      rt.log(JSON.stringify({ fn: "front", outcome: "error", reason: "status_config", error: e instanceof Error ? e.message : "unknown" }));
    }
  }

  // J-181 (ADR-0048 point 5): the chat spends from its project's month. The factory's repository is public, so which paid
  // runs are under way is read without a credential.
  let budget: ChatBudget | undefined;
  if (env["CHAT_SPEND_TABLE"] !== undefined && projects !== undefined) {
    const p = projects;
    const capUsd = Number(need(env, "RUN_CAP_USD"));
    budget = {
      ledger: chatLedger({ ddb, db, table: env["CHAT_SPEND_TABLE"] }),
      budgets: () => p.budgets(),
      async runs(project) {
        const source = p.open(project).status;
        return (await replayState(async (f) => (f === "runs.jsonl" ? source.stateFile(f) : undefined))).listRuns();
      },
      async unrecordedUsd(now) {
        const res = await rt.fetch(`https://api.github.com/repos/${config.repository}/actions/runs?event=workflow_dispatch&per_page=100`, { method: "GET", headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
        if (!res.ok) throw new Error(`GitHub answered ${res.status} for the runs`);
        return unrecordedRunsUsd(((await res.json()) as { workflow_runs?: unknown }).workflow_runs, capUsd, now);
      },
    };
  }

  // J-179 (ADR-0049): what waits for the owner, in every project.
  let mailbox: ((now: Date) => Promise<Mailbox>) | undefined;
  if (env["MAILBOX_TOPIC_ARN"] !== undefined && projects !== undefined) {
    const source = {
      ...projects, rules: githubRules({ fetch: rt.fetch, factoryRepository: config.repository }), runCapUsd: Number(need(env, "RUN_CAP_USD")),
      ...(budget === undefined ? {} : { chat: budget.ledger }),
      failed: (e: unknown) => rt.log(JSON.stringify({ fn: "front", outcome: "error", reason: "mailbox_project_failed", error: e instanceof Error ? e.name : "unknown" })),
    };
    mailbox = (now) => readMailbox(source, now);
  }

  // What the owner has been told of: one item, replaced only by whoever read its latest version.
  const TOLD = "mailbox#told";
  const told: Told = {
    async read() {
      const item = (await db.send(new ddb.GetItemCommand({ TableName: table, Key: { id: { S: TOLD } }, ConsistentRead: true }))).Item;
      return { keys: item?.keys?.S === undefined ? [] : JSON.parse(item.keys.S), version: Number(item?.version?.N ?? 0) };
    },
    async write(keys, version) {
      try {
        await db.send(new ddb.PutItemCommand({
          TableName: table, Item: { id: { S: TOLD }, keys: { S: JSON.stringify(keys) }, version: { N: String(version + 1) } },
          ConditionExpression: "attribute_not_exists(id) OR #version = :version", ExpressionAttributeNames: { "#version": "version" }, ExpressionAttributeValues: { ":version": { N: String(version) } },
        }));
        return true;
      } catch (e) {
        if ((e as { name?: unknown } | null)?.name === "ConditionalCheckFailedException") return false;
        throw e;
      }
    },
  };
  const tell = async (url: string) => {
    if (mailbox === undefined) return;
    const sns = rt.require("@aws-sdk/client-sns");
    const client = new sns.SNSClient({});
    await tellOwner({
      mailbox: await mailbox(new Date()), told, url, log: rt.log,
      send: async (Subject, Message) => { await client.send(new sns.PublishCommand({ TopicArn: env["MAILBOX_TOPIC_ARN"], Subject, Message })); },
    });
  };

  const handle = frontApp({
    constraints: githubConstraints({ fetch: rt.fetch, factoryRepository: config.repository }),
    ...(mailbox === undefined ? {} : { mailbox }),
    ...(invokePusher === undefined ? {} : { answer: invokePusher }),
    ...(budget === undefined ? {} : { budget }),
    ...(approve === undefined ? {} : { approve }),
    ...(startProject === undefined ? {} : { startProject }),
    ...(status === undefined ? {} : { status }),
    ...(results === undefined ? {} : { results }),
    ...(projects === undefined ? {} : { projects }),
    meter,
    config,
    secrets: loadSecrets,
    drafts,
    states,
    model: bedrockModel((input) => bedrock.send(new br.ConverseStreamCommand(input))),
    github: (clientSecret) => githubApi({ fetch: rt.fetch, clientId: config.clientId, clientSecret }),
    now: () => new Date(),
    newId: () => randomUUID(),
    log: rt.log,
  });

  return rt.awslambda.streamifyResponse(async (event: any, responseStream: any) => {
    // J-179: the stack's own schedule asks front to tell the owner. A request from the internet always has a
    // requestContext, which the function URL sets, and only the schedule may invoke front any other way.
    if (event?.requestContext === undefined && typeof event?.tellOwner === "string") {
      await tell(event.tellOwner);
      responseStream.write("\n");
      return responseStream.end();
    }
    await handle(event, (head) => {
      const prelude: Record<string, unknown> = { statusCode: head.statusCode, headers: head.headers };
      if (head.cookies !== undefined) prelude.cookies = head.cookies;
      const stream = rt.awslambda.HttpResponseStream.from(responseStream, prelude);
      // Lambda sends the status and headers only with the first piece of body, so a response with none (a
      // redirect) would reach the browser as an empty 200. Such a response gets a one-line body.
      let wrote = false;
      return {
        write: (chunk: string) => {
          if (chunk === "") return;
          wrote = true;
          stream.write(chunk);
        },
        end: () => {
          if (!wrote) stream.write(head.statusCode >= 300 && head.statusCode < 400 ? "Redirecting.\n" : "\n");
          stream.end();
        },
      };
    });
  });
}
