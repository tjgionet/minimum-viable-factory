// A run's ID is its workflow run as a link, then its agent job's role, and, when the factory went on to it from an earlier
// step of the same workflow run (J-193), which step it was: ".../attempts/1#implementation.3".
// J-220: with projects and jobs built at the same time, also which project of the run and which job: ".1.3.J-13".
export const STEP_PATTERN = "(?:\\.[1-9][0-9]{0,2}){0,2}(?:\\.J-[0-9]{1,6})?";
export const ROUND = new RegExp(`^${STEP_PATTERN}$`);

export const runRole = (runId: string): string | undefined => runId.split("#")[1]?.split(".")[0];
