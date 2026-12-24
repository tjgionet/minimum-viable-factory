// Enterprise requirements reach every job (PRD-006, J-601; ADR-0016; kit E14).
// Each requirement lives in enterprise/<ID>/requirement.json with a title, owner, scope, status, and statement, next
// to its own locked tests. In-force requirements are loaded as enterprise requirement nodes; drafts are not. A
// requirement the loader cannot read stops the load instead of being dropped. J-162 (kit 0.20.0): nothing holds
// another, so no requirement attaches to a job; each is checked as itself on the product's main (J-137).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { GraphStore } from "../store/graph-store.ts";

export interface RequirementFile {
  id: string;
  title: string;
  owner: string;
  scope: string;
  status: "in-force" | "draft";
  statement: string;
}

const ID = /^ER-\d{3,}$/;

/** Reads every requirement folder. Throws, naming the folder, if any requirement cannot be read. */
export function readRequirements(dir: string): RequirementFile[] {
  if (!existsSync(dir)) return [];
  const out: RequirementFile[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const folder = entry.name;
    const file = join(dir, folder, "requirement.json");
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      throw new Error(`enterprise requirement ${folder}: cannot read ${file}: ${(err as Error).message}`);
    }
    out.push(validate(folder, raw));
  }
  return out;
}

function validate(folder: string, raw: unknown): RequirementFile {
  const fail = (why: string): never => { throw new Error(`enterprise requirement ${folder}: ${why}`); };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) fail("requirement.json is not an object");
  const r = raw as Record<string, unknown>;
  const text = (key: string): string => {
    const v = r[key];
    if (typeof v !== "string" || v.trim() === "") fail(`${key} is missing or empty`);
    return v as string;
  };
  const id = r["id"] === undefined ? folder : text("id");
  if (id !== folder) fail(`id ${id} does not match its folder`);
  if (!ID.test(id)) fail(`folder name is not an ER-NNN id`);
  const status = text("status");
  if (status !== "in-force" && status !== "draft") fail(`status must be in-force or draft, not ${status}`);
  return { id, title: text("title"), owner: text("owner"), scope: text("scope"), status: status as RequirementFile["status"], statement: text("statement") };
}

/** Loads the in-force requirements not yet in the store. All are read first, so a bad one loads nothing. */
export async function loadRequirements(store: GraphStore, dir: string): Promise<string[]> {
  const added: string[] = [];
  for (const r of readRequirements(dir).filter((r) => r.status === "in-force")) {
    if (await store.getNode(r.id)) continue;
    await store.addNode({
      id: r.id,
      graph: "enterprise",
      kind: "requirement",
      title: r.title,
      payload: { owner: r.owner, scope: r.scope, statement: r.statement, applies_to: "all" },
    });
    added.push(r.id);
  }
  return added;
}
