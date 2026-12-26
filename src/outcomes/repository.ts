// The product repository an outcome names (ADR-0022).
const REPOSITORY_LINE = /^Repository:\s*([A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100})\s*$/m;

/** The outcome's "Repository: owner/name" line, or undefined if it has none that names a repository. */
export function outcomeRepository(text: string): string | undefined {
  return REPOSITORY_LINE.exec(text)?.[1];
}
