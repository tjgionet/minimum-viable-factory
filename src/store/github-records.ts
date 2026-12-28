// A product's records, kept in its own repository (ADR-0022 point 3; PRD-002 J-201, J-202; PRD-001 J-103, J-104).
//
// Where they live: state/*.jsonl, the same append-only JSON Lines the file store writes (src/store/records.ts), on
// the branch RECORDS_BRANCH ("factory-state") of the product repository, not on its main. Why a branch of its own:
//   - The product's main changes only through pull requests the gate merges once the product's checks pass. A record
//     is not code: it needs no pull request, and must not start the product's CI, which runs on main and on pull
//     requests only.
//   - Only the gate writes it, by direct commits through GitHub's git data API with the gate app's token for that
//     one repository (src/gate/product-records.ts). The owner's ruleset on the branch lets only the gate app update it
//     and refuses force pushes and deletion (SETUP.md), so its history is the record's own audit trail.
//   - The console's status page already reads a product's records from it (src/store/github-raw.ts, STATUS_REF).
// Appending is a compare-and-swap on the branch head: each append is one commit whose parent is the head it read,
// and the branch moves only as a fast-forward (force: false), or is created only if it does not exist. If another
// writer moved it first, GitHub refuses, and the append is computed again from the new head; it never overwrites.
// Every record goes through the store's rules in memory first, and the whole new state is replayed before it is
// committed, so a record that breaks a rule is never written.
// Tests: tests/J-106/product-records.test.ts.
import { applyRecord, fileOf, STATE_FILES, isStateFile, type ReadState, type StateFile, type StateRecord } from "./records.ts";
import type {
  ClaimRecord, DependencyChange, EdgeQuery, EscalationRecord, OutcomesRecord, RunRecord, Evidence, GraphEdge, GraphName, GraphNode, GraphStore, NewNode, NodeStatus,
} from "./graph-store.ts";

/** The product repository's branch that holds its records. Only the gate writes it. */
export const RECORDS_BRANCH = "factory-state";
const DIR = "state";
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

/** A call to one repository's REST API, by path under /repos/<owner>/<name>. */
export type RepoCall = (path: string, init?: { method?: string; body?: unknown }) => Promise<Response>;

/** The records at the branch's head: its commit and tree (none if the branch does not exist yet) and each file's text. */
export interface RecordsSnapshot {
  head?: string;
  tree?: string;
  texts: Map<StateFile, string>;
}

/** Reads a product repository's records at its records branch's head, through GitHub's API, with no credential. */
export function githubApiCall(fetch: (url: string, init?: any) => Promise<Response>, repository: string, token?: string): RepoCall {
  // The run's own read-only token, when given, so reads count against its limit, not the shared anonymous one.
  const auth: Record<string, string> = token !== undefined && token.trim() !== "" ? { authorization: `Bearer ${token.trim()}` } : {};
  if (!REPOSITORY.test(repository) || repository.split("/").some((p) => p === "." || p === "..")) throw new Error(`not owner/name: ${JSON.stringify(repository)}`);
  return (path, init = {}) => {
    if ((init.method ?? "GET") !== "GET") throw new Error("a reader only reads");
    return fetch(`https://api.github.com/repos/${repository}${path}`, {
      method: "GET",
      headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-records", ...auth },
    });
  };
}

async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) throw new Error(`GitHub refused reading ${what} (${res.status})`);
  return (await res.json()) as T;
}

/** The records at the head of RECORDS_BRANCH: one consistent commit, read tree first, then each file's blob. */
export async function readRecords(call: RepoCall): Promise<RecordsSnapshot> {
  const ref = await call(`/git/ref/heads/${RECORDS_BRANCH}`);
  if (ref.status === 404) return { texts: new Map() };
  const head = (await json<{ object: { sha: string } }>(ref, `the ${RECORDS_BRANCH} branch`)).object.sha;
  const tree = (await json<{ tree: { sha: string } }>(await call(`/git/commits/${head}`), `the ${RECORDS_BRANCH} commit`)).tree.sha;
  const listing = await json<{ tree: { path: string; type: string; sha: string }[]; truncated?: boolean }>(
    await call(`/git/trees/${tree}?recursive=1`), `the ${RECORDS_BRANCH} tree`);
  if (listing.truncated) throw new Error(`the ${RECORDS_BRANCH} tree is too large to read whole`);
  const texts = new Map<StateFile, string>();
  for (const e of listing.tree) {
    const name = e.path.startsWith(`${DIR}/`) ? e.path.slice(DIR.length + 1) : undefined;
    if (e.type !== "blob" || !isStateFile(name)) continue;
    const blob = await json<{ content: string; encoding: string }>(await call(`/git/blobs/${e.sha}`), e.path);
    if (blob.encoding !== "base64") throw new Error(`${e.path} came back as ${blob.encoding}, not base64`);
    texts.set(name, Buffer.from(blob.content, "base64").toString("utf8"));
  }
  return { head, tree, texts };
}

/** A store that applies each write to another store and keeps the record it would append. */
export class RecordingStore implements GraphStore {
  readonly #base: GraphStore;
  readonly records: StateRecord[] = [];

  constructor(base: GraphStore) {
    this.#base = base;
  }

  async #write(op: StateRecord): Promise<void> {
    await applyRecord(this.#base, op);
    this.records.push(structuredClone(op));
  }

  addNode(node: NewNode) { return this.#write({ op: "node", node: { ...node, status: node.status ?? "open" } }); }
  setStatus(id: string, status: NodeStatus) { return this.#write({ op: "status", id, status }); }
  addEdge(edge: GraphEdge) { return this.#write({ op: "edge", edge }); }
  recordEvidence(evidence: Evidence) { return this.#write({ op: "evidence", evidence }); }
  recordDependencyChange(change: DependencyChange) { return this.#write({ op: "dependency", change }); }
  recordRun(run: RunRecord) { return this.#write({ op: "run", run }); }
  recordOutcomes(outcomes: OutcomesRecord) { return this.#write({ op: "outcomes", outcomes }); }
  recordClaim(claim: ClaimRecord) { return this.#write({ op: "claim", claim }); }
  releaseClaim(id: string, r: { releasedAt: Date; reportedSuccess: boolean }) {
    return this.#write({ op: "release-claim", id, releasedAt: r.releasedAt, reportedSuccess: r.reportedSuccess });
  }
  recordEscalation(escalation: EscalationRecord) { return this.#write({ op: "escalation", escalation }); }
  resolveEscalation(id: string, r: { resolvedAt: Date; changedOutcome: boolean }) {
    return this.#write({ op: "resolve-escalation", id, resolvedAt: r.resolvedAt, changedOutcome: r.changedOutcome });
  }
  async addAnchor(nodeId: string, assetRef: string) {
    if ((await this.#base.listAnchors(nodeId)).includes(assetRef)) return;
    return this.#write({ op: "anchor", nodeId, assetRef });
  }

  getNode(id: string): Promise<GraphNode | undefined> { return this.#base.getNode(id); }
  listNodes(query: { graph?: GraphName; kind?: string }) { return this.#base.listNodes(query); }
  listEdges(query: EdgeQuery) { return this.#base.listEdges(query); }
  listEvidence(testNode: string) { return this.#base.listEvidence(testNode); }
  listDependencyChanges() { return this.#base.listDependencyChanges(); }
  listAnchors(nodeId: string) { return this.#base.listAnchors(nodeId); }
  listRuns() { return this.#base.listRuns(); }
  listEscalations() { return this.#base.listEscalations(); }
  listClaims() { return this.#base.listClaims(); }
  listOutcomes() { return this.#base.listOutcomes(); }
}

export interface AppendOptions<T> {
  /** Builds the store the change runs against from the records' texts: the product's jobs, then its records. */
  open(read: ReadState): Promise<GraphStore>;
  /** The change, through the store's rules. What it writes is appended; if it writes nothing, nothing is committed. */
  change(store: GraphStore): Promise<T>;
  /** The commit message. */
  message: string;
  /** How many times to compute the change again when another writer moved the branch first. */
  attempts?: number;
  /** Waits before asking GitHub again (J-215). */
  wait?(ms: number): Promise<void>;
  /**
   * J-404: other files to commit under state/ with the change, given its result (a run's trace content, for one):
   * plain files, never replayed into the store. With no record written and no file, nothing is committed.
   */
  extraFiles?(result: T): { path: string; content: string }[];
}

/**
 * J-215: asks again when GitHub fails at what changes no record: a read, or a new tree or commit, which nothing points to
 * until the branch moves. GitHub has also refused (422) a sound new tree that it then took. Moving the branch may have
 * landed, so it is asked once.
 */
function askAgain(call: RepoCall, wait: (ms: number) => Promise<void>): RepoCall {
  return async (path, init) => {
    const method = init?.method ?? "GET";
    const tree = method === "POST" && path === "/git/trees";
    const safe = method === "GET" || tree || (method === "POST" && path === "/git/commits");
    for (let asked = 1; ; asked++) {
      const res = await call(path, init);
      if (!safe || asked >= 3 || !(res.status >= 500 || (tree && res.status === 422))) return res;
      await wait(2000 * asked);
    }
  };
}

/**
 * Appends what `change` writes to the records, as one commit on RECORDS_BRANCH whose parent is the head it read.
 * Retries from the new head when another writer moved the branch first; never overwrites.
 */
export async function appendRecords<T>(repo: RepoCall, o: AppendOptions<T>): Promise<{ result: T; commit?: string; records: StateRecord[] }> {
  const call = askAgain(repo, o.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))));
  const attempts = o.attempts ?? 5;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const snap = await readRecords(call);
    const store = new RecordingStore(await o.open((f) => snap.texts.get(f)));
    const result = await o.change(store);
    const extra = (o.extraFiles?.(result) ?? []).filter((f) => /^traces\/[A-Za-z0-9._-]+\.json$/.test(f.path));
    if (store.records.length === 0 && extra.length === 0) return { result, records: [] };

    const texts = new Map(snap.texts);
    for (const op of store.records) {
      const file = fileOf(op);
      const old = texts.get(file) ?? "";
      texts.set(file, `${old}${old !== "" && !old.endsWith("\n") ? "\n" : ""}${JSON.stringify(op)}\n`);
    }
    // The whole new state must replay through the same rules before it is committed.
    await o.open((f) => texts.get(f));

    const changed = STATE_FILES.filter((f) => texts.get(f) !== snap.texts.get(f));
    const tree = await call("/git/trees", {
      method: "POST",
      body: {
        ...(snap.tree ? { base_tree: snap.tree } : {}),
        tree: [
          ...changed.map((f) => ({ path: `${DIR}/${f}`, mode: "100644", type: "blob", content: texts.get(f)! })),
          ...extra.map((f) => ({ path: `${DIR}/${f.path}`, mode: "100644", type: "blob", content: f.content })),
        ],
      },
    });
    const treeSha = (await json<{ sha: string }>(tree, "the new tree")).sha;
    const commit = await call("/git/commits", { method: "POST", body: { message: o.message, tree: treeSha, parents: snap.head ? [snap.head] : [] } });
    const commitSha = (await json<{ sha: string }>(commit, "the new commit")).sha;
    const moved = snap.head
      ? await call(`/git/refs/heads/${RECORDS_BRANCH}`, { method: "PATCH", body: { sha: commitSha, force: false } })
      : await call("/git/refs", { method: "POST", body: { ref: `refs/heads/${RECORDS_BRANCH}`, sha: commitSha } });
    if (moved.ok) return { result, commit: commitSha, records: store.records };
    if (moved.status !== 422 && moved.status !== 409) throw new Error(`GitHub refused moving ${RECORDS_BRANCH} (${moved.status})`);
    // Another writer moved (or created) the branch first: compute the change again from its new head.
  }
  throw new Error(`${RECORDS_BRANCH} kept moving under ${attempts} attempts; nothing was written`);
}
