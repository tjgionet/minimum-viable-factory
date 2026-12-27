// J-137, J-165, J-179: the enterprise's requirements and the ADRs that bind products, parsed from their text. It reads no
// file, so the console can carry it; mandates.ts and architecture.ts read the files. Tests: tests/J-137, tests/J-165, tests/J-179.

export interface MandateCriterion { id: string; text: string; check: string }
export interface MandateConcept { id: string; text: string }
export interface EnterpriseMandate { id: string; title: string; scope: string; status: "in-force" | "draft"; criteria: MandateCriterion[]; concepts: MandateConcept[] }

/** One requirement.json. known: the checks a criterion may name; without it, any. */
export function parseRequirement(folder: string, text: string, known?: ReadonlySet<string>): EnterpriseMandate {
  const r = JSON.parse(text) as Record<string, unknown>;
  const id = String(r["id"] ?? folder);
  const list = (key: string) => (Array.isArray(r[key]) ? (r[key] as Record<string, unknown>[]) : []);
  const criteria = list("criteria").map((c) => {
    const cid = String(c["id"]), check = String(c["check"]);
    if (!new RegExp(`^${id}-C[0-9]{1,3}$`).test(cid)) throw new Error(`${id}: criterion ${cid} is not "${id}-C<n>"`);
    if (known !== undefined && !known.has(check)) throw new Error(`${cid}: no check named "${check}"`);
    return { id: cid, text: String(c["text"] ?? ""), check };
  });
  const concepts = list("concepts").map((c) => {
    const kid = String(c["id"]);
    if (!new RegExp(`^${id}-K[0-9]{1,3}$`).test(kid)) throw new Error(`${id}: concept ${kid} is not "${id}-K<n>"`);
    return { id: kid, text: String(c["text"] ?? "") };
  });
  const status = r["status"] === "in-force" ? "in-force" : "draft";
  return { id, title: String(r["title"] ?? id), scope: String(r["scope"] ?? ""), status, criteria, concepts };
}

/** Who may waive a requirement: its own owner. */
export function requirementOwner(folder: string, text: string): { id: string; owner: string } {
  const r = JSON.parse(text) as { id?: unknown; owner?: unknown };
  if (typeof r.owner !== "string" || r.owner.trim() === "") throw new Error(`${folder} has no owner`);
  return { id: String(r.id ?? folder), owner: r.owner };
}

/** True when the ADR has its own line "Binds: products". */
export const bindsProducts = (text: string): boolean => /^Binds:\s*products\s*$/im.test(text);

/** The "## On products" section of a binding ADR. taken: the IDs its other sections use. */
export function parseOnProducts(id: string, text: string, o: { taken?: Iterable<string>; known?: ReadonlySet<string> } = {}): EnterpriseMandate {
  const title = new RegExp(`^# ${id}:\\s*(.+?)\\s*$`, "m").exec(text)?.[1] ?? id;
  const m: EnterpriseMandate = { id, title, scope: "every-job", status: "in-force", criteria: [], concepts: [] };
  const section = /^## On products[ \t]*$([\s\S]*?)(?=^#{1,2}\s|(?![\s\S]))/m.exec(text)?.[1];
  if (section === undefined) throw new Error(`${id} binds products and has no "## On products" section`);
  const used = new Set(o.taken ?? []);
  for (const [, line] of section.matchAll(/^\s*-\s+(.*\S)\s*$/gm)) {
    const [, cid, kind, body] = new RegExp(`^(${id}-([CK])[0-9]{1,3})\\s+(.*)$`).exec(line!) ?? [];
    if (!cid || !body) throw new Error(`${id}: "${line}" does not start with "${id}-C<n>" or "${id}-K<n>"`);
    if (used.has(cid)) throw new Error(`${id}: ${cid} is used twice`);
    used.add(cid);
    if (kind === "K") { m.concepts.push({ id: cid, text: body }); continue; }
    const c = /^(.*?)\s*\[check:\s*([a-z-]+)\]$/.exec(body);
    if (!c) throw new Error(`${cid} names no check: end it with "[check: <name>]"`);
    if (o.known !== undefined && !o.known.has(c[2]!)) throw new Error(`${cid}: no check named "${c[2]}"`);
    m.criteria.push({ id: cid, text: c[1]!, check: c[2]! });
  }
  if (m.criteria.length + m.concepts.length === 0) throw new Error(`${id}'s "## On products" section lists nothing`);
  return m;
}
