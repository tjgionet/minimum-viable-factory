// npm run infra:verify -- FactoryAgentAccess|FactoryConsole|FactoryArtifacts|FactoryGate [--region <r>]  (ADR-0015 rule 7, SETUP.md 3.4).
// Read-only. Checks the stack reached a complete state, and prints the failing resources and their reasons if not.
// Not yet checked by this script: the two email subscriptions, the test call through the role, and the repository
// variables SETUP.md 3.4 describes. Those are separate steps and are not reported as passed here.
import { parseFlags, run } from "./setup/cli.ts";

const flags = parseFlags(process.argv.slice(2));
const stackName = flags.positional[0];
if (stackName === undefined || !["FactoryAgentAccess", "FactoryConsole", "FactoryArtifacts", "FactoryGate"].includes(stackName)) {
  throw new Error("usage: npm run infra:verify -- FactoryAgentAccess|FactoryConsole|FactoryArtifacts|FactoryGate [--region <r>]");
}
const region = flags.one("region") ?? process.env["AWS_REGION"] ?? process.env["AWS_DEFAULT_REGION"];
if (!region) throw new Error("no region: pass --region or set AWS_REGION");

let status: string;
try {
  status = run("aws", ["cloudformation", "describe-stacks", "--stack-name", stackName, "--region", region, "--query", "Stacks[0].StackStatus", "--output", "text"]);
} catch (error) {
  console.log(`Stack ${stackName} not found in ${region}. Deploy it first.`);
  console.log(String(error));
  process.exit(1);
}

const complete = /^(CREATE|UPDATE)_COMPLETE$/.test(status);
console.log(`Stack ${stackName}: ${status}`);

if (!complete) {
  const failed = run("aws", [
    "cloudformation", "describe-stack-events", "--stack-name", stackName, "--region", region,
    "--query", "StackEvents[?contains(ResourceStatus, `FAILED`)].[LogicalResourceId, ResourceStatusReason]",
    "--output", "text",
  ]);
  console.log(failed ? `Failed resources and reasons:\n${failed}` : "No failed resource events were found. Check the stack in the CloudFormation console.");
  process.exit(1);
}

console.log("Stack checks passed.");
if (stackName === "FactoryAgentAccess") {
  console.log("Still to check by hand (SETUP.md 3.3-3.4): the two email subscriptions, and the test call through the role.");
} else if (stackName === "FactoryArtifacts") {
  console.log("Nothing to check by hand: the bucket is private and grants nothing.");
} else if (stackName === "FactoryGate") {
  console.log("Still to check by hand: the gate GitHub App is installed only on product repositories, never on this one.");
} else {
  const tested = run("aws", [
    "cloudformation", "describe-stacks", "--stack-name", stackName, "--region", region,
    "--query", "Stacks[0].Tags[?Key==`factory:tested-template`].Value | [0]", "--output", "text",
  ]);
  if (tested !== "full") {
    console.log(`Note: the deployed stack is short of its tested template (${tested}). J-700 stays unproven until it is deployed again without --skip-reserved-concurrency.`);
  }
  console.log("Still to check by hand: a request to the console URL with no session gets 401, and front's log shows reason no_session.");
}
