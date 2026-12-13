// npm run infra:deploy -- FactoryAgentAccess --email you@example.com --monthly-budget-usd 50 --model-id <arn> [--region us-east-1] [--apply]
// (ADR-0019, SETUP.md 3.2). Generates the template from infra/out/subject.json and deploys it with the AWS CLI.
// Dry run unless --apply is given. Uses the owner's own AWS sign-in; no secret is read or printed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { factoryAgentAccess } from "./stacks/factory-agent-access.ts";
import { OUT_DIR, parseFlags, run } from "./setup/cli.ts";

const flags = parseFlags(process.argv.slice(2));
const stackName = flags.positional[0];
if (stackName !== "FactoryAgentAccess") {
  throw new Error("usage: npm run infra:deploy -- FactoryAgentAccess --email <address> --monthly-budget-usd <n> --model-id <arn> [--region <r>] [--apply]");
}

const email = flags.one("email");
if (!email) throw new Error("--email is required: the address the budget and failure alerts go to");
const budget = Number(flags.one("monthly-budget-usd"));
const modelIds = flags.all("model-id");
if (modelIds.length === 0) throw new Error("--model-id is required, once per pinned Bedrock model or inference-profile ARN");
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

const subjectFile = new URL("subject.json", OUT_DIR);
let subject: string;
try {
  subject = (JSON.parse(readFileSync(subjectFile, "utf8")) as { subject: string }).subject;
} catch {
  throw new Error("infra/out/subject.json is missing. Run npm run infra:preflight -- --apply first.");
}

const accountId = run("aws", ["sts", "get-caller-identity", "--query", "Account", "--output", "text"]);
const template = factoryAgentAccess({ region, accountId, alertEmail: email, monthlyBudgetUsd: budget, subject, modelIds });

mkdirSync(OUT_DIR, { recursive: true });
const templateFile = new URL(`${stackName}.template.json`, OUT_DIR);
writeFileSync(templateFile, JSON.stringify(template, null, 2) + "\n");

const args = [
  "cloudformation", "deploy",
  "--stack-name", stackName,
  "--template-file", templateFile.pathname,
  "--capabilities", "CAPABILITY_NAMED_IAM",
  "--region", region,
  "--no-fail-on-empty-changeset",
];
console.log(`Account ${accountId}, region ${region}, ${Object.keys(template.Resources).length} resources in ${stackName}.`);
console.log(`Template written to infra/out/${stackName}.template.json.`);
console.log(`Command: aws ${args.join(" ")}`);

if (!apply) {
  console.log("Dry run: nothing deployed. Re-run with --apply to deploy.");
  process.exit(0);
}

const result = spawnSync("aws", args, { stdio: "inherit" });
if (result.status !== 0) {
  console.log("Deploy failed. Run npm run infra:verify -- FactoryAgentAccess for the cause.");
  process.exit(result.status ?? 1);
}
console.log("Deployed. Confirm the two email subscriptions from AWS, then run npm run infra:verify -- FactoryAgentAccess.");
