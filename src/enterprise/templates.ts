// ER-003 Reachable only from the intended source, by the intended identity (PRD-006, J-603; ADR-0016 rule 5).
// The template check reads CloudFormation templates in JSON. It fails closed: a template it cannot read, and
// infrastructure in any other form (Terraform, YAML templates, CDK, Serverless, Pulumi), is a problem until a new
// ADR adds a check for it.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export interface TemplateProblem {
  resource: string;
  rule:
    | "trust-anyone" | "oidc-wildcard-subject" | "bucket-open" | "bedrock-any-resource"
    | "ingress-anywhere" | "public-function-url" | "unread-infrastructure";
  message: string;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
const strings = (v: unknown): string[] => asList(v).filter((x): x is string => typeof x === "string");

/** Condition keys that tie a statement to a source or identity. */
const SOURCE_KEYS = [
  "aws:sourcearn", "aws:sourceaccount", "aws:sourcevpc", "aws:sourcevpce", "aws:sourceip",
  "aws:principalorgid", "aws:principalaccount", "aws:principalarn", "aws:sourceorgid",
];

function statements(doc: unknown): Json[] {
  if (!isObject(doc)) return [];
  return asList(doc["Statement"]).filter(isObject).filter((s) => s["Effect"] === "Allow");
}

function principalIsAnyone(p: unknown): boolean {
  if (p === "*") return true;
  return isObject(p) && strings(p["AWS"]).includes("*");
}

function conditionKeys(c: unknown): string[] {
  if (!isObject(c)) return [];
  return Object.values(c).filter(isObject).flatMap((block) => Object.keys(block).map((k) => k.toLowerCase()));
}

function exactSubject(condition: unknown): boolean {
  if (!isObject(condition)) return false;
  const eq = condition["StringEquals"];
  if (!isObject(eq)) return false;
  const subs = Object.entries(eq).filter(([k]) => k.toLowerCase().endsWith(":sub")).flatMap(([, v]) => asList(v));
  return subs.length > 0 && subs.every((s) => typeof s === "string" && s !== "" && !/[*?]/.test(s));
}

function permissionDocuments(type: string, props: Json): unknown[] {
  const inline = asList(props["Policies"]).filter(isObject).map((p) => p["PolicyDocument"]);
  if (type === "AWS::IAM::Role" || type === "AWS::IAM::User" || type === "AWS::IAM::Group") return inline;
  if (type === "AWS::IAM::Policy" || type === "AWS::IAM::ManagedPolicy") return [props["PolicyDocument"]];
  return [];
}

export function checkTemplate(template: unknown, publicEntrypoints: readonly string[]): TemplateProblem[] {
  const unread = (message: string): TemplateProblem[] => [{ resource: "(template)", rule: "unread-infrastructure", message }];
  if (!isObject(template) || !isObject(template["Resources"])) return unread("not a CloudFormation template with a Resources map");
  const out: TemplateProblem[] = [];
  for (const [id, r] of Object.entries(template["Resources"])) {
    if (!isObject(r) || typeof r["Type"] !== "string") return unread(`resource ${id} has no Type`);
    const type = r["Type"];
    const props = isObject(r["Properties"]) ? r["Properties"] : {};
    const add = (rule: TemplateProblem["rule"], message: string) => out.push({ resource: id, rule, message });

    if (type === "AWS::IAM::Role") {
      for (const s of statements(props["AssumeRolePolicyDocument"])) {
        if (principalIsAnyone(s["Principal"])) add("trust-anyone", `${id} can be assumed by anyone`);
        const federated = isObject(s["Principal"]) && s["Principal"]["Federated"] !== undefined;
        if (federated && strings(s["Action"]).some((a) => a === "sts:AssumeRoleWithWebIdentity") && !exactSubject(s["Condition"])) {
          add("oidc-wildcard-subject", `${id} trusts an OIDC provider without an exact subject (StringEquals on :sub, no wildcard)`);
        }
      }
    }
    for (const doc of permissionDocuments(type, props)) {
      for (const s of statements(doc)) {
        const actions = strings(s["Action"]);
        const bedrock = actions.some((a) => a === "*" || a.toLowerCase().startsWith("bedrock:"));
        if (bedrock && strings(s["Resource"]).some((res) => res.includes("*"))) {
          add("bedrock-any-resource", `${id} grants Bedrock on a wildcard resource; name the pinned models`);
        }
      }
    }
    if (type === "AWS::S3::BucketPolicy") {
      for (const s of statements(props["PolicyDocument"])) {
        if (principalIsAnyone(s["Principal"]) && !conditionKeys(s["Condition"]).some((k) => SOURCE_KEYS.includes(k))) {
          add("bucket-open", `${id} opens the bucket to anyone with no source condition`);
        }
      }
    }
    const ingress = type === "AWS::EC2::SecurityGroup" ? asList(props["SecurityGroupIngress"]).filter(isObject)
      : type === "AWS::EC2::SecurityGroupIngress" ? [props] : [];
    for (const rule of ingress) {
      if (rule["CidrIp"] === "0.0.0.0/0" || rule["CidrIpv6"] === "::/0") add("ingress-anywhere", `${id} allows ingress from anywhere`);
    }
    if (type === "AWS::Lambda::Url" && props["AuthType"] !== "AWS_IAM" && !publicEntrypoints.includes(id)) {
      add("public-function-url", `${id} is a function URL without IAM auth and is not in public-entrypoints.json`);
    }
  }
  return out;
}

const SKIP = new Set(["node_modules", ".git"]);
const UNREAD_NAMES = /^(cdk\.json|serverless\.ya?ml|Pulumi\.ya?ml|.*\.tf|.*\.tf\.json|.*\.bicep)$/;

/** Checks every infrastructure definition under dir. Anything not JSON CloudFormation fails. */
export function checkInfrastructure(dir: string, publicEntrypoints: readonly string[]): TemplateProblem[] {
  const out: TemplateProblem[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const full = join(d, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (!e.isFile()) continue;
      const file = relative(dir, full);
      const unread = (why: string) => out.push({ resource: file, rule: "unread-infrastructure", message: `${file}: ${why}` });
      if (UNREAD_NAMES.test(e.name)) { unread("infrastructure in a form the check does not read"); continue; }
      if (/\.ya?ml$/.test(e.name)) {
        const text = readFileSync(full, "utf8");
        if (/AWSTemplateFormatVersion|\bType:\s*['"]?AWS::/.test(text)) unread("a YAML CloudFormation template; only JSON is read");
        continue;
      }
      if (!e.name.endsWith(".json")) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(full, "utf8"));
      } catch {
        if (/template/i.test(e.name)) unread("a template that is not valid JSON");
        continue;
      }
      const looksLikeTemplate = isObject(parsed) && ("AWSTemplateFormatVersion" in parsed || (isObject(parsed["Resources"])
        && Object.values(parsed["Resources"]).some((r) => isObject(r) && typeof r["Type"] === "string" && r["Type"].startsWith("AWS::"))));
      if (looksLikeTemplate || /\.template\.json$/.test(e.name)) {
        for (const p of checkTemplate(parsed, publicEntrypoints)) out.push({ ...p, resource: `${file}#${p.resource}` });
      }
    }
  };
  walk(dir);
  return out;
}
