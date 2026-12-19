// J-706 fixture: a product repository (its state/ records, graph.md and prd/ files, merged pull requests and
// releases) and the factory's outcome files, as GitHub would serve them. Not a test file itself; the J-706 tests
// share it. Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// Required check: "unit". The product's graph.md says every job is "proven": that column is a cache and is never read.
//   PRD-001 -> outcomes/play.md    jobs J-1, J-2: both proven by their records. Delivered.
//             The outcome names the repository in other letter case, and has a Preview: line.
//   PRD-002 -> outcomes/extras.md  jobs J-3 (proven) and J-4 (its latest unit run failed): not delivered.
//   PRD-003 -> outcomes/elsewhere.md  job J-6, proven, but the outcome names another repository: not delivered.
// Merged pull requests: #11 has J-1's commit as its head; #12 has J-2's commit as its merge commit; #13 is J-3's,
// #14 is J-6's, #15 is unrelated. Releases: v0.9.0 before #12 merged, v1.0.0 after it, v1.1.0 later still.
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileGraphStore } from "../../src/store/file.ts";

export const T0 = new Date("2026-12-18T12:00:00Z");
export const REPO = "acme/widget";
export const FACTORY = "tjgionet/minimum-viable-factory";
export const REQ = ["unit"] as const;
const H = 3_600_000;
export const at = (hoursBefore: number) => new Date(T0.getTime() - hoursBefore * H);

export const C0 = "0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a";
export const C1 = "1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b";
export const C2 = "2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c";
export const C3 = "3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d";
export const C4 = "4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e";
export const C4_OLD = "4f4f4f4f4f4f4f4f4f4f4f4f4f4f4f4f4f4f4f4f";
export const C6 = "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a";

export const HOSTILE_JOB_TITLE = `Show the board <img src=x onerror=alert(1)>`;
export const HOSTILE_DONE = `The child sees "You won" <script>alert(4)</script>`;
export const HOSTILE_PR_TITLE = `Start a game <b onmouseover=alert(6)>now</b>`;
export const PREVIEW = "https://preview.example.com/play?x=1&y=2";
export const PREVIEW_ESCAPED = "https://preview.example.com/play?x=1&#38;y=2";
export const PR = (n: number) => `https://github.com/acme/widget/pull/${n}`;
export const RELEASE = (tag: string) => `https://github.com/acme/widget/releases/tag/${tag}`;

/** Writes the fixture state into a new directory and returns it. */
export async function fixtureState(): Promise<string> {
  const dir = join(mkdtempSync(join(tmpdir(), "j706-")), "state");
  const s = await FileGraphStore.open(dir);
  const job = async (id: string, title: string, test: string) => {
    await s.addNode({ id, graph: "prd", kind: "job", title });
    await s.addNode({ id: test, graph: "exploration", kind: "test", title: `test of ${id}` });
    await s.addEdge({ src: test, dst: id, kind: "proves" });
  };
  const run = (test: string, hours: number, passed: boolean, commit: string) =>
    s.recordEvidence({ testNode: test, checkType: "unit", runAt: at(hours), passed, commit, runLink: `https://github.com/acme/widget/actions/runs/${Math.round(hours * 10)}` });

  await job("J-1", "Start a game", "T-1");
  await job("J-2", HOSTILE_JOB_TITLE, "T-2");
  await job("J-3", "Keep score", "T-3");
  await job("J-4", "Sound effects", "T-4");
  await job("J-6", "Elsewhere's job", "T-6");
  await s.addEdge({ src: "J-2", dst: "J-1", kind: "requires" });

  await run("T-1", 5, true, C1);
  await run("T-2", 6, false, C0);
  await run("T-2", 4, true, C2);
  await run("T-3", 3, true, C3);
  // J-4: its status field says proven and an older run passed; its latest run failed.
  await s.setStatus("J-4", "proven");
  await run("T-4", 5, true, C4_OLD);
  await run("T-4", 2, false, C4);
  await run("T-6", 3, true, C6);
  return dir;
}

export const GRAPH_MD = `# Graph

The product's PRD graph. Status is a cache: the factory's proof query decides what is proven.

## Outcomes

| ID | Outcome | Factory outcome |
|---|---|---|
| [PRD-001](prd/PRD-001-play.md) | Play a game | outcomes/play.md |
| [PRD-002](prd/PRD-002-extras.md) | Extras | \`outcomes/extras.md\` |
| [PRD-003](prd/PRD-003-elsewhere.md) | Elsewhere | outcomes/elsewhere.md |

## Jobs

| Job | Title | Requires | Anchors | Status |
|---|---|---|---|---|
| J-1 | Start a game | | \`src/\` | proven |
| J-2 | Show the board | J-1 | \`src/\` | proven |
| J-3 | Keep score | | \`src/\` | proven |
| J-4 | Sound effects | J-3 | \`src/\` | proven |
| J-6 | Elsewhere's job | | \`src/\` | proven |
`;

const prd = (id: string, title: string, jobs: [string, string][]) => `# ${id}: ${title}

Outcome: outcomes/x.md in ${FACTORY}, approved by the owner.
Personas: children

## Done when
- something

## Jobs

${jobs.map(([j, t]) => `### ${j} ${t}\nRequires: none. Anchors: \`src/\`.\n\n- a criterion\n`).join("\n")}`;

export const PRD_FILES: Record<string, string> = {
  "prd/PRD-001-play.md": prd("PRD-001", "Play a game", [["J-1", "Start a game"], ["J-2", HOSTILE_JOB_TITLE]]),
  "prd/PRD-002-extras.md": prd("PRD-002", "Extras", [["J-3", "Keep score"], ["J-4", "Sound effects"]]),
  "prd/PRD-003-elsewhere.md": prd("PRD-003", "Elsewhere", [["J-6", "Elsewhere's job"]]),
};

export const PLAY_MD = `# Play a game & <win>

Personas: children
Repository: Acme/Widget
Preview: ${PREVIEW}

A child plays a game.

## Done when
- A child can start a game with one tap
- ${HOSTILE_DONE}
`;

export const OUTCOME_FILES: Record<string, string> = {
  "outcomes/play.md": PLAY_MD,
  "outcomes/extras.md": `# Extras\n\nPersonas: children\nRepository: acme/widget\nPreview: https://preview.example.com/extras\n\n## Done when\n- Scores are kept\n`,
  "outcomes/elsewhere.md": `# Elsewhere\n\nPersonas: children\nRepository: acme/other\nPreview: https://preview.example.com/elsewhere\n\n## Done when\n- Something else\n`,
};

/** Merged pull requests, as the source maps them. */
export const PULLS = [
  { number: 15, title: "Unrelated", url: PR(15), headSha: "9".repeat(40), mergeCommitSha: "8".repeat(40), mergedAt: at(1).toISOString() },
  { number: 14, title: "Elsewhere", url: PR(14), headSha: C6, mergeCommitSha: "7".repeat(40), mergedAt: at(2.5).toISOString() },
  { number: 13, title: "Keep score", url: PR(13), headSha: C3, mergeCommitSha: "6".repeat(40), mergedAt: at(2.5).toISOString() },
  { number: 12, title: "Show the board", url: PR(12), headSha: "5".repeat(40), mergeCommitSha: C2, mergedAt: at(3.5).toISOString() },
  { number: 11, title: HOSTILE_PR_TITLE, url: PR(11), headSha: C1, mergeCommitSha: "4".repeat(40), mergedAt: at(4.5).toISOString() },
];

/** Published releases, as the source maps them. */
export const RELEASES = [
  { tag: "v1.1.0", name: "v1.1.0", url: RELEASE("v1.1.0"), publishedAt: at(1).toISOString() },
  { tag: "v0.9.0", name: "v0.9.0", url: RELEASE("v0.9.0"), publishedAt: at(4).toISOString() },
  { tag: "v1.0.0", name: "First <i>release</i>", url: RELEASE("v1.0.0"), publishedAt: at(3).toISOString() },
];

/** The product's state as a J-705 StatusSource, from a state directory. */
export function statusSource(dir: string) {
  return {
    async stateFile(name: string) {
      const p = join(dir, name);
      return existsSync(p) ? readFileSync(p, "utf8") : undefined;
    },
    async actionsRuns() { return []; },
  };
}

/** A ResultSource over the fixture, with overrides. Counts its reads. */
export function resultSource(o: {
  graph?: string; prds?: Record<string, string>; outcomes?: Record<string, string>; pulls?: unknown[]; releases?: unknown[];
} = {}) {
  const reads: string[] = [];
  const graph = o.graph ?? GRAPH_MD;
  const prds = o.prds ?? PRD_FILES;
  const outcomes = o.outcomes ?? OUTCOME_FILES;
  return {
    reads,
    source: {
      async productFile(path: string) {
        reads.push(path);
        return path === "graph.md" ? graph : prds[path];
      },
      async outcomeFile(path: string) {
        reads.push(path);
        return outcomes[path];
      },
      async mergedPulls() {
        reads.push("pulls");
        return structuredClone(o.pulls ?? PULLS) as any[];
      },
      async releases() {
        reads.push("releases");
        return structuredClone(o.releases ?? RELEASES) as any[];
      },
    },
  };
}
