// J-183 (ADR-0022): whether the template repository, which GitHub fills a new project's repository from, holds
// product-template/. Reads only. Tests: tests/J-183.
const FIX = "Run: npm run setup:template -- --apply";

/** tree is product-template's git tree: two folders with the same files have the same one. undefined means they agree. */
export async function templateProblem(o: { fetch: (url: string, init?: any) => Promise<any>; repository: string; tree: string }): Promise<string | undefined> {
  const res = await o.fetch(`https://api.github.com/repos/${o.repository}/commits/main`, { headers: { accept: "application/vnd.github+json" } });
  if (res.status === 404) return `${o.repository} does not exist. ${FIX}`;
  if (!res.ok) return `${o.repository} could not be read: GitHub answered ${res.status}.`;
  const sha = (await res.json())?.commit?.tree?.sha;
  if (typeof sha !== "string") return `${o.repository} could not be read: GitHub's answer had no tree.`;
  return sha === o.tree ? undefined : `${o.repository} does not hold product-template/ as it is here, so a new project would start with other files. ${FIX}`;
}
