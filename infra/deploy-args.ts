// The arguments for `aws cloudformation deploy`. The CLI sends a template inline only up to INLINE_TEMPLATE_LIMIT
// bytes; a larger one goes through the FactoryArtifacts bucket. Tests: tests/J-700/artifacts-stack.test.ts.

export const INLINE_TEMPLATE_LIMIT = 51_200;

export function deployArgs(o: {
  stackName: string; templateFile: string; templateBytes: number; region: string; tags: string[]; bucket?: string;
}): string[] {
  const overLimit = o.templateBytes > INLINE_TEMPLATE_LIMIT;
  if (overLimit && !o.bucket) {
    throw new Error(`${o.stackName}'s template is ${o.templateBytes} bytes, over the ${INLINE_TEMPLATE_LIMIT}-byte inline limit. Deploy FactoryArtifacts first (npm run infra:deploy -- FactoryArtifacts --apply); its bucket carries larger templates.`);
  }
  return [
    "cloudformation", "deploy",
    "--stack-name", o.stackName,
    "--template-file", o.templateFile,
    "--capabilities", "CAPABILITY_NAMED_IAM",
    "--region", o.region,
    "--no-fail-on-empty-changeset",
    ...(overLimit ? ["--s3-bucket", o.bucket!, "--s3-prefix", o.stackName] : []),
    ...(o.tags.length > 0 ? ["--tags", ...o.tags] : []),
  ];
}
