// What the owner is shown before approving an outcome, and the hash of it (J-703, ADR-0014 point 1). Shared by front,
// which shows it, and pusher, which checks the approval against it. Tests: tests/J-703/pusher.test.ts.
import { createHash } from "node:crypto";

export const sha256Hex = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** The diff the owner is shown: the whole file, added. */
export function newFileDiff(path: string, content: string): string {
  const endsWithNewline = content.endsWith("\n");
  const lines = (endsWithNewline ? content.slice(0, -1) : content).split("\n");
  const range = lines.length === 1 ? "+1" : `+1,${lines.length}`;
  return `--- /dev/null\n+++ b/${path}\n@@ -0,0 ${range} @@\n${lines.map((l) => `+${l}\n`).join("")}${endsWithNewline ? "" : "\\ No newline at end of file\n"}`;
}
