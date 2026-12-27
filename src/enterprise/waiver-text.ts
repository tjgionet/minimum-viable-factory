// J-166 (ADR-0016 point 3): the owner's waivers, parsed from the file's text. It reads no file, so the console can carry
// it; waivers.ts reads the file. Tests: tests/J-166, tests/J-179.

export interface MandateWaiver { mandate: string; product: string; approvedBy: string; reason: string; expires: string }

const FIELDS = ["mandate", "product", "approvedBy", "reason", "expires"] as const;
const PRODUCT = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
export const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

/** The waivers, expired ones too. One that is not whole throws, naming its mandate. */
export function parseWaivers(text: string, owners: ReadonlyMap<string, string>): MandateWaiver[] {
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error("the waivers file is not a list");
  const seen = new Set<string>();
  return list.map((entry: unknown) => {
    const w = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
    const refuse = (why: string): never => { throw new Error(`the waiver of ${String(w["mandate"])} ${why}`); };
    for (const f of FIELDS) if (typeof w[f] !== "string" || w[f].trim() === "") refuse(`has no ${f}`);
    for (const k of Object.keys(w)) if (!(FIELDS as readonly string[]).includes(k)) refuse(`has a field "${k}", which a waiver does not have`);
    const v = w as unknown as MandateWaiver;
    if (!owners.has(v.mandate)) refuse("names no mandate");
    if (owners.get(v.mandate) !== v.approvedBy) refuse(`is approved by ${v.approvedBy}, and its owner is ${owners.get(v.mandate)}`);
    if (!PRODUCT.test(v.product)) refuse(`names no product, owner/name: "${v.product}"`);
    if (!isDay(v.expires)) refuse(`has no expiry day, YYYY-MM-DD: "${v.expires}"`);
    const key = `${v.mandate} ${v.product.toLowerCase()}`;
    if (seen.has(key)) refuse(`is there twice for ${v.product}`);
    seen.add(key);
    return v;
  });
}

/** This product's waivers that have not expired, by mandate. One ends when its expiry day starts, UTC. */
export function waiversFor(waivers: readonly MandateWaiver[], product: string, now: Date): Map<string, MandateWaiver> {
  return new Map(waivers.filter((w) => w.product.toLowerCase() === product.toLowerCase() && now.getTime() < Date.parse(w.expires)).map((w) => [w.mandate, w]));
}
