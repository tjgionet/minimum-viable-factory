// A run's ID is its workflow run as a link, then its agent job's role, and, when the factory went on to it from an earlier
// step of the same workflow run (J-193), which step it was: ".../attempts/1#implementation.3".
export const ROUND = /^(\.[1-9][0-9]{0,2})?$/;

export const runRole = (runId: string): string | undefined => runId.split("#")[1]?.split(".")[0];
