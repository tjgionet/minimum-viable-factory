// node src/outcomes/products-cli.ts
// J-174: prints each product that has started, one a line, for the evidence sweep. One it cannot tell is printed too, so
// its own steps report the trouble. Reads only.
import { readdirSync, readFileSync } from "node:fs";
import { productRepositories, productStarted } from "./products.ts";

const dir = new URL("../../outcomes/", import.meta.url);
const token = process.env["GITHUB_TOKEN"]?.trim();
for (const repository of productRepositories(readdirSync(dir).filter((f) => f.endsWith(".md")).sort().map((f) => readFileSync(new URL(f, dir), "utf8")))) {
  const started = await productStarted({ fetch: globalThis.fetch, repository, ...(token ? { token } : {}) })
    .catch((e: Error) => { console.error(e.message); return true; });
  if (started) console.log(repository);
  else console.error(`${repository} has no graph.md yet: nothing to record.`);
}
