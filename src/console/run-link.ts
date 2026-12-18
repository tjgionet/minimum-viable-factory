// J-704: the console's Run button is a plain link to GitHub's own Run page for the factory workflow (ADR-0014
// point 4). The owner starts the run there, signed in to GitHub; the console holds nothing that can start one.
// Tests: tests/J-704/run-link.test.ts.

/** The factory workflow's file in .github/workflows/ (PRD-001). */
export const FACTORY_WORKFLOW = "factory.yml";

// GitHub's own rules for owner and repository names: letters, digits, hyphens (owner); also dots and underscores
// (repository), never "." or "..".
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** The factory workflow's page in GitHub, where its Run workflow button is. Throws unless repository is owner/name. */
export function runPageUrl(repository: string): string {
  const parts = repository.split("/");
  if (parts.length !== 2) throw new Error(`repository must be owner/name, got ${JSON.stringify(repository)}`);
  const [owner, name] = parts as [string, string];
  if (!OWNER.test(owner) || !NAME.test(name) || name === "." || name === "..") {
    throw new Error(`repository must be owner/name, got ${JSON.stringify(repository)}`);
  }
  return `https://github.com/${owner}/${name}/actions/workflows/${FACTORY_WORKFLOW}`;
}

/** The page's Run button. It opens GitHub in a new tab, without giving GitHub a handle on the console's window. */
export function runButton(repository: string): string {
  return `<a class="run" href="${runPageUrl(repository)}" target="_blank" rel="noopener noreferrer">Run the factory in GitHub</a>`;
}
