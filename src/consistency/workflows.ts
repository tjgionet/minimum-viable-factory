// The workflow consistency check.
// J-303 (ADR-0002 rules 2 and 3): only the owner can start anything. Nothing a stranger can do on a public
// repository starts a workflow that holds a secret, can write, or can reach AWS, and every job in such a
// workflow runs only in this repository, for its owner.
// J-304 (ADR-0004, ADR-0012): credentials are scoped to the job that needs them. A job that can reach a
// secret or AWS holds no write access, AWS access through OIDC is only for agent jobs, and everything a
// workflow pulls in is pinned.
// J-205 (ADR-0004): a job that can reach a model never writes, including through the token's invisible default.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { REPOSITORY } from "../config.ts";
import { readLines, childrenOf, directKeys, inlineList, unquote, type Line } from "./workflow-yaml.ts";

export interface Problem {
  file: string;
  rule: string;
  message: string;
}

/** Events anyone can cause on a public repository. */
export const PUBLIC_TRIGGERS: ReadonlySet<string> = new Set([
  "pull_request_target", "issues", "issue_comment", "discussion", "discussion_comment", "fork", "watch",
  "pull_request_review", "pull_request_review_comment", "workflow_run", "repository_dispatch",
  "check_run", "check_suite", "status", "label", "milestone", "project", "project_card", "project_column",
  "gollum", "public", "deployment", "deployment_status", "page_build", "registry_package", "merge_group",
  "branch_protection_rule", "create", "delete", "release",
]);

/** The only events a privileged workflow may run on. Another repository may call one of these workflows, but then runs it as itself: the guard stops it. */
export const OWNER_TRIGGERS: ReadonlySet<string> = new Set(["schedule", "workflow_dispatch", "push", "workflow_call"]);

type Permissions = "unknown" | Map<string, string> | string;

interface Job {
  name: string;
  body: Line[];
  permissions: Permissions | undefined;
  ifValue: string | undefined;
  environment: string | undefined;
}

/** The environment agent jobs run in; it may request AWS credentials for the models (ADR-0012). */
export const AGENT_ENVIRONMENT = "factory-agents";
/** The environment the gate's jobs run in; it may request AWS credentials for the gate app's key only (ADR-0023). */
export const GATE_ENVIRONMENT = "factory-gate";
/** The only environments whose jobs may request AWS credentials through OIDC. */
const AWS_ENVIRONMENTS: ReadonlySet<string> = new Set([AGENT_ENVIRONMENT, GATE_ENVIRONMENT]);

function triggersOf(lines: Line[]): string[] {
  const index = lines.findIndex((l) => l.indent === 0 && /^("on"|'on'|on)\s*:/.test(l.text));
  if (index < 0) return [];
  const line = lines[index];
  const inline = line ? line.text.replace(/^("on"|'on'|on)\s*:\s*/, "") : "";
  if (inline !== "") return inlineList(inline);
  return directKeys(childrenOf(lines, index)).map((k) => k.key);
}

function permissionsIn(block: Line[]): Permissions | undefined {
  const keys = directKeys(block);
  const entry = keys.find((k) => k.key === "permissions");
  if (!entry) return undefined;
  if (entry.value !== "") return entry.value === "{}" ? new Map() : entry.value;
  const map = new Map<string, string>();
  for (const k of directKeys(childrenOf(block, entry.index))) map.set(k.key, k.value);
  return map;
}

function grantsMore(perms: Permissions | undefined): boolean {
  if (perms === undefined || perms === "unknown") return true; // invisible default: fail closed
  if (typeof perms === "string") return perms !== "read-all";
  for (const level of perms.values()) if (level === "write") return true;
  return false;
}

function usesSecrets(lines: Line[]): boolean {
  return lines.some((l) => /\bsecrets\.|^secrets\s*:/.test(l.text));
}

function jobsOf(lines: Line[]): Job[] {
  const index = lines.findIndex((l) => l.indent === 0 && /^jobs\s*:\s*$/.test(l.text));
  if (index < 0) return [];
  const block = childrenOf(lines, index);
  return directKeys(block).map((k) => {
    const body = childrenOf(block, k.index);
    const keys = directKeys(body);
    const ifEntry = keys.find((e) => e.key === "if");
    const envEntry = keys.find((e) => e.key === "environment");
    let environment = envEntry?.value;
    if (envEntry && envEntry.value === "") {
      environment = directKeys(childrenOf(body, envEntry.index)).find((e) => e.key === "name")?.value;
    }
    return { name: k.key, body, permissions: permissionsIn(body), ifValue: ifEntry?.value, environment: environment && unquote(environment) };
  });
}

/** True when the job-level `if:` limits the job to this repository and its owner. */
export function hasOwnerGuard(ifValue: string | undefined, repository = REPOSITORY): boolean {
  if (ifValue === undefined) return false;
  let v = ifValue.trim();
  if (v.startsWith(">") || v.startsWith("|")) return false; // block scalar: not read, fail closed
  const expr = /^\$\{\{([\s\S]*)\}\}$/.exec(v);
  if (expr?.[1] !== undefined) v = expr[1].trim();
  if (v.includes("||")) return false; // an alternative could bypass the guard
  const repo = new RegExp(`github\\.repository\\s*==\\s*'${repository.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'`);
  const actor = /github\.actor\s*==\s*github\.repository_owner/;
  return repo.test(v) && actor.test(v);
}

export function checkWorkflowText(file: string, text: string): Problem[] {
  const lines = readLines(text);
  const problems: Problem[] = [];
  const triggers = triggersOf(lines);
  for (const t of triggers) {
    if (PUBLIC_TRIGGERS.has(t)) {
      problems.push({ file, rule: "public-trigger", message: `is started by ${t}, which anyone can cause on a public repository` });
    }
  }
  const topPermissions = permissionsIn(lines); // top-level keys only: directKeys reads indent 0
  const jobs = jobsOf(lines);
  const outsideJobsSecrets = usesSecrets(lines.filter((l) => !jobs.some((j) => j.body.includes(l))));
  const privilegedJobs = jobs.filter((j) => {
    const effective = j.permissions ?? topPermissions;
    return outsideJobsSecrets || usesSecrets(j.body) || grantsMore(effective);
  });
  if (privilegedJobs.length > 0 || (jobs.length === 0 && (outsideJobsSecrets || grantsMore(topPermissions)))) {
    for (const t of triggers) {
      if (!OWNER_TRIGGERS.has(t) && !PUBLIC_TRIGGERS.has(t)) {
        problems.push({
          file, rule: "privileged-trigger",
          message: `can use a secret, write, or reach AWS, so it may not run on ${t}; only on ${[...OWNER_TRIGGERS].sort().join(", ")}`,
        });
      }
    }
    for (const j of jobs) {
      if (!hasOwnerGuard(j.ifValue)) {
        problems.push({
          file, rule: "missing-owner-guard",
          message: `job ${j.name} must run only in ${REPOSITORY} and only for its owner: if: github.repository == '${REPOSITORY}' && github.actor == github.repository_owner`,
        });
      }
    }
  }
  problems.push(...credentialProblems(file, jobs, topPermissions, outsideJobsSecrets));
  problems.push(...pinProblems(file, lines));
  return problems;
}

function idTokenWrite(perms: Permissions | undefined): boolean {
  return perms instanceof Map && perms.get("id-token") === "write";
}

/** Write access to the repository or its issues, pull requests, actions, and so on: anything but id-token. */
function writesRepository(perms: Permissions | undefined): boolean {
  if (typeof perms === "string") return perms === "write-all";
  if (!(perms instanceof Map)) return false;
  for (const [scope, level] of perms) if (scope !== "id-token" && level === "write") return true;
  return false;
}

/** True unless the permissions are declared and grant no write. The token's default is invisible to code. */
function mayWrite(perms: Permissions | undefined): boolean {
  if (perms === undefined || perms === "unknown") return true;
  if (typeof perms === "string") return perms !== "read-all";
  return writesRepository(perms);
}

const LOCAL_WORKFLOW = /^\.\/\.github\/workflows\/[a-z0-9-]+\.yml$/;

function credentialProblems(file: string, jobs: Job[], top: Permissions | undefined, topSecrets: boolean): Problem[] {
  const out: Problem[] = [];
  if (idTokenWrite(top)) {
    out.push({ file, rule: "id-token-scope", message: `grants id-token: write to every job; grant it only to jobs in the ${AGENT_ENVIRONMENT} or ${GATE_ENVIRONMENT} environment` });
  }
  for (const j of jobs) {
    const effective = j.permissions ?? top;
    const credential = topSecrets || usesSecrets(j.body) || idTokenWrite(effective) || effective === "write-all";
    if (credential && writesRepository(effective)) {
      out.push({ file, rule: "secret-and-write", message: `job ${j.name} can reach a secret or AWS and can also write; split it into a job that reads and a job that writes (ADR-0004)` });
    }
    // J-205 (ADR-0004): a job that can reach a model never writes. It reaches one through a secret, AWS, or the
    // agents' environment; it may write unless its permissions are declared and grant no write.
    const reachesModel = topSecrets || usesSecrets(j.body) || idTokenWrite(effective) || j.environment === AGENT_ENVIRONMENT;
    if (reachesModel && mayWrite(effective)) {
      out.push({ file, rule: "model-job-can-write", message: `job ${j.name} can reach a model and may write; a model job must declare permissions that grant no write, and leave writing to the gate (ADR-0004)` });
    }
    // J-193: a job that calls a workflow of this repository only passes on what that one's jobs, checked in their own file, may ask for.
    const calls = unquote(directKeys(j.body).find((k) => k.key === "uses")?.value ?? "");
    if (LOCAL_WORKFLOW.test(calls)) continue;
    if (idTokenWrite(j.permissions) && !AWS_ENVIRONMENTS.has(j.environment ?? "")) {
      out.push({ file, rule: "id-token-scope", message: `job ${j.name} requests AWS credentials outside the ${AGENT_ENVIRONMENT} and ${GATE_ENVIRONMENT} environments (ADR-0012, ADR-0023)` });
    }
  }
  return out;
}

const COMMIT_SHA = /@[0-9a-f]{40}$/;
const DIGEST = /@sha256:[0-9a-f]{64}$/;
const EXACT_NPM = /^(?:@[^/@\s]+\/)?[^@\s]+@\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

function pinProblems(file: string, lines: Line[]): Problem[] {
  const out: Problem[] = [];
  for (const { text } of lines) {
    const uses = /^(?:-\s+)?uses:\s*(\S+)/.exec(text)?.[1];
    if (uses !== undefined) {
      const v = unquote(uses);
      const pinned = v.startsWith("./") || (v.startsWith("docker://") ? DIGEST.test(v) : COMMIT_SHA.test(v));
      if (!pinned) out.push({ file, rule: "unpinned-action", message: `uses ${v}, which is not pinned to a full commit SHA or image digest` });
      continue;
    }
    const image = /^(?:-\s+)?(?:container|image):\s*(\S+)/.exec(text)?.[1];
    if (image !== undefined && !DIGEST.test(unquote(image))) {
      out.push({ file, rule: "unpinned-image", message: `image ${unquote(image)} is not pinned to a digest` });
      continue;
    }
    const command = text.replace(/^(?:-\s+)?run:\s*/, "");
    for (const part of command.split(/&&|\|\||;/)) {
      const words = part.trim().split(/\s+/);
      for (const pkg of unpinnedPackages(words)) {
        out.push({ file, rule: "unpinned-install", message: `installs ${pkg} without an exact version; pin it, or install from the lockfile with npm ci` });
      }
    }
  }
  return out;
}

/** Packages an install command names without an exact version. `npm install` with no package is reported as itself. */
function unpinnedPackages(words: string[]): string[] {
  const args = (from: number) => words.slice(from).filter((w) => w !== "" && !w.startsWith("-"));
  if (words[0] === "npm" && ["install", "i", "add"].includes(words[1] ?? "")) {
    const pkgs = args(2);
    if (pkgs.length === 0) return ["npm install (no package: use npm ci)"];
    return pkgs.filter((p) => !EXACT_NPM.test(p));
  }
  if (words[0] === "npx") {
    const pkg = args(1)[0];
    return pkg === undefined || EXACT_NPM.test(pkg) ? [] : [pkg];
  }
  if ((words[0] === "pip" || words[0] === "pip3") && words[1] === "install") {
    if (words.includes("-r") || words.includes("--requirement")) return [];
    return args(2).filter((p) => !/==\d/.test(p));
  }
  return [];
}

export function workflowProblems(folder: string): Problem[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .flatMap((f) => checkWorkflowText(f, readFileSync(join(folder, f), "utf8")));
}
