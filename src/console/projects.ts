// J-178 (ADR-0022, ADR-0049): the projects the console shows: every product repository the factory's outcomes name, and
// every one with a budget. Read from the factory's public main with no credential, which front does not hold (ADR-0021).
// Tests: tests/J-178.
import { productRepositories } from "../outcomes/products.ts";
import { parseBudgets, type BudgetApproval } from "../run/month-budget.ts";

/** One page asks for the same files several times, and GitHub limits requests made without a credential. */
const KEEP_MS = 60_000;

export function githubProjects(o: { fetch: (url: string, init?: any) => Promise<any>; factoryRepository: string }): { list(): Promise<string[]>; budgets(): Promise<BudgetApproval[]> } {
  const raw = async (path: string): Promise<string | undefined> => {
    const res = await o.fetch(`https://raw.githubusercontent.com/${o.factoryRepository}/main/${path}`, { method: "GET" });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
    return String(await res.text());
  };
  const kept = <T>(read: () => Promise<T>) => {
    let last: { at: number; value: Promise<T> } | undefined;
    return (): Promise<T> => {
      if (last === undefined || Date.now() - last.at > KEEP_MS) {
        const next = { at: Date.now(), value: read() };
        next.value.catch(() => { if (last === next) last = undefined; });
        last = next;
      }
      return last.value;
    };
  };
  const budgets = kept(async () => {
    const text = await raw("enterprise/budgets.json");
    return text === undefined ? [] : parseBudgets(text);
  });
  const list = kept(async () => {
    const res = await o.fetch(`https://api.github.com/repos/${o.factoryRepository}/contents/outcomes`, {
      method: "GET", headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for the outcomes`);
    const files = (await res.json()) as { name?: unknown }[];
    if (!Array.isArray(files)) throw new Error("GitHub's list of outcomes is not a list");
    const names = files.map((f) => String(f?.name ?? "")).filter((n) => /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/.test(n));
    const [texts, approved] = await Promise.all([Promise.all(names.map((n) => raw(`outcomes/${n}`))), budgets()]);
    const all = [...productRepositories(texts.filter((t): t is string => t !== undefined)), ...approved.map((b) => b.product)];
    return [...new Map([...all].reverse().map((r) => [r.toLowerCase(), r])).values()].reverse();
  });
  return { list, budgets };
}
