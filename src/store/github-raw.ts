// A product repository's state/ files, read from GitHub's raw content host with a plain GET and no credential, so
// that front, which holds no GitHub credential (ADR-0021), can show a public product's records (J-705, ADR-0022).
import { isStateFile, type StateFile } from "./records.ts";

const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const REF = /^[A-Za-z0-9._\/-]{1,200}$/;

/** Returns a reader of one state file: its text, or undefined if the repository has none at the ref. */
export function githubStateReader(o: { fetch: (url: string, init?: any) => Promise<any>; repository: string; ref: string }) {
  if (!REPOSITORY.test(o.repository) || o.repository.split("/").some((p) => p === "." || p === "..")) {
    throw new Error(`state repository must be owner/name, got "${o.repository}"`);
  }
  if (!REF.test(o.ref) || o.ref.includes("..") || o.ref.startsWith("/") || o.ref.endsWith("/")) throw new Error(`state ref must be a plain ref, got "${o.ref}"`);
  return async (file: StateFile): Promise<string | undefined> => {
    if (!isStateFile(file)) throw new Error(`not a state file: ${JSON.stringify(file)}`);
    const url = `https://raw.githubusercontent.com/${o.repository}/${o.ref}/state/${file}`;
    const res = await o.fetch(url, { method: "GET" });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for state/${file}`);
    return String(await res.text());
  };
}
