// The gate applies a role's patch only if every path it touches is one that role may change (PRD-002, J-203;
// ADR-0004, ADR-0005; AGENTS.md "What you may change"). The rule is an allowlist, so a path nobody listed is refused.
// - implementation: src/, and package.json outside its scripts and dependency fields (dependencies go through a
//   dependency request, ADR-0009).
// - testing: tests/<its job>/ only.
// Paths are read by git itself (git apply --numstat), so the gate sees exactly what git would write; the path a
// renamed file leaves is read from the patch's rename headers. A refused patch changes nothing, and the refusal is recorded as an open finding.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GraphStore } from "../store/graph-store.ts";

export type PatchRole = { kind: "implementation" } | { kind: "testing"; job: string };

export interface PatchInput {
  jobId: string;
  role: PatchRole;
  /** A git patch, as `git diff --binary` writes it. Untrusted. */
  patch: string;
}

export interface PatchOutcome {
  applied: boolean;
  /** The paths the role may not change. Empty when the patch was applied, or failed for another reason. */
  refused: string[];
  reason?: string;
  /** The finding that records a refusal. */
  findingId?: string;
}

/** package.json fields an implementation patch may not change. */
const LOCKED_PACKAGE_FIELDS = [
  "scripts", "dependencies", "devDependencies", "optionalDependencies", "peerDependencies",
  "bundleDependencies", "bundledDependencies", "overrides",
] as const;

export async function applyPatch(store: GraphStore, input: PatchInput, ctx: { cwd: string }): Promise<PatchOutcome> {
  const { cwd } = ctx;
  const dir = mkdtempSync(join(tmpdir(), "gate-patch-"));
  const file = join(dir, "worker.patch");
  writeFileSync(file, input.patch);
  try {
    let paths: string[];
    try {
      paths = [...new Set([...touchedPaths(git(cwd, "apply", "--numstat", "-z", file)), ...renamedFrom(input.patch)])];
    } catch {
      return await refuse(store, input, [], "the patch could not be read");
    }
    if (paths.length === 0) return await refuse(store, input, [], "the patch changes nothing");

    const refused = paths.filter((p) => !allowed(p, input.role));
    if (refused.length > 0) return await refuse(store, input, refused, "the patch touches paths its role may not change");

    try {
      git(cwd, "apply", "--check", file);
    } catch {
      return { applied: false, refused: [], reason: "the patch does not apply cleanly" };
    }

    const packageBefore = paths.includes("package.json") ? readText(join(cwd, "package.json")) : undefined;
    git(cwd, "apply", file);

    const violations = paths.filter((p) => isSymlink(join(cwd, p)));
    if (packageBefore !== undefined && lockedPackageFieldsChanged(packageBefore, readText(join(cwd, "package.json")))) {
      violations.push("package.json");
    }
    if (violations.length > 0) {
      git(cwd, "apply", "-R", file);
      return await refuse(store, input, violations, "the patch adds a symbolic link or changes locked package.json fields");
    }
    return { applied: true, refused: [] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function allowed(path: string, role: PatchRole): boolean {
  const segments = path.split("/");
  if (path.startsWith("/") || segments.some((s) => s === ".." || s === "." || s === "" || s === ".git")) return false;
  if (role.kind === "implementation") return path.startsWith("src/") || path === "package.json";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(role.job)) return false;
  return path.startsWith(`tests/${role.job}/`);
}

/** Paths from `git apply --numstat -z`: "added\tdeleted\tpath\0", or for a rename "added\tdeleted\t\0from\0to\0". */
function touchedPaths(numstat: string): string[] {
  const tokens = numstat.split("\0");
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const m = /^(?:\d+|-)\t(?:\d+|-)\t(.*)$/s.exec(tokens[i]!);
    if (!m) continue;
    if (m[1] !== "") out.push(m[1]!);
    else {
      out.push(tokens[i + 1]!, tokens[i + 2]!);
      i += 2;
    }
  }
  return [...new Set(out.filter((p) => p !== undefined && p !== ""))];
}

/**
 * git apply --numstat names only the new path of a rename, so the path a file leaves is read from the patch's own
 * "rename from" lines. Any such line counts, and a quoted path is kept as written, so it never matches the allowlist.
 */
function renamedFrom(patch: string): string[] {
  return patch.split("\n").filter((l) => l.startsWith("rename from ")).map((l) => l.slice("rename from ".length).replace(/\r$/, ""));
}

function lockedPackageFieldsChanged(before: string | undefined, after: string | undefined): boolean {
  try {
    const a = JSON.parse(before ?? "{}") as Record<string, unknown>;
    const b = JSON.parse(after ?? "") as Record<string, unknown>;
    return LOCKED_PACKAGE_FIELDS.some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  } catch {
    return true;
  }
}

async function refuse(store: GraphStore, input: PatchInput, refused: string[], reason: string): Promise<PatchOutcome> {
  const findingId = randomUUID();
  await store.addNode({
    id: findingId,
    graph: "exploration",
    kind: "finding",
    title: `Refused ${input.role.kind} patch for ${input.jobId}: ${reason}`,
    payload: { jobId: input.jobId, role: input.role.kind, refusedPaths: refused, reason },
  });
  return { applied: false, refused, reason, findingId };
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}
