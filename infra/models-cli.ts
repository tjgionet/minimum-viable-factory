// npm run infra:models -- [--region <r>] [--pin <text>]
// Read-only. Lists the Anthropic inference profiles and foundation models Bedrock offers in a region.
// With --pin, prints the exact ARNs to pass to infra:deploy as --model-id: the inference profile, and every
// foundation model it routes to, as Bedrock reports them. Nothing is created or changed.
import { parseFlags, run } from "./setup/cli.ts";

const flags = parseFlags(process.argv.slice(2));
const region = flags.one("region") ?? process.env["AWS_REGION"] ?? process.env["AWS_DEFAULT_REGION"];
if (!region) throw new Error("no region: pass --region or set AWS_REGION");
const pin = flags.one("pin")?.toLowerCase();

interface InferenceProfile {
  inferenceProfileId: string;
  inferenceProfileArn: string;
  models?: { modelArn: string }[];
}

const profiles: InferenceProfile[] = JSON.parse(
  run("aws", ["bedrock", "list-inference-profiles", "--region", region, "--type-equals", "SYSTEM_DEFINED", "--output", "json"]),
).inferenceProfileSummaries;
const foundation: string[] = JSON.parse(
  run("aws", ["bedrock", "list-foundation-models", "--region", region, "--by-provider", "anthropic", "--output", "json"]),
).modelSummaries.map((m: { modelId: string }) => m.modelId);

const anthropicProfiles = profiles.filter((p) => p.inferenceProfileId.includes("anthropic"));

if (!pin) {
  console.log(`Anthropic inference profiles in ${region}:`);
  for (const p of anthropicProfiles) console.log(`  ${p.inferenceProfileId}`);
  console.log(`Anthropic foundation models in ${region}:`);
  for (const id of foundation) console.log(`  ${id}`);
  console.log("Pin one with --pin <text from its ID>, for example --pin claude-opus-5-5.");
  process.exit(0);
}

const matches = anthropicProfiles.filter((p) => p.inferenceProfileId.toLowerCase().includes(pin));
if (matches.length > 1) {
  throw new Error(`--pin "${pin}" matches more than one profile: ${matches.map((p) => p.inferenceProfileId).join(", ")}. Use a longer text.`);
}

if (matches.length === 1) {
  const profile = matches[0]!;
  const arns = new Set<string>([profile.inferenceProfileArn]);
  for (const m of profile.models ?? []) arns.add(m.modelArn);
  console.log(`Pin for ${profile.inferenceProfileId} (pass each as --model-id to infra:deploy):`);
  for (const arn of arns) console.log(`  ${arn}`);
  process.exit(0);
}

const modelMatches = foundation.filter((id) => id.toLowerCase().includes(pin));
if (modelMatches.length === 1) {
  console.log(`Pin for ${modelMatches[0]} in ${region} (pass as --model-id to infra:deploy):`);
  console.log(`  arn:aws:bedrock:${region}::foundation-model/${modelMatches[0]}`);
  process.exit(0);
}
throw new Error(`--pin "${pin}" matches no Anthropic inference profile or single foundation model in ${region}.`);
