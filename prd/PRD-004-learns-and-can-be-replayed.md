# PRD-004: The factory learns as it goes, and every run can be replayed

Outcome: later jobs start from what earlier ones learned, and the owner can see everything any agent was given and did.
Personas: P1 Owner.
Kit: E4, E12. Quick Assessment: questions 8 and 9.

## Jobs

### J-401 Workers write back facts
- Before releasing a claim, a worker returns facts: short statements anchored to the files they concern, each stamped with the commit it was observed at. The gate records them, and records a `uses` edge for each fact the worker's brief contained and its trace shows it relied on.
- Test: a fixture intent's facts appear in `state/` with anchors and commits.

### J-402 Facts reach later work, and stale ones do not
- The brief for a new intent includes facts on its anchors (J-104). A fact whose anchor changed after the commit it was observed at is stale, decided by code, and is left out until confirmed or superseded.
- Test: a fact on a file changed since is withheld; on an unchanged file it is included.

### J-403 Every agent call leaves a complete trace
- Traces follow ADR-0008. Trace completeness is computed every run, and an incomplete trace is a finding.
- Test: for a fixture run, each intent's trace has its brief, agent version, every tool call with input and output hashes, and cost; deleting one field makes completeness drop and a finding appear.

### J-404 A run can be replayed from its records
- A script reconstructs, for any intent, what the agent was given and what it did, from `state/` alone.
- Test: the replay of a fixture intent matches its original prompt and tool calls by hash.
