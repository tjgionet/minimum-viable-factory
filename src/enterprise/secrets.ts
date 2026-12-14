// ER-001 No secrets committed (PRD-006, J-603). Scans the lines a patch adds for secret-shaped strings. A finding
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
