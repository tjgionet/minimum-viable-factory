// npm run infra:deploy -- FactoryAgentAccess --email you@example.com --monthly-budget-usd 50 --model-id <arn> [--region us-east-1] [--apply]
// npm run infra:deploy -- FactoryConsole --model-id <arn> --front-reserved-concurrency <n> [--skip-reserved-concurrency]
//   [--owner-id <github user id> --github-client-id <id> --repository <owner/name> --chat-model-id <arn> [--github-app-id <id>]] [--region us-east-1] [--apply]
//   [--status-repository <owner/name> --required-checks <type,type> [--status-ref <branch>] [--every-project --run-cap-usd <n> [--email <address>]]]
// Without the four front flags, front refuses every request (as J-700 deployed it); with them, it runs the console.
// With --status-repository and --required-checks (and the front flags), the page shows that product's status (J-705).
// npm run infra:deploy -- FactoryArtifacts [--region us-east-1] [--apply]   (the bucket for templates over the inline limit)
// npm run infra:deploy -- FactoryGate [--region us-east-1] [--apply]   (the gate GitHub App's key and the gate's role, J-102)
// (ADR-0019, ADR-0021, SETUP.md 3.2). Generates the template and deploys it with the AWS CLI.
// FactoryAgentAccess reads its subject from infra/out/subject.json; FactoryGate derives its own from it.
// Dry run unless --apply is given. Uses the owner's own AWS sign-in; no secret is read or printed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { factoryAgentAccess, type Template } from "./stacks/factory-agent-access.ts";
import { factoryConsole } from "./stacks/factory-console.ts";
import { factoryArtifacts } from "./stacks/factory-artifacts.ts";
import { factoryGate, gateSubject } from "./stacks/factory-gate.ts";
import { INLINE_TEMPLATE_LIMIT, deployArgs } from "./deploy-args.ts";
import { OUT_DIR, parseFlags, run } from "./setup/cli.ts";
import type { CheckType } from "../src/store/graph-store.ts";

const flags = parseFlags(process.argv.slice(2));
const stackName = flags.positional[0];
const USAGE = [
  "usage: npm run infra:deploy -- FactoryArtifacts [--region <r>] [--apply]",
  "       npm run infra:deploy -- FactoryGate [--region <r>] [--apply]",
  "       npm run infra:deploy -- FactoryAgentAccess --email <address> --monthly-budget-usd <n> --model-id <arn> [--region <r>] [--apply]",
  "       npm run infra:deploy -- FactoryConsole --model-id <arn> --front-reserved-concurrency <n> [--skip-reserved-concurrency]",
  "         [--owner-id <github user id> --github-client-id <id> --repository <owner/name> --chat-model-id <arn>] [--region <r>] [--apply]",
  "         [--status-repository <owner/name> --required-checks <type,type> [--status-ref <branch>] [--every-project --run-cap-usd <n> [--email <address>]]]",
].join("\n");
const STACKS = ["FactoryAgentAccess", "FactoryConsole", "FactoryArtifacts", "FactoryGate"];
if (stackName === undefined || !STACKS.includes(stackName)) throw new Error(USAGE);
const NO_MODELS = ["FactoryArtifacts", "FactoryGate"];

const modelIds = flags.all("model-id");
if (modelIds.length === 0 && !NO_MODELS.includes(stackName)) throw new Error("--model-id is required, once per pinned Bedrock model or inference-profile ARN");
const region = flags.one("region") ?? process.env["AWS_REGION"] ?? process.env["AWS_DEFAULT_REGION"];
if (!region) throw new Error("no region: pass --region or set AWS_REGION");
const apply = flags.has("apply");

// An inference profile is invoked as itself and as the foundation models in each Region it routes to (Bedrock prerequisites).
// The template allows only what it is given, so a profile without its foundation models would fail with AccessDenied.
const profiles = modelIds.filter((m) => m.includes(":inference-profile/"));
const foundation = modelIds.filter((m) => m.includes(":foundation-model/"));
if (profiles.length > 0 && foundation.length === 0) {
  console.log("Warning: an inference profile was given without any foundation-model ARN. Calls will be refused unless you also pass --model-id for each foundation model in each Region the profile routes to.");
}

const accountId = run("aws", ["sts", "get-caller-identity", "--query", "Account", "--output", "text"]);
let template: Template;
// FactoryConsole is tagged with whether it is the template J-700's tests check (full) or short of it, and why.
const TESTED_TAG = "factory:tested-template";
const stackTags: string[] = [];

const readSubject = () => {
  try {
    return (JSON.parse(readFileSync(new URL("subject.json", OUT_DIR), "utf8")) as { subject: string }).subject;
  } catch {
    throw new Error("infra/out/subject.json is missing. Run npm run infra:preflight -- --apply first.");
  }
};

if (stackName === "FactoryArtifacts") {
  template = factoryArtifacts({ region, accountId });
} else if (stackName === "FactoryGate") {
  // Trusts the OIDC provider FactoryAgentAccess created; an account has only one per issuer.
  template = factoryGate({ region, accountId, subject: gateSubject(readSubject()) });
} else if (stackName === "FactoryAgentAccess") {
  const email = flags.one("email");
  if (!email) throw new Error("--email is required: the address the budget and failure alerts go to");
  const budget = Number(flags.one("monthly-budget-usd"));
  const subject = readSubject();
  template = factoryAgentAccess({ region, accountId, alertEmail: email, monthlyBudgetUsd: budget, subject, modelIds });
} else {
  const concurrency = Number(flags.one("front-reserved-concurrency"));
  // front runs the console only when all four of its flags are given; the stack checks their values.
  const FRONT_FLAGS = ["owner-id", "github-client-id", "repository", "chat-model-id"] as const;
  const given = FRONT_FLAGS.filter((f) => flags.one(f) !== undefined);
  if (given.length !== 0 && given.length !== FRONT_FLAGS.length) {
    throw new Error(`give all of --${FRONT_FLAGS.join(", --")} or none; missing --${FRONT_FLAGS.filter((f) => !given.includes(f)).join(", --")}`);
  }
  // pusher opens outcome pull requests only with the console app's ID (J-703); without it, it refuses everything.
  const appId = flags.one("github-app-id");
  // The status (J-705) needs the product repository and its required check types; the stack checks their values.
  const statusRepository = flags.one("status-repository");
  const requiredChecks = flags.one("required-checks");
  const statusRef = flags.one("status-ref");
  if ((statusRepository === undefined) !== (requiredChecks === undefined)) throw new Error("give both --status-repository and --required-checks, or neither");
  if (statusRef !== undefined && statusRepository === undefined) throw new Error("--status-ref needs --status-repository");
  if (flags.has("every-project") && statusRepository === undefined) throw new Error("--every-project needs --status-repository");
  if (statusRepository !== undefined && given.length === 0) throw new Error("--status-repository needs the four front flags");
  const status = statusRepository === undefined ? undefined : {
    repository: statusRepository,
    requiredChecks: requiredChecks!.split(",").map((c) => c.trim()).filter((c) => c !== "") as CheckType[],
    ...(statusRef === undefined ? {} : { ref: statusRef }),
    ...(flags.has("every-project") ? { everyProject: true } : {}),
  };
  template = factoryConsole({
    region, accountId, modelIds, frontReservedConcurrency: concurrency,
    ...(given.length === 0 ? {} : {
      front: {
        ownerId: Number(flags.one("owner-id")),
        clientId: flags.one("github-client-id")!,
        repository: flags.one("repository")!,
        chatModelId: flags.one("chat-model-id")!,
        ...(status === undefined ? {} : { status }),
      },
    }),
    ...(appId === undefined ? {} : { pusher: { appId: Number(appId) } }),
    // J-181: the chat spends from its project's budget, whatever project the page shows.
    ...(status?.everyProject === true ? { chatSpend: { runCapUsd: Number(flags.one("run-cap-usd")), agentSubject: readSubject() } } : {}),
    ...(flags.one("email") === undefined ? {} : { mailbox: { email: flags.one("email")! } }), // J-179
  });
  if (given.length === 0) console.log("front will refuse every request: the four front flags were not given.");
  if (appId === undefined) console.log("pusher will refuse every request: --github-app-id was not given.");
  // Lambda keeps at least 10 concurrent executions unreserved, so reserving any needs an account limit above 10.
  // A new account starts at 10. --skip-reserved-concurrency deploys without the reservation until the quota rises:
  // the account limit then caps front instead. The stack is tagged as short of its tested template, and
  // infra:verify says so, because J-700's tests require the reservation.
  const unreserved = Number(run("aws", ["lambda", "get-account-settings", "--region", region, "--query", "AccountLimit.UnreservedConcurrentExecutions", "--output", "text"]));
  if (flags.has("skip-reserved-concurrency")) {
    delete template.Resources["FrontFunction"]!.Properties["ReservedConcurrentExecutions"];
    stackTags.push(`${TESTED_TAG}=short:reserved-concurrency`);
    console.log("Warning: deploying without front's reserved concurrency (--skip-reserved-concurrency). This is not the template J-700's tests check, so J-700 stays unproven until you deploy again without the flag.");
    console.log(`Until then the account's limit of ${unreserved} unreserved concurrent executions caps front.`);
  } else {
    stackTags.push(`${TESTED_TAG}=full`);
    if (unreserved - concurrency < 10) {
      const msg = `This account has ${unreserved} unreserved Lambda concurrent executions. Reserving ${concurrency} for front would leave fewer than 10, which Lambda refuses. Ask for a higher "Concurrent executions" quota (Service Quotas, AWS Lambda), or deploy with --skip-reserved-concurrency until it rises.`;
      if (apply) throw new Error(msg);
      console.log(`Warning: ${msg}`);
    }
  }
}

mkdirSync(OUT_DIR, { recursive: true });
const templateFile = new URL(`${stackName}.template.json`, OUT_DIR);
const templateText = JSON.stringify(template, null, 2) + "\n";
writeFileSync(templateFile, templateText);

// A template over the inline limit goes through the FactoryArtifacts bucket (infra/deploy-args.ts).
const templateBytes = Buffer.byteLength(templateText);
let bucket: string | undefined;
if (templateBytes > INLINE_TEMPLATE_LIMIT && stackName !== "FactoryArtifacts") {
  try {
    bucket = run("aws", ["cloudformation", "describe-stacks", "--stack-name", "FactoryArtifacts", "--region", region,
      "--query", "Stacks[0].Outputs[?OutputKey=='TemplatesBucket'].OutputValue | [0]", "--output", "text"]);
  } catch {
    bucket = undefined;
  }
  if (bucket === "None" || bucket === "") bucket = undefined;
}
const args = deployArgs({
  stackName, templateFile: templateFile.pathname, templateBytes, region, tags: stackTags,
  ...(bucket === undefined ? {} : { bucket }),
});
console.log(`Account ${accountId}, region ${region}, ${Object.keys(template.Resources).length} resources in ${stackName}.`);
console.log(`Template written to infra/out/${stackName}.template.json (${templateBytes} bytes${bucket === undefined ? "" : `, sent through s3://${bucket}`}).`);
console.log(`Command: aws ${args.join(" ")}`);

if (!apply) {
  console.log("Dry run: nothing deployed. Re-run with --apply to deploy.");
  process.exit(0);
}

const result = spawnSync("aws", args, { stdio: "inherit" });
if (result.status !== 0) {
  console.log(`Deploy failed. Run npm run infra:verify -- ${stackName} for the cause.`);
  process.exit(result.status ?? 1);
}
console.log(stackName === "FactoryArtifacts"
  ? "Deployed. Larger templates now go through its bucket."
  : stackName === "FactoryGate"
  ? "Deployed. Run npm run setup:gate-app -- --apply to create the gate GitHub App and put in its key, then npm run infra:verify -- FactoryGate."
  : stackName === "FactoryAgentAccess"
  ? "Deployed. Confirm the two email subscriptions from AWS, then run npm run infra:verify -- FactoryAgentAccess."
  : "Deployed. Run npm run setup:github-app to put in the GitHub App's secrets, then npm run infra:verify -- FactoryConsole.");
