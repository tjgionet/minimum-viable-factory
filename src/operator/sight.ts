// J-242 (ADR-0056 points 1 and 6): what the operator can see: the tracked files of this factory and of the projects, as checkouts, and
// what the jobs of a run printed, for the runs it was told of and no other. Tests: tests/J-242.
import { execFile } from "node:child_process";
import { searchPlaces, type Checkout } from "../search/places.ts";
import type { Sight } from "./operate.ts";

const MATCHES = 200;
type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; json(): Promise<any>; text(): Promise<string> }>;

export function sightOf(o: { checkouts: readonly Checkout[]; runs: readonly string[]; fetch: Fetch; token: string }): Sight {
  const places = searchPlaces(o.checkouts), known = new Set(o.runs.map((r) => r.split("#")[0]!));
  const api = (path: string) => o.fetch(`https://api.github.com/repos/${path}`, { headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "factory", authorization: `Bearer ${o.token}` } });
  return {
    file(repository, path) {
      const dir = o.checkouts.find((c) => c.repository.toLowerCase() === repository.toLowerCase())?.dir;
      if (dir === undefined || path === "" || path.startsWith("-")) return Promise.resolve(undefined);
      // From the commit, so no link in a checkout leads out of it.
      return new Promise((done) => execFile("git", ["-C", dir, "show", `HEAD:${path}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 20_000 }, (e, out) => done(e === null ? out : undefined)));
    },
    async search(pattern) {
      const found = await places.grep(pattern);
      if (found === undefined) return undefined;
      return found.slice(0, MATCHES).map((m) => `${m.repository}:${m.path}:${m.line}: ${m.text.slice(0, 300)}`).join("\n") + (found.length > MATCHES ? `\n… and ${found.length - MATCHES} more` : "") || "No line matches.";
    },
    async run(link) {
      const run = link.split("#")[0]!, m = /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/actions\/runs\/([0-9]+)\/attempts\/([0-9]+)$/.exec(run);
      if (m === null || !known.has(run)) return undefined;
      const list = await api(`${m[1]}/actions/runs/${m[2]}/attempts/${m[3]}/jobs?per_page=100`);
      if (!list.ok) return undefined;
      const jobs = ((await list.json()).jobs as { id: number; name: string; conclusion: string | null }[]).filter((j) => j.conclusion !== "skipped");
      const failed = jobs.filter((j) => j.conclusion !== "success"), parts = [`Its jobs: ${jobs.map((j) => `${j.name}: ${j.conclusion ?? "not finished"}`).join("; ")}`];
      for (const j of (failed.length > 0 ? failed : jobs).slice(0, 4)) {
        const log = await api(`${m[1]}/actions/jobs/${j.id}/logs`);
        parts.push(`What ${j.name} printed last:\n${log.ok ? (await log.text()).slice(-7_000) : "It is not kept any more."}`);
      }
      return parts.join("\n\n");
    },
  };
}
