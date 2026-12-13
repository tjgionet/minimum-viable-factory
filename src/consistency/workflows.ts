// J-303 (ADR-0002 rules 2 and 3): only the owner can start anything.
// Nothing a stranger can do on a public repository starts a workflow that holds a secret, can write,
// or can reach AWS, and every job in such a workflow runs only in this repository, for its owner.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { REPOSITORY } from "../config.ts";
import { readLines, childrenOf, directKeys, inlineList, type Line } from "./workflow-yaml.ts";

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

/** The only events a privileged workflow may run on. */
export const OWNER_TRIGGERS: ReadonlySet<string> = new Set(["schedule", "workflow_dispatch", "push"]);

type Permissions = "unknown" | Map<string, string> | string;

interface Job {
  name: string;
  body: Line[];
  permissions: Permissions | undefined;
  ifValue: string | undefined;
}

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
    const ifEntry = directKeys(body).find((e) => e.key === "if");
    return { name: k.key, body, permissions: permissionsIn(body), ifValue: ifEntry?.value };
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
  return problems;
}

export function workflowProblems(folder: string): Problem[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .flatMap((f) => checkWorkflowText(f, readFileSync(join(folder, f), "utf8")));
}
