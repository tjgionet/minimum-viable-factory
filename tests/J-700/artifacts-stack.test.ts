// J-700: the console stack can be deployed once its template outgrows CloudFormation's inline limit (PRD-007).
// The console's code goes in its template inline (infra/bundle.ts), and the AWS CLI sends a template inline only up
// to 51,200 bytes. A larger one goes through a bucket. FactoryArtifacts is that bucket's stack: private, encrypted,
// TLS only, owned by this account, and old templates expire. Deployed by the owner, like the other stacks.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation:
//   infra/stacks/factory-artifacts.ts   factoryArtifacts({ region, accountId }) -> Template
//   infra/deploy-args.ts                INLINE_TEMPLATE_LIMIT, and
//                                       deployArgs({ stackName, templateFile, templateBytes, region, tags, bucket? })
//                                       -> the aws cloudformation deploy arguments. Over the limit, it needs the
//                                       bucket and sends the template through it; without one it throws.
import { test } from "node:test";
import assert from "node:assert/strict";
import { factoryArtifacts } from "../../infra/stacks/factory-artifacts.ts";
import { INLINE_TEMPLATE_LIMIT, deployArgs } from "../../infra/deploy-args.ts";

const t = factoryArtifacts({ region: "us-east-1", accountId: "123456789012" });
const ofType = (type: string) => Object.entries(t.Resources).filter(([, r]) => r.Type === type);

test("the stack is one private bucket and its policy, and outputs the bucket's name", () => {
  assert.deepEqual(Object.values(t.Resources).map((r) => r.Type).sort(), ["AWS::S3::Bucket", "AWS::S3::BucketPolicy"]);
  const [id] = ofType("AWS::S3::Bucket")[0]!;
  assert.deepEqual(t.Outputs?.TemplatesBucket?.Value, { Ref: id });
});

test("the bucket blocks every kind of public access, and this account owns every object in it", () => {
  const p = ofType("AWS::S3::Bucket")[0]![1].Properties;
  assert.deepEqual(p.PublicAccessBlockConfiguration, {
    BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true,
  });
  assert.deepEqual(p.OwnershipControls, { Rules: [{ ObjectOwnership: "BucketOwnerEnforced" }] });
  assert.equal(p.WebsiteConfiguration, undefined);
  assert.equal(p.CorsConfiguration, undefined);
});

test("objects are encrypted at rest, and old templates expire", () => {
  const p = ofType("AWS::S3::Bucket")[0]![1].Properties;
  const rule = p.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault;
  assert.ok(["AES256", "aws:kms"].includes(rule.SSEAlgorithm));
  const expiring = (p.LifecycleConfiguration?.Rules ?? []).filter((r: any) => r.Status === "Enabled" && Number.isInteger(r.ExpirationInDays));
  assert.equal(expiring.length, 1);
  assert.ok(expiring[0].ExpirationInDays >= 1 && expiring[0].ExpirationInDays <= 90);
  assert.ok(Number.isInteger(expiring[0].AbortIncompleteMultipartUpload?.DaysAfterInitiation));
});

test("the bucket policy refuses any request not made over TLS, and grants nothing", () => {
  const [, policy] = ofType("AWS::S3::BucketPolicy")[0]!;
  const statements = [policy.Properties.PolicyDocument.Statement].flat();
  assert.ok(statements.every((s: any) => s.Effect === "Deny"), "no Allow: access comes from the owner's own IAM sign-in");
  const tls = statements.find((s: any) => s.Condition?.Bool?.["aws:SecureTransport"] === "false");
  assert.ok(tls, "a deny on aws:SecureTransport false");
  assert.equal(tls.Principal, "*");
  assert.equal(tls.Action, "s3:*");
});

test("the bucket is kept if the stack is deleted, so a delete cannot fail on a non-empty bucket or lose a template", () => {
  const [, b] = ofType("AWS::S3::Bucket")[0]!;
  assert.equal(b.DeletionPolicy, "Retain");
  assert.equal(b.UpdateReplacePolicy, "Retain");
});

const base = { stackName: "FactoryConsole", templateFile: "/x/FactoryConsole.template.json", region: "us-east-1", tags: ["factory:tested-template=full"] };

test("a template within the inline limit is sent inline, as before", () => {
  assert.equal(INLINE_TEMPLATE_LIMIT, 51_200);
  const args = deployArgs({ ...base, templateBytes: INLINE_TEMPLATE_LIMIT });
  assert.ok(!args.includes("--s3-bucket"));
  assert.deepEqual(args.slice(0, 4), ["cloudformation", "deploy", "--stack-name", "FactoryConsole"]);
  assert.ok(args.includes("--template-file") && args.includes("/x/FactoryConsole.template.json"));
  assert.deepEqual(args.slice(args.indexOf("--tags")), ["--tags", "factory:tested-template=full"]);
});

test("a larger template goes through the bucket, under its stack's own prefix", () => {
  const args = deployArgs({ ...base, templateBytes: INLINE_TEMPLATE_LIMIT + 1, bucket: "factoryartifacts-templatesbucket-abc" });
  assert.equal(args[args.indexOf("--s3-bucket") + 1], "factoryartifacts-templatesbucket-abc");
  assert.equal(args[args.indexOf("--s3-prefix") + 1], "FactoryConsole");
  assert.ok(args.includes("--capabilities") && args.includes("CAPABILITY_NAMED_IAM"));
});

test("a larger template with no bucket is refused, saying to deploy FactoryArtifacts first", () => {
  assert.throws(() => deployArgs({ ...base, templateBytes: INLINE_TEMPLATE_LIMIT + 1 }), /FactoryArtifacts/);
});
