// J-174 (ADR-0022): the products the factory holds, one per repository its outcomes name. Tests: tests/J-174.
import { outcomeRepository } from "../product-owner/product-owner.ts";

/** Once each (GitHub's names are case-insensitive), in order, first spelling kept. */
export function productRepositories(outcomeTexts: readonly string[]): string[] {
  const out = new Map<string, string>();
  for (const t of outcomeTexts) {
    const r = outcomeRepository(t);
    if (r !== undefined && !out.has(r.toLowerCase())) out.set(r.toLowerCase(), r);
  }
  return [...out.values()];
}

/** Whether the product's main has a graph.md yet: its first jobs bring it. Throws when GitHub's answers do not settle it. */
export async function productStarted(o: { fetch: (url: string, init?: any) => Promise<any>; repository: string; token?: string }): Promise<boolean> {
  const init = { method: "GET", headers: { "user-agent": "factory", ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) } };
  const graph = await o.fetch(`https://raw.githubusercontent.com/${o.repository}/HEAD/graph.md`, init);
  if (graph.ok) return true;
  if (graph.status !== 404) throw new Error(`GitHub answered ${graph.status} for ${o.repository}'s graph.md`);
  const repository = await o.fetch(`https://api.github.com/repos/${o.repository}`, init);
  if (!repository.ok) throw new Error(`GitHub answered ${repository.status} for the repository ${o.repository}`);
  return false;
}
