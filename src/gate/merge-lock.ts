// J-219 (ADR-0054 point 4): one job at a time merges into a product's main. GitHub merges a pull request whatever main is by
// then, so two jobs that each passed on the same main could both merge. A branch that only one gate can create is the lock. It
// is held for the seconds a merge takes; one older than LOCK_MS was left by a gate that died, and is taken away.
// Tests: tests/J-219.
import type { RepositoryClient } from "./product-writer.ts";

export const LOCK_BRANCH = "factory/merging";
export const LOCK_MS = 120_000;

/** Takes the lock; undefined when another holds it. What it returns frees it. */
export async function mergeLock(c: RepositoryClient, main: string, now: () => Date, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<(() => Promise<void>) | undefined> {
  const tree = await c.call(`/git/commits/${main}`);
  if (!tree.ok) throw new Error(`GitHub refused reading ${main} (${tree.status})`);
  const made = await c.call("/git/commits", { method: "POST", body: { message: `merging ${now().toISOString()} ${crypto.randomUUID()}`, tree: ((await tree.json()) as { tree: { sha: string } }).tree.sha, parents: [main] } });
  if (!made.ok) throw new Error(`GitHub refused the lock's commit (${made.status})`);
  const mine = ((await made.json()) as { sha: string }).sha;
  const free = async () => { await c.call(`/git/refs/heads/${LOCK_BRANCH}`, { method: "DELETE" }); };
  for (let i = 0; i < 5; i++) {
    const res = await c.call("/git/refs", { method: "POST", body: { ref: `refs/heads/${LOCK_BRANCH}`, sha: mine } });
    if (res.status === 201) return free;
    if (res.status !== 422) throw new Error(`GitHub refused the lock (${res.status})`);
    const held = await c.call(`/git/ref/heads/${LOCK_BRANCH}`);
    if (held.ok) {
      const at = await c.call(`/git/commits/${((await held.json()) as { object: { sha: string } }).object.sha}`);
      const since = at.ok ? Date.parse(/^merging (\S+)/.exec(((await at.json()) as { message: string }).message)?.[1] ?? "") : NaN;
      if (now().getTime() - since > LOCK_MS) { await free(); continue; }
    }
    await wait(2000);
  }
  return undefined;
}
