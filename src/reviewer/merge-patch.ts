// J-110 (ADR-0030): what the reporter's job hands the gate's job: the groups it proposes for one product. The gate
// decodes it strictly and checks every group again as it merges (src/gate/design-records.ts merge).
// Tests: tests/J-110/merge-run.test.ts.
export interface MergePatch { repository: string; groups: string[][] }

const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_GROUPS = 200;

export function encodeMergePatch(patch: MergePatch): string {
  return Buffer.from(JSON.stringify(patch), "utf8").toString("base64");
}

export function decodeMergePatch(text: string): MergePatch {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error("the merge is not one base64 line");
  let v: any;
  try {
    v = JSON.parse(Buffer.from(text, "base64").toString("utf8"));
  } catch {
    throw new Error("the merge is not JSON");
  }
  if (typeof v !== "object" || v === null || Array.isArray(v) || JSON.stringify(Object.keys(v).sort()) !== '["groups","repository"]') {
    throw new Error("the merge does not have exactly its fields");
  }
  if (typeof v.repository !== "string" || !REPOSITORY.test(v.repository)) throw new Error("the merge's repository is not owner/name");
  if (!Array.isArray(v.groups) || v.groups.length > MAX_GROUPS) throw new Error("the merge's groups are not a list");
  for (const g of v.groups) {
    if (!Array.isArray(g) || !g.every((id) => typeof id === "string" && UUID.test(id))) throw new Error("a group is not a list of finding IDs");
  }
  return v as MergePatch;
}
