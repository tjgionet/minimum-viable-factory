// J-192 (ADR-0014): the file a draft is approved as. An approved outcome is never replaced, so a change to one is its next
// version, <name>-v2.md and so on. Shared by front, which shows the name, and pusher, which works it out again. Tests: tests/J-192.
import { outcomeRepository } from "../outcomes/repository.ts";

export type NextVersion = { path: string } | { reason: "already_exists"; /** The file that has it (J-269). */ at: string } | { reason: "name_taken" };

/** main reads an outcome on main; undefined when there is none. */
export async function nextVersion(path: string, content: string, main: (path: string) => Promise<string | undefined>): Promise<NextVersion> {
  const m = /^(.*?)(?:-v([1-9][0-9]{0,2}))?\.md$/.exec(path);
  if (m === null) return { path };
  for (let at = path, n = Number(m[2] ?? 1); ; at = `${m[1]}-v${++n}.md`) {
    const there = await main(at);
    if (there === undefined) return { path: at };
    if (there === content) return { reason: "already_exists", at };
    if (outcomeRepository(there)?.toLowerCase() !== outcomeRepository(content)?.toLowerCase()) return { reason: "name_taken" };
  }
}

/** What each reason an approval is refused for means, in the owner's words. */
export const APPROVE_SAYS: Readonly<Record<string, string>> = Object.freeze({
  bad_request: "The page sent something the factory does not understand. Reload it and try again.",
  no_draft: "There is no draft to approve any more. Ask the product owner to save it again.",
  changed_after_approval: "The draft, or the name its file will have, changed after you were shown it. Look at it again, then approve it.",
  path_not_allowed: "The draft is not saved as an outcome. Ask the product owner to save it under outcomes/.",
  bad_name: "The file's name may hold only small letters, digits and hyphens. Ask the product owner to save it under another name.",
  too_large: "The outcome is too long: 16 KB is the most. Ask the product owner to shorten it.",
  not_an_outcome: "The draft is not in an outcome's form: a title, who it is for, and what is true when it is done. Ask the product owner to mend it.",
  not_mapped: "The outcome's rules are not mapped and settled yet. Ask the product owner what is still open, and decide it there.",
  not_promised: "The outcome does not yet say what the product starts from, or what you would be upset to lose. Ask the product owner what is missing, and answer it there.",
  no_repository: "The draft does not name the project's own repository. Ask the product owner to add it.",
  already_exists: "You approved exactly this already, and nothing in it has changed.",
  name_taken: "Another project has an outcome of this name. Ask the product owner to save it under another name.",
  already_open: "What you approved before from this conversation is not merged yet. Approve this once it is. If you closed its pull request, delete its branch first.",
  approval_not_set_up: "Approving is not set up in this console.",
  no_valid_session: "Your sign-in has ended. Reload the page and sign in again.",
});
