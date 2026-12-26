// J-165 (ADR-0045 points 5 to 7): the architecture decisions that bind products, as mandates checked on each product's
// main. A binding ADR ("Binds: products") lists under "## On products" the criteria a product's files can show, each
// with its check, and concepts for the rest. Tests: tests/J-165.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAdrMandate } from "../consistency/adr-mandates.ts";
import { adrBindsProducts } from "../planning/constraints.ts";
import { MANDATE_CHECKS, type EnterpriseMandate } from "./mandates.ts";

function onProducts(id: string, title: string, text: string): EnterpriseMandate {
  const m: EnterpriseMandate = { id, title, scope: "every-job", status: "in-force", criteria: [], concepts: [] };
  const section = /^## On products[ \t]*$([\s\S]*?)(?=^#{1,2}\s|(?![\s\S]))/m.exec(text)?.[1];
  if (section === undefined) throw new Error(`${id} binds products and has no "## On products" section`);
  const used = new Set(parseAdrMandate(id, text).criteria.map((c) => c.id));
  for (const [, line] of section.matchAll(/^\s*-\s+(.*\S)\s*$/gm)) {
    const [, cid, kind, body] = new RegExp(`^(${id}-([CK])[0-9]{1,3})\\s+(.*)$`).exec(line!) ?? [];
    if (!cid || !body) throw new Error(`${id}: "${line}" does not start with "${id}-C<n>" or "${id}-K<n>"`);
    if (used.has(cid)) throw new Error(`${id}: ${cid} is used twice`);
    used.add(cid);
    if (kind === "K") { m.concepts.push({ id: cid, text: body }); continue; }
    const c = /^(.*?)\s*\[check:\s*([a-z-]+)\]$/.exec(body);
    if (!c) throw new Error(`${cid} names no check: end it with "[check: <name>]"`);
    if (!Object.hasOwn(MANDATE_CHECKS, c[2]!)) throw new Error(`${cid}: no check named "${c[2]}"`);
    m.criteria.push({ id: cid, text: c[1]!, check: c[2]! });
  }
  if (m.criteria.length + m.concepts.length === 0) throw new Error(`${id}'s "## On products" section lists nothing`);
  return m;
}

/** The binding ADRs under dir, in ID order; one that cannot be read throws, naming it. */
export function readArchitectureMandates(dir: string): EnterpriseMandate[] {
  const out: EnterpriseMandate[] = [];
  for (const file of readdirSync(dir).sort()) {
    const id = /^(ADR-[0-9]{4})-.*\.md$/.exec(file)?.[1];
    if (!id) continue;
    const text = readFileSync(join(dir, file), "utf8");
    if (adrBindsProducts(text)) out.push(onProducts(id, new RegExp(`^# ${id}:\\s*(.+?)\\s*$`, "m").exec(text)?.[1] ?? id, text));
  }
  return out;
}
