// ER-001 No secrets committed (PRD-001, J-603). Scans the lines a patch adds for secret-shaped strings. A finding
// names the file, the line in the new file, and the kind of secret, never the secret itself.

export interface SecretFinding {
  file: string;
  line: number;
  kind: string;
}

// Checked in order; a line yields at most one finding, for the first kind that matches.
const PATTERNS: [string, RegExp][] = [
  ["private-key", /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/],
  ["aws-access-key", /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/],
  ["github-token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/],
  ["anthropic-key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["openai-key", /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}/],
  ["slack-token", /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ["stripe-key", /\b[rs]k_live_[A-Za-z0-9]{20,}\b/],
  ["google-api-key", /\bAIza[0-9A-Za-z_-]{35}\b/],
];

export function findSecrets(patch: string): SecretFinding[] {
  const out: SecretFinding[] = [];
  let file = "";
  let line = 0;
  for (const raw of patch.split("\n")) {
    const text = raw.replace(/\r$/, "");
    if (text.startsWith("+++ ")) {
      file = text.slice(4).replace(/^b\//, "");
      continue;
    }
    if (text.startsWith("--- ") || text.startsWith("diff --git ")) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      line = Number(hunk[1]) - 1;
      continue;
    }
    if (text.startsWith("+")) {
      line++;
      const hit = PATTERNS.find(([, re]) => re.test(text));
      if (hit) out.push({ file, line, kind: hit[0] });
    } else if (text.startsWith(" ")) {
      line++;
    }
  }
  return out;
}

/** The secret-shaped strings in whole files. */
export function secretsIn(files: readonly { path: string; content: string }[]): SecretFinding[] {
  return files.flatMap((f) => f.content.split("\n").flatMap((text, i) => {
    const hit = PATTERNS.find(([, re]) => re.test(text));
    return hit === undefined ? [] : [{ file: f.path, line: i + 1, kind: hit[0] }];
  }));
}

/** J-255: why files may not reach a product's repository, or undefined. It says where the secret is and what kind, never the secret. */
export function secretProblem(files: readonly { path: string; content: string }[]): string | undefined {
  const found = secretsIn(files);
  return found.length === 0 ? undefined : `ER-001: no secret may be added, and a string shaped like one is in ${found.slice(0, 5).map((f) => `${f.file}, line ${f.line} (${f.kind})`).join("; ")}`;
}

/** J-255: whether any text inside a value holds a secret-shaped string. Text that is itself JSON is read as what it holds. */
export function holdsSecret(value: unknown): boolean {
  if (typeof value === "string") {
    if (secretsIn([{ path: "text", content: value }]).length > 0) return true;
    if (!/^\s*[[{"]/.test(value)) return false;
    try { return holdsSecret(JSON.parse(value)); } catch { return false; }
  }
  return typeof value === "object" && value !== null && Object.values(value).some(holdsSecret);
}
