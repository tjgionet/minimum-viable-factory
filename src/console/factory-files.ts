// J-179, J-191: the factory's own files on its main, by the shape of their path, without a credential. A text is kept for
// as long as its file does not change. Tests: tests/J-179, tests/J-191.

export type FactoryFetch = (url: string, init?: any) => Promise<any>;
/** The files whose path has a shape, in path order: the shape's first group as the ID, and the text. */
export type ReadShape = (shape: RegExp) => Promise<{ id: string; text: string }[]>;

/** Reads main as it is now. Every shape asked of one result is read from the same list of files. */
export function factoryFiles(o: { fetch: FactoryFetch; factoryRepository: string }): () => Promise<ReadShape> {
  const texts = new Map<string, Promise<string>>();
  const raw = (path: string, sha: string) => {
    const key = `${path}@${sha}`;
    let t = texts.get(key);
    if (t === undefined) {
      t = o.fetch(`https://raw.githubusercontent.com/${o.factoryRepository}/main/${path}`, { method: "GET" }).then(async (res: any) => {
        if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
        return String(await res.text());
      });
      t.catch(() => texts.delete(key));
      texts.set(key, t);
    }
    return t;
  };
  return async () => {
    const res = await o.fetch(`https://api.github.com/repos/${o.factoryRepository}/git/trees/main?recursive=1`, { method: "GET", headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for the factory's files`);
    const tree = (await res.json()) as { tree?: { path?: unknown; sha?: unknown }[]; truncated?: unknown };
    if (!Array.isArray(tree.tree) || tree.truncated === true) throw new Error("GitHub did not list all of the factory's files");
    const files = tree.tree.map((f) => ({ path: String(f.path), sha: String(f.sha) })).sort((a, b) => (a.path < b.path ? -1 : 1));
    return (shape: RegExp) => Promise.all(files.flatMap((f) => { const m = shape.exec(f.path); return m === null ? [] : [raw(f.path, f.sha).then((text) => ({ id: m[1]!, text }))]; }));
  };
}
