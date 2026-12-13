// Shared helpers for the owner-run infra scripts (ADR-0019). No packages. Commands run without a shell, with arguments
// passed as a list. Nothing here prints or stores a secret.
import { spawnSync } from "node:child_process";

export interface Flags {
  positional: string[];
  one(name: string): string | undefined;
  all(name: string): string[];
  has(name: string): boolean;
}

/** Parses --name value, --name value --name value (repeatable), and boolean --name flags. */
export function parseFlags(argv: string[]): Flags {
  const positional: string[] = [];
  const values = new Map<string, string[]>();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const name = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      values.set(name, [...(values.get(name) ?? []), "true"]);
    } else {
      values.set(name, [...(values.get(name) ?? []), next]);
      i++;
    }
  }
  return {
    positional,
    one: (name) => values.get(name)?.at(-1),
    all: (name) => values.get(name) ?? [],
    has: (name) => values.has(name),
  };
}

/** Runs a command and returns its standard output. Throws with its error output if it fails. */
export function run(command: string, args: string[]): string {
  const result = spawnSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) throw new Error(`${command} could not run: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

/** Where the scripts keep generated files. Git-ignored (infra/out/ in .gitignore). */
export const OUT_DIR = new URL("../out/", import.meta.url);
