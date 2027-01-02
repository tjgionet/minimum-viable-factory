# PRD-001: An outcome becomes proven, merged software

Outcome: the owner commits an outcome, and the factory delivers working software for it, every job proven by code, with no human writing the code.
Personas: P1 Owner.
Kit: E1, E3, E7. Quick Assessment: the precondition for all eleven.

Version 1 builds TypeScript projects on Node.js, with packages from npm (ADR-0009). Each product lives in its own repository, named in the outcome file, and holds its own PRD graph (ADR-0022).

What the factory promises its owner is in [PRD-008](PRD-008-what-the-factory-promises.md). This document is the record of the jobs that built it. Locked tests that name PRD-002 to PRD-007 mean the job of the same number here.

## Jobs

### J-101 Outcomes are files the owner commits
- An outcome is a Markdown file in `outcomes/` with a title, the personas it serves, and what done looks like.
- The factory reads outcomes only from `outcomes/` on `main`. An outcome in an issue, comment, or pull request from anyone is ignored.
- Test: a workflow run with an outcome only in an issue creates no jobs; the same text committed to `outcomes/` creates them.

### J-102 The product owner breaks an outcome into jobs with acceptance criteria
- For a new outcome, the product owner agent proposes jobs, each with acceptance criteria, `requires` edges, and the files or modules it will touch (its anchors). It writes them as a patch to `graph.md` and `prd/` in the product repository the outcome names, never to this repository's graph (ADR-0022).
- Code checks the proposal before the gate applies it: every job has at least one criterion, every `requires` target exists, there are no cycles, and IDs are new.
- The owner approves the outcome; the gate merges the change that adds its jobs. No job is dispatched before that merge.
- Test: a proposal with a cycle, a missing criterion, or a reused ID is refused with the reason; so is an outcome that names no product repository, or one the gate has not been granted, and a proposal that would change this repository's graph.

### J-103 The reviewer checks criteria for what they leave out
- Before tests are written, the reviewer reads each new job's criteria against its outcome and personas and records any missing behavior, edge case, or failure path as a challenge (E1).
- A job with an open challenge is not dispatched for testing until the product owner resolves it or the owner dismisses it with a reason.
- Test: a job whose criteria omit an obvious failure path from a fixture outcome gets a challenge; with the path added, it does not.

### J-104 The coordinator chooses the next intent by code
- After every result, code computes the frontier from the product's graph: unproven jobs whose `requires` are all proven and merged, with no open challenge, and not over their attempt limit.
- It ranks them by `requires` depth, then priority, and dispatches the top one as one intent; up to three are built at the same time (J-220).
- The worker's brief is assembled by code: the intent, its criteria, its anchors, the ADRs that constrain it, the owner's hints for it, and the facts recorded on its anchors that are not stale. It has a size cap.
- Test: on a fixture graph, the frontier and the chosen intent match known answers; a stale fact is not in the brief.

### J-105 One intent fits one claim
- A worker that cannot finish within its claim records what it learned as facts, releases the claim, and the coordinator asks the product owner to split the job.
- Test: a fixture intent that exceeds the turn cap ends with facts written and a split request, not a partial merge.

### J-110 Design findings are merged, by code then by a reporter (ADR-0030)
- Code merges a product's open design findings that say the same thing word for word (ignoring case, whitespace and punctuation): it keeps the earliest and links each later one to it with `supersedes`.
- A reporter reads the remaining open design findings as marked data, in one metered model call, and proposes groups that say the same thing; code checks each group (open findings of that product, each in at most one group, at least two in a group) and merges it the same way. The reporter never rewords, dismisses or ranks a finding.
- A kept finding lists every job its merged findings were on; a merge is not a dismissal, and the owner decides each kept finding.
- Test: five findings saying "no turn indicator" in different words on five jobs become one, listing the five jobs; a group naming a closed finding, or one finding twice, is refused and nothing is merged.

### J-111 Every change to a product's main re-proves every job (ADR-0032)
- The product's CI uploads a `test-report` artifact with a result per test file: Playwright's JSON report, a per-file report from `node --test`, and the type checker's error list.
- When the gate merges a change, and when its sweep finds a CI run on the product's main that it has not recorded (after each gate merge, and every 30 minutes), it records evidence for every proving test of every job from that run, against its commit: a failed file fails, a passed file passes, a type error in a source file fails `type_check` for every job whose anchors include it, and a failed check with no readable report fails every proving test of that type.
- A job whose latest evidence now fails is unproven by the proof query, and the gate records a regression finding challenging it, naming the commit, the change and the failing files. It is not rebuilt automatically.
- Test: a main run where one job's spec fails records failing evidence for that job's tests only, unproves that job alone, and records one regression finding; recording the same run again writes nothing; a failed run with no report fails every proving test of that check type.

### J-112 Stale evidence and work built on unproven jobs are flagged (ADR-0032)
- Every job that transitively requires an unproven job that was once proven is flagged "built on unproven work" in the records and on the status page, until the job it rests on is proven again.
- A design finding or `human` evidence is stale when a file under its job's anchors changed after the commit it was observed at; a stale finding is left out of the reporter's merging and of the owner's list, and stale `human` evidence does not count toward proof.
- The design reviewer reads each job's screenshots from the newest recorded run on main.
- Test: after a change to `src/`, a design finding on a job anchored at `src/` is stale and a finding on a job anchored elsewhere is not; J-3 failing flags J-4 and J-5, which require it, and clears when J-3 passes again.

### J-113 The test writer and the implementer get a brief, an index and scoped retrieval (ADR-0031)
- Code builds a brief of at most `BRIEF_CHARS` (60,000) characters: the job, its criteria and anchors, the role's instructions, package.json and tsconfig.json, the job's own tests (for the implementer, always), and the files under the job's anchors while they fit. Every other file in scope is listed in an index, one line each: path, size and the job whose tests it is.
- The builder may call `read_files(paths)`, which returns files from the build's snapshot as marked data; a path outside the scope (the job's anchors, the anchors of the jobs it requires, and every locked test) is refused and the refusal shown. A stage has at most `BUILD_TURNS` (6) turns under the run's caps, and ends when the builder proposes files.
- The paths read are recorded with the agent's work.
- Test: with 200,000 characters of earlier tests, the brief stays under its cap and the index lists every test file left out; reading a file in scope returns it; reading `.github/ci.yml` is refused; a stage that never proposes is refused after six turns.

### J-114 Deferrals are revisited by a check (ADR-0033)
- PRD-001's deferral table has, for each deferral, the date and record of its last revisit and the count of proven jobs then.
- A consistency check fails factory CI when a deferral was never revisited, or the count of proven jobs (the factory's and each product's) is ten or more above its count at the last revisit.
- Test: a table with a deferral revisited at 30 proven jobs passes at 39 and fails at 40; a row with no revisit fails.

### J-115 A job refused three times is escalated, not retried (ADR-0033, kit E9 interim)
- Code counts a job's refused implementation attempts in the product's records; after three, the frontier no longer picks the job, and the owner's list shows it with the three refusals and their reasons.
- An owner's action (a test fix, a send-back with a reason, or a dismissal of the escalation) resets the count.
- Test: a job with three recorded refusals is not on the frontier and is on the owner's list; after the owner records a send-back it is picked again.

### J-116 Model conversations use prompt caching, and the meter prices cached tokens (ADR-0034)
- A request that is one turn of a conversation (it offers `tools`) carries a Bedrock `cachePoint` after the last block of the last user message and after the last block of the user message before it, if any; a request that forces one tool, or offers none, carries none. The last turn, which forces `write_files`, carries none: nothing follows it, and its changed `toolChoice` misses the messages cache anyway.
- A call's cost prices input, cache writes, cache reads and output at their own prices; its tokens are all four added together. A missing cache count is zero; a present one that is not a number is an error.
- The stage's log line shows the tokens read from cache.
- Test: a three-turn conversation's requests carry one, two and two cache points in those places; a forced-tool request carries none; a reply with 1,000 input, 2,000 cache-write, 50,000 cache-read and 500 output tokens costs exactly what the price table says and counts 53,500 tokens.

### J-117 A refused attempt leaves a fact, and the next attempt at the job reads it (ADR-0035, kit E9 sign)
- When the gate refuses an implementation for failed checks, it records with the refused attempt a fact computed from CI's test report: the files changed and the diff (at most 8,000 characters), up to 10 failing tests with file, title, project and the first 600 characters of the error (colour codes removed), failing unit test files, and the type check's first 2,000 characters when it failed. An unreadable report is recorded as such.
- The implementer's brief includes the latest fact for its job since the owner's last send-back, as marked data after the criteria, within `BRIEF_CHARS`; the test writer's brief does not. The implementer's instructions gain the general rule to find each failure's cause and not repeat the change (ADR-0029).
- Test: a refusal whose report has a failing Playwright test records its title and message; the next implementation brief for that job shows them and the previous diff, and the one after an owner's send-back does not; a test-writer brief never does.

### J-118 A send-back keeps the job's last fact, unless the job's tests changed (ADR-0036)
- The gate records with each refused attempt's fact a SHA-256 of the job's own test files (`tests/<job>/`, paths and contents, in path order) at the attempt's base.
- The implementer's brief shows the job's latest refused attempt that has a fact, whether or not the owner sent the job back since, unless the hash differs from the same hash over the snapshot. A fact with no hash is shown as if the tests had not changed. J-115's count still resets on a send-back.
- Test: after three refusals and a send-back, the next implementer brief shows the latest fact; after a send-back with a changed test file under `tests/<job>/`, it does not.

### J-119 The gate closes the pull request of an implementation it refused
- After recording a refused attempt (J-115, J-117), the gate comments once on the refused pull request with the refusal and closes it, keeping its branch. It closes only an open, unmerged pull request opened by its own app on a `factory/` branch of that product.
- Test: an open gate pull request is commented on and closed; a merged, closed, other author's or non-factory pull request is left alone and nothing is written.

### J-120 The implementer's brief lists every failure that still applies (ADR-0037)
- Besides the latest fact, the brief lists the failing tests and unit files of up to four earlier refused attempts at the job whose tests hash equals the job's current tests, each once with its most recent message, leaving out those the latest attempt already lists. Earlier diffs are not shown; a fact with no tests hash is never combined.
- Test: two refused attempts with different failing tests and the current tests' hash both show their failures, with only the latest diff; an earlier attempt with another tests hash, or no hash, is left out; at most four earlier attempts are combined.

### J-121 The design reviewer gets a brief, an index of screenshots, and scoped retrieval (ADR-0038)
- The run downloads each proving run's screenshot archive once, before any model call, and builds each job's index from the archive's central directory without unpacking: one line per distinct screenshot (byte-identical copies merged by CRC-32 and size) in a `test-results` folder of the job or of a job it `requires`.
- The brief holds the outcome, the job and its criteria, the reviewer's instructions, and the owner's reasons for dismissing earlier design findings of the product, as must-know facts; then the index.
- The reviewer views screenshots by exact name through `view_screenshots`; only those are unpacked, and they reach the model as images in the tool's result. A name outside the index is refused and the refusal is shown to it. At most 8 images per turn and 4 turns; the last turn must record findings, each citing the screenshots it rests on.
- The review hands the gate the screenshots viewed and those cited, and the gate records them with the review.
- Test: an archive of several jobs gives each job only its own and its required jobs' distinct screenshots, read from the index alone; a review views two screenshots then records findings citing them; a name outside the index is refused; the last turn forces the record; the viewed and cited names reach the records; dismissal reasons are in the prompt.

### J-122 A job's new tests must fail before its code; if they pass, the owner decides (ADR-0039)
- Before building a job's implementation, the gate reads the per-file results of the product's `test` check at the commit that added the job's tests to main; at least one of the job's new test files must have failed there.
- If every one passed, no implementation is built: the gate records a "tests pass before code" finding on the job (commit, run, files), and the job leaves the frontier until the owner acts.
- The owner sends the job back with a reason (the test writer adds new tests in a new file) or accepts, with a reason, that earlier jobs already met the criteria (the job is then proven by its tests). The gate's empty code pull request no longer proves a job.
- Test: a job whose new tests failed at their commit is built as before; one whose tests all passed gets the finding and no implementation call; after the owner's acceptance the job is proven, after a send-back it is rebuilt; an owner-added test on a proven job is not checked this way.

### J-123 The product owner and the criteria reviewer see the product's locked tests (ADR-0040)
- Both get an index of the product's locked test files (path, job, the names of the tests in each, read by code) and of the existing jobs' criteria, and `read_files` scoped to the product's `tests/` and `prd/` on main; each read is recorded with the agent's work.
- The product owner names, in the PRD, any locked test an outcome requires changing; the reviewer challenges a criterion that conflicts with a locked test, naming it.
- Test: the index lists each locked test file with its test names; a read outside `tests/` and `prd/` is refused; the reads are recorded; the instructions say to check criteria against the locked tests.

### J-124 Every agent workflow run leaves a run record, and a product's outcomes are computed from them (kit E7, E12, WO1, WO5)
- Each agent job counts every model call (a failed call's reported usage too, or the call as unpriced) and hands the run record (the kit's runs table) to a ledger job in the same workflow, which the gate runs whatever the agent job's end and records in the product's records, once.
- A job's creation time is the earliest product-owner work record that names it; `node src/measure/product-measures-cli.ts <product>` prints the product's outcomes (lead time, jobs proven per week, cost and calls per proven job) from its records.
- Test: the ledger counts calls, failed ones too, and writes the record after each call; the record decodes strictly; the gate records a run once and only its own workflow's; creation times come from the product owner's work; cost per proven job is the runs' cost over the jobs proven; every agent CLI and workflow is wired.

### J-125 A test changes only under a rule the gate checks (ADR-0041)
- The gate accepts a tests pull request that changes an existing test only when one rule holds, checked by code: the owner's approved outcome or its PRD names the test as changing; the test is the unproven job's own, with no passing evidence; or the test file fails the product's type check by an error in itself, or has a passing and a failing run at one commit.
- Whatever the rule, it changes only test files, deletes no test file, keeps every test name of each changed file, and for an unproven job its tests still fail before its code (ADR-0039). A change no rule allows, and any deletion or removal, waits for the owner.
- The rule and its evidence are recorded with the change.
- Test: each rule admits its case and nothing else; a removed test name, a deleted file or a non-test file is refused; the record names the rule and the evidence.

### J-126 Criteria are graph nodes with a subject, and tests prove criteria (ADR-0042)
- Each job's criteria become nodes in the product's graph, each with a subject from the product's list, as the product owner writes them; a test proves the criteria it covers.
- Tic Tac Toe's existing criteria get subjects, and its four settled contradictions their "replaces" links, from the owner's mapping of 2026-12-23.
- Test: a PRD's criteria load as nodes with subjects; a test's criteria are read from it; an unknown subject is refused.
- Correction (2026-12-23): only the criteria-as-nodes half was built; tests still prove their job, not its criteria. That half moved to J-133.

### J-127 A new outcome names what it replaces; only a replacement reaches the owner (ADR-0042)
- When the product owner proposes jobs, each new criterion that shares a subject with a live one is paired with it, and the product owner marks each pair refines, replaces or unrelated; only "replaces" opens a question to the owner, naming both criteria.
- The owner's yes records the "replaces" link: the old criterion stops counting toward proof, and its tests may change under ADR-0041.
- Test: a refinement passes silently; a replacement opens one question; after the owner's yes the old criterion no longer counts and its tests are named as changing.

### J-128 The graph lists its gaps and overlaps (ADR-0042)
- A criterion with no test, a test with no criterion, and two current ADRs that name the same decision are listed with the product's status and the factory's checks.
- Test: each kind of gap or overlap is listed; none is listed when there are none.

### J-129 Every same-subject pair is decided, by code (ADR-0042)
- A criterion's tag may name, besides the criteria it replaces, the live criteria it refines ("refines J-n#m") or shares only a subject with ("unrelated J-n#m"), in any order: "[subject: <label>; refines J-4#2; replaces J-5#1]".
- Two live criteria of different jobs with the same subject, where neither names the other as replaced, refined or unrelated, are an undecided pair; a replaced criterion is in no pair.
- The product owner's prompt lists the product's live criteria by subject, computed by code, and the proposal is refused while a new criterion leaves a pair with a live one undecided, naming both.
- The gap list names the product's undecided pairs.
- Test: a tag with refines and unrelated parses; each kind of link settles a pair and an unlinked one does not; the prompt shows the live subjects; a proposal with an undecided pair is refused and the same proposal with "refines" passes; the gap list names a pair.

### J-130 The product owner and the criteria reviewer see the constraints a product must keep (ADR-0044)
- Every current ADR has a `Fixes:` line, and an ADR that binds products has a `Binds: products` line; CI refuses an ADR without a `Fixes:` line.
- Code lists a product's constraints: every in-force enterprise requirement and every ADR that binds products, one line each with its ID, title and statement or decision; drafts and factory-only ADRs are left out.
- The product owner and the criteria reviewer get that list as a block in their prompt; the reviewer's rules say to raise a challenge naming the constraint a criterion breaks.
- A CLI prints a product's constraints.
- Test: the list holds exactly the in-force requirements and the ADRs that bind products; an ADR with no `Fixes:` line fails; both prompts carry the block when constraints are given and not otherwise; the CLI prints the list.

### J-131 A proposal refused for an undecided pair gets one more answer (ADR-0042)
- When the product owner's proposal is refused because a new criterion leaves a same-subject pair undecided, the product owner is asked once more, with its refused answer and the refusal, which names every pair; its second answer is checked the same way.
- A second refusal ends the run as before; there is no third answer, and no other refusal is retried.
- Test: a proposal with an undecided pair, then one that names the pair, is accepted after two answers, and the second prompt shows the refusal; two undecided answers are refused after exactly two; the product owner's retry rules say to fix only what the refusal names.

### J-132 Tests that passed before the code reach the owner even when the code fails its checks (ADR-0039)
- The gate runs J-122's check, whether the job's tests passed where they were added, before it refuses a job's implementation for a failed check, so a failing code pull request cannot hide an early pass.
- When the tests passed early, the refusal is tests passing before code: the pull request is closed, the challenge is opened for the owner, and the attempt is not counted toward the job's escalation; otherwise a failed check is refused as today.
- Live failure: tictactoe J-33's tests passed on main at 111f1ac before any of its code, but its code failed J-6's check and was refused as check_failed with no challenge ([run 51441572868](https://github.com/tjgionet/minimum-viable-factory/actions/runs/51441572868), tictactoe #161).
- Test: a code pull request whose checks failed, for a job whose tests passed where added, is refused as tests passing before code and no attempt is recorded; the same with tests that failed where added is refused as check_failed and counted; a pending early-pass read leaves the merge pending.

### J-133 The tree is walked from an outcome's lines to evidence: criteria serve lines, tests prove criteria (ADR-0042 points 1, 4 and 5)
- An outcome's "Done when" lines are nodes of the product graph. Each criterion names the line it serves, `[serves: <outcome> #n]`, as the product owner writes it; a criterion may serve more than one line; the checker refuses a PRD whose criterion names no line or a line that does not exist.
- Each test names the criteria it proves in its title, `[J-n#m]` (one or more, of its own job); the gate refuses a tests patch with a test that names none or names a criterion not of its job. Each named criterion gets a `proves` edge from the test.
- Evidence is recorded per test, from the check's per-test reports (as J-122 reads them), so a criterion is proven only while at least one of its own tests passes on main.
- The gap list walks the tree, skipping replaced criteria: an outcome line with no criterion, a criterion with no passing test, a test with no criterion, evidence for no test. A test whose every criterion is replaced is retired by rule (ADR-0042 point 4, ADR-0041).
- Tic Tac Toe's outcomes, criteria and tests are backfilled: lines from each outcome's "Done when", criteria to lines from the product owner's mapping, tests to criteria from their titles (most say "criterion N"); what cannot be read is listed for the owner.
- Why: J-126 built criteria as nodes but tests still prove only their job, so J-33's four criteria looked proven through one file and the graph could not show which test covers which criterion; and no record says J-33's criteria exist for v8's second line (owner, 2026-12-23).
- Test: lines load as nodes and criteria link to them; a criterion naming no line, or a test naming no criterion or another job's, is refused; a criterion whose only test fails is unproven while its job's other criteria stay proven; each gap kind is listed; a test of replaced criteria only is retired; the backfill maps tictactoe's titles.

### J-134 A criterion is green only when every test naming it is green; outcome lines are graded (ADR-0042 points 1 and 5)
- A live criterion is green when at least one test names it and every test naming it passed its latest run; red when one of them failed; untested when none names it. A job is proven only when each of its live criteria is green.
- An outcome line is green when it has a live criterion and all its live criteria are green; replaced when every criterion serving it was replaced; otherwise red, or no-criterion.
- Evidence records each named test's own result, from Playwright's per-test report where the check failed, so a failure turns only its own criteria red; a unit file, or an unreadable report, gives each of its tests the file's result.
- Why: under J-133 a criterion counted as green once any passing file named it, even with another naming file red, and one red test turned every criterion of its file red (owner, 2026-12-24).
- Test: per-test results are read from Playwright's report and recorded; colours for green, one red test, two files naming one criterion, file-level records, untested and replaced criteria; line colours.

### J-135 Criteria belong to their source, and jobs name the criteria they pursue (ADR-0045)
- A PRD lists its criteria once, `- PRD-008-C3 <text> [subject: …; serves 2]`, and each job names the criteria it pursues, `Pursues: PRD-008-C1, PRD-008-C3`; a criterion may be pursued by more than one job. The checker refuses a job that pursues none, or a criterion that is not in a source.
- The store holds criteria by these IDs, `serves` edges to Done when lines, `part_of` edges from lines to their outcome, and `pursues` edges from jobs; test names name criteria (`[PRD-008-C3]`), and the gate records a `proves` edge from each test file to each criterion its tests name.
- Test: a PRD of the new shape loads with its criteria, lines and jobs; a job pursuing a criterion of another PRD loads; the old shape is refused once a product's PRDs use the new one.

### J-136 The proof query proves criteria; jobs and outcomes are computed from them (ADR-0045)
- A port of the kit's `proven_criterion_ids`, `source_status`, `proven_job_ids` and `met_outcome_ids`: a criterion is green when every test proving it is green at its latest run (J-134); a job when every criterion it pursues is green and every source it inherits is met or waived; an outcome when every line is met or replaced and its work meets what it inherits.
- One gap list from the tree: unserved sources, untested criteria, tests naming no criterion. The J-128 job-level gaps go.
- Test: the kit's scenario 7 known answers, ported; two jobs pursuing one criterion; a criterion broken by later work unproves every job that pursued it.

### J-137 Enterprise and architecture mandates are held on every product's main (ADR-0045)
- `enterprise/ER-n/requirement.json` gains its criteria and the check that proves each; every ADR that binds products lists its criteria, each with the test that proves it, and its concepts (ADR-0005, ADR-0009, ADR-0022, ADR-0024 once a product declares a UI, ADR-0027, ADR-0041).
- Code attaches each to the jobs in its scope (`inherits`); the gate runs the checks on each product's main with its evidence (ADR-0032), so they hold in production; a waiver is per job and source. The `enforces` edge and the synthetic `ER-n:J-m` tests go.
- Test: attachment by scope; a job held by an unmet requirement and released by its owner's waiver until it expires; a failing check of a checkable ADR unproves every job that inherits it; the main-evidence workflow runs the checks.

### J-138 Measures per outcome as well as per job (ADR-0045)
- The product status prints WO1, WO2, WO3, WO5 and WO6 per met outcome beside the per-job ones (kit `outcome_measures`, `outcome_workflow_outcomes`): an outcome's work is the jobs pursuing its criteria; a job serving two outcomes counts toward both.
- Test: the kit's known answers for one met outcome (lead time, jobs, cost, human minutes, outcomes per week).

### J-139 The agents work in criteria by source (ADR-0045)
- The product owner proposes criteria against the outcome's lines, then the jobs that pursue them; the test writer names `[PRD-n-Cm]`; the reviewer reads criteria against lines and the sources a job inherits. Each agent's change is its own PR, naming the failure it answers.
- Test: each agent's instructions and the checks that hold them.

### J-140 Tictactoe moves to criteria by source (ADR-0045)
- Tictactoe's PRDs list their criteria with PRD-owned IDs and each job's `Pursues:`; its test tags are rewritten to the new IDs (allowed by `criterion-tags`); its records carry the new edges. J-1's tests (`it()`) and J-28#2's missing test are put to the owner.
- Test: the product status before and after shows the same proven work, by the new IDs.

### J-141 The factory's documents agree with themselves and with kit 0.12.0 (ADR-0045)
- graph.md's Decisions table lists the ADRs that exist; J-106's `requires` no longer loops with the jobs that require it; AGENTS.md and README.md cite kit 0.12.0; ADR-0005's test-change consequence points to ADR-0041; stale comments in the proof, gaps, evidence and product-jobs code are corrected.
- Test: a consistency check that fails on a Decisions table out of step with adr/, and on a `requires` cycle.

### J-142 A required `proof` check is green only when the whole tree is (ADR-0045)
- The gate posts the proof query's answer as a check named `proof` on every commit to a product's main and to the factory's: green only when every source is met, replaced or waived; its summary lists what is not. It is required on main; a job's tests pull request may merge while only its own criteria are red.
- Test: the check is red for an untested criterion, a red criterion, an unserved line and an empty source, and green when none is left; a tests pull request with only its own criteria red merges.

### J-143 Every factory ADR is written as criteria with tests and concepts (ADR-0045)
- Every ADR in adr/ lists its criteria (`ADR-0032-C1`), named by the tests that prove them, and its concepts (`ADR-0031-K1`), most of them the tests of the jobs that name the ADR in graph.md. The factory's own records hold them, and the `proof` check runs on the factory's main.
- Test: a consistency check refuses an ADR with neither criteria nor concepts, and the factory's proof lists every untested ADR criterion.

### J-144 Every change is checked by code for consistency with the repository (ADR-0046)
- A required check on every pull request and on main: every cited ID exists; graph.md's Jobs and Decisions tables agree with `prd/`, `jobs/` and `adr/`; `requires` has no cycle; every source has criteria or concepts; every criterion is named by a test; one shape per product; the kit version cited is current.
- Test: each finding of the 2026-12-24 audits, as a fixture, fails the check; the factory's main passes it once J-141 lands.

### J-145 A model reads each change against what it touches, and holds it in four cases (ADR-0046)
- On pull requests that change `adr/`, `prd/`, `jobs/`, `enterprise/`, AGENTS.md, README.md or an agent's instructions, a reviewer comments each contradiction with its file and line. A finding it places in one of four cases (a defect in the project's intent; it blocks the PR's outcome; it blocks an easy fix next release; a source the PR adds or alters contradicts another live fact) fails a check until the owner dismisses it or a fix lands. A daily cap bounds spend.
- Test: the four cases fail the check and others only comment; a dismissal clears it; over the cap the run comments that it skipped.

### J-146 Jobs belong to no PRD (ADR-0045 point 3)
- A job's `Pursues:` line names criteria and concepts of any source; it is kept beside the PRDs, not inside one, and graph.md's Jobs table stays the index. A job of concepts only is accepted after the reviewer reads its work, and goes to the owner only in ADR-0046's four cases.
- Test: a job pursuing an ADR's criterion and a PRD's loads and is proven through both; a job of concepts only is never proven by code, is accepted with the reviewer's comments, and is held for the owner when a finding falls in one of the four cases.

### J-147 A job is a plan item until its final pull request merges (ADR-0047 points 3 and 4)
- The gate records each pull request of a job it merges, a delivery, the code pull request final; the plan item leaves graph.md when the final one merges. The records accept delivered jobs' IDs; a `requires` on a job that has left graph.md is met only by its final delivery.
- Test: a job's tests pull request records a delivery and keeps the plan item; its code pull request completes it; a `requires` on a delivered job is met and on a missing one fails the consistency check; records for a delivered job are accepted.

### J-148 Nothing records whether a job is proven (ADR-0047 points 2, 5 and 6)
- No job status or proof in graph.md, the console, the frontier (jobs not delivered), ADR-0033's count (proven criteria) or the measures (per delivered job, per met outcome); mandates and waivers attach to criteria.
- Test: the frontier picks the next undelivered job; measures count deliveries; the factory's graph.md has no status column; locked tests that pinned job proof are changed under ADR-0041 with the owner's yes.

### J-149 A test named by `it()` is read as one named by `test()` (ADR-0045, ADR-0041)
- The factory reads a test file's names from `it(...)` as well as `test(...)`, including inside `describe` blocks; a criterion tag in an `it()` name links the test as one in a `test()` name does, and the test-change gate's criterion-tags rule applies to it.
- Test: a file of `describe`/`it` tests yields its names and their tags; renaming an `it()` test only to add a tag passes the criterion-tags rule.

### J-150 A criterion may hold earlier mandates (ADR-0045)
- History, by the owner 2026-12-30: J-151 took it out again. It holds nothing now.

### J-151 Redundant lines are culled, not held (ADR-0045; kit 0.17.0)
- History, by the owner 2026-12-30: the `holds` link of J-150 is gone. It holds nothing now.

### J-152 The deferral check reads products with the workflow's token, and retries a refusal (ADR-0033, ADR-0046)
- CI's deferral check reads each product's public files, one per job since J-140; GitHub answered 429 to its unauthenticated reads (factory #427, 2026-12-24). It reads with the workflow's own read-only token, and tries a 429, 502, 503 or 504 again after 2 s, then 4 s.
- Test: the token is sent when given; a 429 is retried and the last answer returned after three tries; CI's step sets the token.

### J-153 A job's code merges only with a green `proof` on its pull request (ADR-0045 point 7)
- Once the gate opens a job's code pull request, it posts `proof` on the pull request's head: the product's tree with the criteria the job pursues left out, since the pull request's own tests prove those. A red tree is refused as `proof_red`, which is not counted against the agent, and its pull request is left open. If posting fails, nothing merges.
- Test: the hook runs after the pull request opens and before any merge; a refusing or failing hook merges nothing; `proof_red` is not a counted refusal; the job's pursued criteria are its Pursues IDs.
- Still to be seen live, waiting on Bedrock budget: a real build's code pull request with `proof` posted on it by the gate.

### J-154 A criterion passes when all its tests pass (ADR-0045; kit 0.18.0)
- The owner, 2026-12-24: "a criterion passes when all associated tests pass." Every live test that proves a criterion needs a latest run of every required check that passes; a test with no run of a check has not passed it. A new test therefore turns its criterion red until code makes it pass, as tests-first requires.
- Test: a test with no run holds its criterion back; once every test has passed it is proven; one failure fails it; a superseded test does not count; the factory follows kit 0.18.0.

### J-155 One test per criterion: the gate refuses, the proof check reports (ADR-0045; kit 0.19.0)
- The owner, 2026-12-24: "lock to one test per criterion in all places." The gate refuses a tests patch with a test naming more than one criterion, or a criterion named by more than one of its tests. The proof check lists each live criterion with more than one test and each test naming more than one; those findings left a green check neutral while tictactoe moved to the rule, and fail it since J-163. J-133's and J-135's locked tests that allowed a test of two criteria change with the owner's yes (ADR-0041).
- Test: both refusals; the findings from records, superseded tests left out; a green check with findings fails, a red one stays failure.

### J-156 The test writer writes exactly one test per criterion (ADR-0029; kit 0.19.0)
- Its instructions said "a few focused tests per criterion" and allowed one test to name several; they now say exactly one test per criterion, its cases as a table inside it, naming exactly one criterion.
- Test: the instructions say so, and no longer say the old rule.

### J-157 The product owner writes each criterion as one checkable thing (ADR-0029; kit 0.19.0)
- A criterion is proven by one test, so the product owner writes each as one behavior that one test can check, its cases enumerable in a table, and splits a criterion that bundles distinct behaviors.
- Test: the planning rules say so.

### J-158 The reviewer challenges a criterion one test cannot check (ADR-0029; kit 0.19.0)
- Before tests are locked, the reviewer opens a challenge on a criterion that bundles distinct behaviors one test cannot check as one table of cases, asking the product owner to split it.
- Test: the reviewer's instructions say so.

### J-159 Every factory ADR criterion names exactly one test (ADR-0045; kit 0.19.0)
- Each ADR criterion is written `[test: <file> "<test name>"]`, one file and one test in it, chosen as the test that best checks the criterion's words; a criterion naming a folder or more than one path, or a test name its file does not have, is a consistency finding. The 122 criteria that named a whole job's folder name one test each. J-143's locked test that allowed a folder changes with the owner's yes (ADR-0041).
- Test: the new form is read; a folder, two paths, or a missing name is a finding; every factory ADR criterion names one test that exists, and CI's consistency step checks the names.

### J-160 A repeated ADR criterion is kept in the one ADR that decides it (ADR-0045; kit 0.19.0)
- The owner, 2026-12-24: "I like the redundant criterion finding let's make sure we follow up." Two ADR criteria naming the same test is a consistency finding. The 55 copies of 41 criteria repeated word for word across ADRs are culled, each kept in the ADR that decides it. ADR-0015, ADR-0023, ADR-0024 and ADR-0025, left with none, get a criterion for their own decision, numbered after their old ones. ADR-0002-C2 keeps only what its test checks; the owner's approval of an outcome becomes a criterion of ADR-0014.
- Test: two criteria naming one test is a finding naming both; the factory's ADRs have no finding.

### J-161 Nothing holds another: no product criterion inherits a mandate (ADR-0045, ADR-0047 point 5; kit 0.20.0)
- The owner, 2026-12-24: "Nothing should hold another." A product criterion no longer inherits enterprise mandates: each mandate is proven through its own criteria and reported as itself by the proof check, so an unmet mandate is one red item, not a red mark on every product criterion. J-137's locked test that required the inheritance changes with the owner's yes (ADR-0041).
- Test: no "inherits" edge; a failing mandate leaves product criteria proven and is listed as unmet; the factory follows kit 0.20.0 or later.

### J-162 The job-level `inherits` is culled too (ADR-0016, ADR-0047; kit 0.20.0)
- History, by the owner 2026-12-30: the job-level `inherits` link is gone. It holds nothing now.

### J-164 Job-level waivers and the `enforces` edge are culled (ADR-0016, ADR-0047; kit 0.20.0)
- History, by the owner 2026-12-30: job-level waivers and the `enforces` link are gone. It holds nothing now.

### J-163 tictactoe moves to one test per criterion, PRD by PRD, culling redundant refinements (ADR-0045; kit 0.19.0)
- PRD-001 moved in tictactoe #170 (84 tests to 43 in its files, one per live criterion). Each later PRD follows in its own pull request for the owner, with the owner's approval of 2026-12-24 to cull the 14 criteria #170 found to restate what they refine: PRD-001-C31; PRD-002-C21, C29, C30 (and PRD-002's "still works" line with C30); PRD-003-C17, C19, C20; PRD-004-C12, C22, C23, C24, C25; PRD-005-C3, C7. A culled criterion's test cases move into the test of the criterion it refined.
- Test: tictactoe's proof check has no one-test-per-criterion finding, and then the findings turn the check red instead of neutral.

### J-165 Architecture decisions that bind products are checked on every product's main (ADR-0045; kit 0.20.0)
- J-137 set out to hold both enterprise requirements and architecture decisions on each product's main, and ADR-0045-C3 says both are. Only the enterprise requirements are: `productStore` and `mandateStatus` read `enterprise/` and no ADR. ADR-0005, ADR-0009, ADR-0022, ADR-0024, ADR-0027 and ADR-0041 bind products and never appear in a product's `proof`. Each of their criteria that a product's files or records can show gets a check run on the product's main; each decision is met or unmet as itself, and holds no product criterion back.
- Test: a product that breaks a binding decision's criterion has that decision listed as unmet, with its product criteria still proven; a decision that does not bind products is not listed; tictactoe's `proof` lists none unmet.

### J-166 The owner can waive a mandate for one product until a date (ADR-0016; kit 0.20.0)
- ADR-0016 and the kit (SPEC section 6) let a mandate be waived for one product by its owner, with a reason and an expiry. J-164 removed the old job-level waiver, which nothing read, and nothing replaced it: `mandateStatus` has no `waived`, so an unmet requirement keeps `proof` red with no recorded way to accept it for a time. Only the owner may record a waiver; no agent may.
- Test: an unmet mandate with a current waiver is `waived` and leaves `proof` green; once it expires the mandate is unmet again; a waiver with no reason, no expiry or an approver who is not the mandate's owner is refused.

### J-167 The console does not draft a line that only restates earlier outcomes (ADR-0029, ADR-0045)
- The product owner agent that plans jobs is told not to write a criterion for "everything earlier still works" (J-151). The console's agent that drafts the outcome (`src/console/chat.ts`) is not, and v2, v5, v6 and v7 of tictactoe each had such a line. Once approved, no criterion may serve it, so it is unserved and turns the product's `proof` red. The four lines were culled from tictactoe's PRDs and are still in `outcomes/`.
- Test: the console agent's instructions say so. The change is its own pull request.

### J-168 CI's deferral check outlasts a short GitHub failure (ADR-0033)
- On 2026-12-26 the check failed two of the factory's pull requests that had nothing wrong ([\#460](https://github.com/tjgionet/minimum-viable-factory/pull/460), [\#463](https://github.com/tjgionet/minimum-viable-factory/pull/463)): GitHub answered 503 to one of the many files it reads, past J-152's retries at 2 s and 4 s. Both passed when run again. It still never passes on a count it could not take.
- Test: a read that fails for longer than J-152's six seconds and then recovers is counted; one that never recovers fails the check and names the file.

### J-169 The documents agree with kit 0.20.0 and with what the factory does (ADR-0046)
- History, by the owner 2026-12-30: the documents were made to agree with kit 0.20.0. It holds nothing now.

### J-170 A product's graph.md does not call a delivered job open (ADR-0047 point 3)
- History, by the owner 2026-12-30: tictactoe's graph was corrected. It holds nothing now.

### J-171 The owner decides whether GitHub requires `test` and `proof` on main (ADR-0045 point 7)
- History, by the owner 2026-12-30: the decision is in ADR-0045 (point 7). It holds nothing now.

### J-106 A first real outcome is met end to end
- Accepted by the owner, 2026-12-24: tictactoe is the first real outcome, in place of `outcomes/0001-example.md` (a command-line tool that was never made). The factory built tictactoe v1 to v8 (`outcomes/tic-tac-toe*.md`) in its own product repository, every merge made by the gate; of its 60 source commits one was a person's, the owner-approved fix that loads the game as a module script. Under ADR-0047 outcomes are met and jobs are delivered, not proven.
- Test: the J-106 slices (tests/J-106/) and tictactoe's `proof` check, green on main with every mandate in scope met.

### J-107 Every agent's work records its version (ADR-0029)
- An agent's version is the SHA-256 of its role, its pinned model, its instructions and its tool definitions, computed by code; any change to one of them changes it.
- A build's tests and code pull requests, a review's record and a revision's patch each carry the version of the agent that made them, and the gate writes it into the product's records.
- Test: two builds with instructions that differ by one character record different versions; the same inputs record the same version.

### J-108 A product job is proven by its tests and its type check (ADR-0027)
- A product's CI has a `typecheck` check beside `test`; the gate merges a job's code only when both succeeded, and records the `typecheck` run as `type_check` evidence for each of the job's test files.
- The proof query requires `integration` and `type_check` for a product job. A job proven before its product had a type check is proven again once a passing `typecheck` run on main is recorded for it.
- Test: a merged job with a failing or missing `typecheck` is not proven; with a passing one it is.

### J-172 A mutation run shows which of a product's tests are weak (V4; ADR-0033)
- Found by the eighth deferral review. Version 1 was to run mutation testing where a tool works, recorded and not blocking. It was done by hand on the factory until 2026-12-21, and never on a product. Since J-163 each criterion has one test, so a weak one has no second test behind it.
- It calls no model. It blocks nothing: whether to require it stays deferred.
- Test: a run over a fixture product records each change to the code that its tests did not notice, with the file and line; a product whose tests notice every change has none; `proof` is the same with and without the record.

### J-173 The escalation issue nothing opened is culled (E13)
- History, by the owner 2026-12-30: the code for an escalation issue is gone. It holds nothing now.

### J-174 The factory can hold more than one product (ADR-0022, ADR-0032, ADR-0033)
- Found on 2026-12-26, before a second product: the evidence sweep recorded tictactoe only; merging a new product's outcome would have failed the factory's CI until its first jobs merged, since the deferral check could not read its graph.md; and nothing said which files a new product repository starts with.
- Test: the sweep records every product that has started, and one's failure does not stop the next; a product with no graph.md yet counts as none, and one that cannot be read still fails the check; a repository started from the template passes the checks every product must meet.

### J-175 One command starts a new product repository from the template (ADR-0022)
- Asked for by the owner, 2026-12-26: the files in `product-template/` are pushed to each new product repository by a command, not copied by hand.
- Test: an empty repository gets exactly the template's files as one commit on `main`; a repository that holds anything is refused and unchanged; without `--apply` nothing is pushed.

### J-176 A project's paid run starts only within its monthly budget (ADR-0051)
- Asked for by the owner, 2026-12-26: project based accounting, with a monthly budget per project. The amounts are in `enterprise/budgets.json`, which only a person may change.
- Test: with no budget for the month, or when the run's cap does not fit what is left of it, the run ends before any model call and says what it needs; a new month starts from zero; an amount added for one month counts in that month only; a call of unknown cost counts as the run's cap; every agent that calls a model for a project is checked.

### J-177 The AWS alert counts real model usage (ADR-0012)
- Found 2026-12-26: the alert filters on the service "Amazon Bedrock", but AWS bills each model as a service of its own ("Claude Sonnet 4.6 (Amazon Bedrock Edition)"), and it counts cost after credits. It read $0 at $43.15 of usage.
- Test: the budget covers the pinned models' own services and leaves credits out.

### J-178 The console has a view for the outcome owner and one for the factory manager, for any project (ADR-0021, ADR-0022, ADR-0049)
- Asked for by the owner, 2026-12-26. A toggle at the top switches between the two. Both have a drop-down of the current projects and a way to start a new one.
- **Outcome owner:** the conversation, approving an outcome, the project's status and its results, as the console has today.
- **Factory manager:** what waits for the owner (J-179), each project's spending against its month's budget, and the setup steps still to do.
- Test: each view shows its own sections and both show the drop-down; with two projects' records, a page shows only the chosen one's; the choice of view and project is kept from page to page; a draft made with a project chosen names its repository; a project that cannot be read does not hide the others.

### J-179 What waits for the owner is listed and answered in the console (ADR-0049)
- The factory manager's view lists it for every project, and shows on the toggle how many entries wait.
- Test: an unmet mandate, a reached budget and a job waiting for the owner are each listed with their evidence; an answer opens a pull request with exactly the change shown; an answer to an entry that has changed, or without the owner's session, is refused; the chat's model has no tool that answers; one email is sent per new entry.

### J-180 The owner starts a new project from the console (ADR-0049, ADR-0051, ADR-0022)
- The owner names the repository and sets the monthly budget. The console then shows the steps left (the repository from the product template, its branch protection, the gate app), each with a link to GitHub's own page for it, and marks each done from what it can read.
- Test: a repository name and an amount open a pull request with that project's budget and nothing else; the factory's own repository, a project that exists already, and an amount that is not a positive number are refused; a project with a step left is shown as not ready and no paid run starts for it; no function of the console holds a permission to create a repository or change its settings.

### J-181 The console's chat spends from its project's budget (ADR-0051, ADR-0021)
- Asked for by the owner, 2026-12-26: "We also want the console chat to bill against the same project budget".
- Test: every model call of a conversation counts in its project's month, a failed call too; with no project chosen, no budget for the month, or too little left for the most a message may cost, the message is refused before any model call and says why; a paid run counts what the chat has spent, and the chat what runs have spent; if either cannot be read, nothing is spent; the daily cap still holds.

### J-182 The console reads a product whose jobs are in its own files (ADR-0021, ADR-0022)
- Found 2026-12-26: a product's records name jobs that only its `graph.md`, `prd/` and `jobs/` hold. The console replayed the records alone, so tictactoe's status could not be read, and its results found no jobs. The tests' own records held their jobs, so they passed.
- Test: over a product with its jobs in its own files, the status and the results show each job as its evidence decides, in the deployed console too; only the product's own files are read, without a credential.

### J-183 A new project's repository starts with the factory's files (ADR-0022, ADR-0049)
- Asked for by the owner, 2026-12-26: "Can you have the starter files be automatically added from the factory itself during new repo provisioning?" The files include a workflow, which the gate app may not write, and the console may not create a repository. So the console's link opens GitHub's own page with a template repository chosen, which holds `product-template/`.
- Test: the link names the template repository; publishing makes that repository hold exactly `product-template/`, on top of its history, and does nothing when it does already; on `main`, CI fails while the two differ or the template cannot be read.

### J-189 A new project's repository is created and set up once the gate merges its budget (ADR-0022, ADR-0049)
- Asked for by the owner, 2026-12-26: "How can we make this an automated process". `tjgionet/pong` had its budget merged and then waited for a repository that nothing in the factory may create; an agent made it by hand, with the owner's yes.
- **The owner decides first.** ADR-0022 point 5 and ADR-0049 point 6 say the owner creates and protects each repository, and that no factory credential may. This job cannot start until the owner accepts ADRs that replace them and say which credential may do it, what else that credential can reach, and what it may never touch. The console and the gate app gain no such permission either way.
- To find out before that decision: whether a GitHub App can create a repository in a personal account without a token that acts as the owner, and whether the gate app can be added to one repository without one. A step that cannot be automated safely stays the owner's, and the console goes on showing it.
- Test: the gate's merge of a new project's budget starts it, and no other change does; the repository is public, comes from the template, and has its `main` and records branch protected before any run may start; a repository that exists already is never changed or replaced; a step that fails is shown as left to do, and a second try does only what is left; neither the console nor the gate app holds a permission to create a repository or change its settings.

### J-190 The chat reviews an outcome with the owner before it is approved (ADR-0029)
- Asked for by the owner, 2026-12-27, after a review by hand of Pong's first outcome found its keys named two ways, a bounce angle at which the ball never comes back, and a computer that never misses and yet gets more accurate ([#517](https://github.com/tjgionet/minimum-viable-factory/pull/517)): "I want this part of the product owner workflow during outcome refinement and done from the console".
- Test: the chat's instructions say to review each draft and each change to it, what to look for, to tell the owner each finding with a suggested fix and let them decide, to say when there is none, and that a change to an approved outcome is a new file.

### J-191 A project's requirements are in view from its start (ADR-0044, ADR-0016)
- Asked for by the owner, 2026-12-27. Code has checked the enterprise's requirements on every project from the start, and the product owner's paid run sees them (J-130). The chat that writes the outcome did not, and a new repository did not say where they are.
- Test: the chat gets the same constraints as the paid run, from the factory's `main`, and is told to name one that the outcome would break; if they cannot be read the chat says so and goes on; the console's page and a new project's README link to them, and do not repeat them.

### J-192 A change to an approved outcome is made in the console, from the same conversation (ADR-0014)
- Found 2026-12-27: Pong's outcome was revised in the conversation that wrote it, and approving it was refused with the code `already_exists`. An approved file is not replaced, and a draft's branch is used once, so the owner had to start again under a new name.
- Test: after a draft's pull request has merged, approving a changed draft opens a pull request with the outcome's next version, and the earlier file is unchanged; while the first is still open, it is refused with a reason in words; no code is shown to the owner without its meaning.

### J-193 An approved outcome is planned, reviewed and built without the owner starting each run (ADR-0002, ADR-0012, ADR-0014, ADR-0022, ADR-0051, ADR-0053)
- Asked for by the owner, 2026-12-27: "I would like the bedrock paid runs to start on their own after the outcomes were approved". Today only the merge is on a schedule. The product owner, the reviewer and each job's build start by hand: Pong's 13 jobs would take at least 15 starts.
- **What the owner decided, 2026-12-27:** "once I approve outcomes I expect that the factory starts and continues until the budget is" used up "or there is an elevation that needs human review (mostly scoped outcome conflict resolution)". ADR-0053 is that decision.
- To find out first: how one run starts the next within minutes. GitHub's schedule has been hours late, and a run that a workflow starts is not the owner's, which every paid job checks for.
- Test: an approved outcome that has merged is planned, reviewed and built in order with no act of the owner; nothing else starts a run, such as an outcome that did not come through the owner's approval; one paid run at a time, each within the month's budget; it stops, and the mailbox says why, at a reached budget, an open challenge, or a job that has used its attempts; the owner can stop it from the console.

### J-194 A project's budget is its only limit in dollars (ADR-0012, ADR-0051)
- Asked for by the owner, 2026-12-27: the $3 cap on a run "seems arbitrary and I propose removing it". Found then: tictactoe's dearest run cost about $0.70. The cap keeps the last $3 of every month from being spent, and while a build is under way the chat sets $6 aside for it. A run's cap is checked between calls, so it does not bound the last one.
- What takes its place: a model call starts only if the most it may cost fits what is left of the project's month, as the chat's calls already do. A call of unknown cost counts as the most it may cost, not as a whole run. The limits on a run's calls, tokens and minutes stay: they stop a run that goes wrong before it spends the month.
- Test: a run starts while its first call fits what is left, and stops before the first call that does not, keeping what it recorded; the month's budget is never passed, by a run, the chat, or both at once; a run that only repeats itself still stops at its calls, tokens or minutes; no workflow or page names a cap in dollars.

### J-195 A new project's first outcome can be planned and built (ADR-0045)
- Found 2026-12-27 with Pong, the first project whose first outcome has more than one job since the proof check became required. Its product owner wrote each criterion's tag in another form, code read none, and no criterion was linked to the outcome. Then the gate refused the first job's code because the other 12 were not built ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52065212014)).
- Test: a new project's criteria name the outcome lines they serve, with one more answer if they do not, and a revision keeps them; a job's code is judged without the criteria that only wait to be built, and still not merged into a tree where another job's test is red or a delivered job has none; `main` itself is not green until all is built.

### J-196 Everything that waits for the owner can be answered in the console, together (ADR-0049, ADR-0025)
- Asked for by the owner, 2026-12-27: "this should work from the console". After Pong's second review nine jobs waited, with 12 findings. The console offers only to send a job back, takes one answer at a time, and the next one waits until the gate has merged it, on a schedule that is often hours late. The answers were given in chat, and an agent sent the jobs back by hand.
- Test: a project's waiting jobs are shown together, each finding in plain words with a suggested answer; the owner can answer or dismiss each finding, with a reason, and confirm them all once; one change holds them all, and is applied without waiting for a schedule; an answer to a finding that has changed since is refused, and the others stand.

### J-197 A job's file that does not parse is refused (ADR-0005, ADR-0041)
- Found 2026-12-27: Pong's first tests held a syntax error. Tests merge while the product's checks are red, so the gate merged and locked them, and no code could pass ([pull request](https://github.com/tjgionet/pong/pull/3)).
- Test: a test or source file that is not valid TypeScript is refused with its path and what is wrong, by the agent's job and by the gate; one that only imports code not written yet is not.

### J-198 The product owner plans no job for what is already there (ADR-0029, ADR-0044)
- Found 2026-12-27: the first of Pong's 13 jobs only restated enterprise requirements, decisions and the starter files, and all the others waited for it.
- Test: the product owner's instructions say that the factory checks each constraint itself and what a new repository starts with, and to write no criterion or job that only restates either.

### J-199 A review of linked jobs is recorded, and the Reviewer sees the other jobs (ADR-0025, ADR-0029)
- Found 2026-12-27 with Pong: once its criteria named outcome lines, the recorder refused the whole review and its 19 findings were lost; two of them said no job covers what jobs not under review do cover ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52066735374)).
- Test: a review of jobs whose criteria name outcome lines reaches the recorder whole; the Reviewer is shown the titles of the outcome's other jobs, told that what they cover is not missing, and cannot challenge them.

### J-200 The code of a job with several test files can merge (ADR-0039)
- Found 2026-12-27 with Pong's first job: its code passed every check and never merged. The gate looks at how a job's tests ran at the commit that added them; the factory commits one file at a time, and CI runs only at the last ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52122390169)).
- Test: a job's tests are judged at their oldest commit that CI ran, with every test file there; tests that passed before the code are still detected; a check still running, or not there yet, is waited for.

### J-206 A revision keeps its outcome lines, and may be mended once (ADR-0045, ADR-0029)
- Found 2026-12-27 with Pong: J-195 refuses a revision whose criteria drop their outcome lines, but the reviser was never told of them, and a revision of nine jobs was lost ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52130842344)).
- Test: where a PRD names the lines its criteria serve, the reviser is told the tag's form and gets one more answer, shown the refusal, if a tag is refused; no other refusal is answered again.

### J-207 A job may change what puts its work in front of the person (ADR-0029)
- Found 2026-12-27 with Pong: J-2 was to draw the play area, but could change only two new files, not the page that must load them, so its code was refused ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52131049279)). Tictactoe's jobs could all change `src/`.
- Test: the product owner's instructions say that a job's anchors include the page or server that must load what it adds, `src/` unless it must not touch part of it, and never `tests/`.

### J-209 A test expects what follows from the values it set (ADR-0029)
- Found 2026-12-28 with Pong: J-5's test lost a ball it had set to speed 5, then expected the next ball at the starting speed, 3, though the criterion says the lost ball's speed is kept, so code that follows the plan was refused ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52206499965)).
- Test: the testing agent's instructions say that when a test sets a value itself, what it expects follows from that value and the criterion's words, not from a value read earlier.

### J-210 The next attempt sees what the last one changed (ADR-0035)
- Found 2026-12-28 with Pong: J-8's refused code changed a large file near its start and its end. The fact held everything between, 234 removed lines, and was cut before the first added line, so the next attempts never saw the code that failed and repeated its mistake ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52216175321)).
- Test: a refused attempt's diff holds only the lines that changed, however far apart, with the line number where each later run of changes starts.

### J-211 A fault becomes follow-up work by rule (ADR-0052)
- Asked for by the owner, 2026-12-28. J-195 to J-210 were each written down by hand, most of them after a fault stopped a run on Pong.
- The first rules: a job's attempts fail the same test twice in a row; a run stops for a reason that is not the agent's work; a job's own test is changed because it was wrong; a delivered job is no longer proven.
- Test: records that match a rule make one follow-up that names its cause and the run; the same cause seen again makes no second one; records that match none make none; a follow-up is listed for the owner with its evidence, and nothing is built from it until the owner accepts it; run over Pong's records of 2026-12-27 and 2026-12-28, the rules find J-8's repeated failure and J-5's wrong test.

### J-212 A fault leads to a search for more like it (ADR-0052)
- Asked for by the owner, 2026-12-28. The same kind of fault has been met one place at a time, each when it stopped a run.
- Test: a follow-up's search covers the factory, the starter files and each project; each match kept is a follow-up linked to the first fault, with its file and line, and each one set aside has a reason; a search that finds nothing is recorded with what it searched; a pattern becomes a check only when the owner accepts it; a search that does not fit the project's month does not start, and says so; given J-210's fault as it stood before its fix, the search finds J-213's.

### J-213 The consistency reviewer is told what it was not shown (ADR-0046)
- Found 2026-12-28 by searching by hand for more of J-210's fault. The reviewer is given the first 40,000 characters of `graph.md`, which is past 56,000: the newest jobs and the whole table of decisions are cut, and nothing says so. A pull request's diff and each decision are cut the same way.
- Test: for a change that names a job or a decision, the reviewer is shown that row of `graph.md` wherever it stands; whatever is left out of `graph.md`, the diff or a decision is named to the reviewer and in its comment.

### J-214 The owner's reason for more attempts reaches the builder (ADR-0025, ADR-0050)
- Found 2026-12-28. Pong's J-8 used its six attempts and the owner sent it back saying what to do instead. Only the reviser is given such a reason, so the builder would have been paid to try again without it.
- Test: the brief of the agent that writes the code carries the reason of the owner's latest send-back that followed a refused attempt, on every attempt until the job is delivered, marked as content; a reason given before any attempt, or for another job, is not carried.

### J-215 A passing fault at GitHub does not lose a record (ADR-0004, ADR-0022)
- Found 2026-12-28. Twice in one day a paid attempt's run record was not written, because GitHub answered 422 and then 500 when asked to make the new tree, and it was asked once.
- Test: a read, a new tree or a new commit that GitHub fails is asked for again, three times in all, and the record is written; moving the branch is never asked twice; a plain refusal is not asked again.

### J-216 The owner advises a job before its attempts are used (ADR-0050)
- Found 2026-12-28. Three attempts in a row at Pong's J-8 made one mistake that the owner's reason did not speak of. A job with attempts left cannot be sent back, so the only ways on were to pay for the rest of them or to stop.
- Test: the owner's advice is in the next attempt's brief in place of the reason before it, and gives no more attempts; only the owner gives it, with a reason, and only for a job that was refused and has attempts left.

### J-217 What a pull request tested is not waited for again on main (ADR-0032)
- Found 2026-12-28. After Pong's J-8 merged, the factory waited 2.5 of the job's 7.5 minutes for main to test the files that its pull request had just tested.
- Test: a merge that holds exactly the files its pull request's checks passed on is recorded at once from that run; in every other case main's own checks are waited for.
### J-218 An empty test file is not taken as a job's tests (ADR-0005, ADR-0039)
- Found 2026-12-28. The test writer of Pong's J-11 described twelve tests and handed over an empty file ([pong #48](https://github.com/tjgionet/pong/pull/48)). It merged, the code was written and paid for, and only then did the gate see that the tests had passed before it. The gate also kept judging the first commit of a job's tests, so a job whose tests were replaced could never merge.
- Test: a test file with nothing in it is sent back to the test writer in the same run, and refused by the gate before it merges; tests that are replaced before the job's code are judged where they were replaced.

### J-219 A job's tests and code reach main in one merge (ADR-0054)
- Found 2026-12-28. A job's tests reached main before its code, so main was red until the code came, and no other job could be built beside it.
- Test: accepted tests stay off main, locked, and arrive with the job's code in one merge, after every check has passed on exactly what main then holds; a job that no longer fits a main that moved is built again, and that is not one of its tries.

### J-220 Independent work runs at the same time (ADR-0054)
- Found 2026-12-28. The owner: "speed and time are my limiting factors". Projects waited for each other, and Pong's J-11 and J-13, which do not need each other, were built one after the other.
- Test: every project with something to do is worked on at the same time, and up to three jobs of one project whose requirements are delivered; a job that makes main fail is built alone; every step and job has a run record of its own.

### J-221 Code that nothing uses is given back (ADR-0005)
- Found 2026-12-28 with Pong: J-13 put what an obstacle hit does in a file that only its unit tests loaded. Every check passed, it merged and counted as proven, and in the live game the ball went straight through the obstacles ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52343281905)).
- Test: a new source file that no code of the product reaches, whatever the tests load, is named to the agent that wrote it, which may still hand over a change that uses it, and is refused if it does not; one that is imported, loaded by a page or started by a command is not.

### J-222 A test plays the product, not only its parts (ADR-0029)
- Found 2026-12-28 with Pong: J-13's eleven tests all called one function, for criteria about what happens to the ball in the game, and passed while the game never called it ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52343281905)).
- Test: the testing agent's instructions say that a criterion about what happens in the running product is tested there, that a unit test alone does not show the product uses the code, and that in a product with a page at least one of the job's tests opens it and fails unless the new behaviour is there.

### J-223 A paid result is not lost for its size (ADR-0052)
- Found 2026-12-28: two finished searches were lost because one pattern matched every job's number, thousands of lines, and all were named in the report, more than one job can hand to the next. Two more were refused because the answer left out some matches ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52343281905)). A large code change is handed on the same way and could be lost too.
- Test: a report names the first places it did not show and counts the rest, and fits; what the narrowest pattern finds is shown first; matches left out of an answer are asked about once more, and only those; a patch too long to hand over as it is arrives whole, and one that cannot fit is said to be too long.

### J-224 Nothing is paid for while no code could merge (ADR-0041, ADR-0045)
- Found 2026-12-28 with Pong: a new test gave two of J-13's criteria a second test, and the gate merged it. Three builds passed every test, cost $1.85, and were refused because a criterion has one test ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52365318922)).
- Test: a test change that gives a criterion a test in a second file is refused, and says where the first is; a label may move between files; while a criterion has two tests no build is started, and the owner is told which.

### J-225 A search is told what went wrong, or says it cannot tell (ADR-0052)
- Found 2026-12-29: the search for more like "No longer proven: J-13" was given the name of a test file and nothing of what went wrong. It searched for a placeholder, and that was recorded as the fault's search, never to be made again ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52418260520)). A locked test that was wrong was told as thinly.
- Test: a search is shown the story of the fault's job, the test file and what the commit changed, read from the project, and what cannot be read is said; the record of a lost proof keeps what the tests said; an answer that it cannot tell searches for nothing and is recorded as that, not as a search; the fault is chosen again only once more is known of it, or when the owner names it.

### J-226 A refused run records why (ADR-0052, ADR-0008)
- Found 2026-12-28 with Pong: a run whose work was refused said why only in its own summary, and its record did not. Twelve of the project's 17 follow-ups came from that: "The record does not say why; the run does." None could be acted on or searched for ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52343281905)).
- Test: the record of a refused run holds the reason and its detail, on one line and within its limit; one that finished holds none; every agent's command ends its record this way; the follow-up shows the reason.

### J-227 A run that has nothing left to do ends (ADR-0053, ADR-0054)
- Found 2026-12-29 with Pong: the second of a run's 20 steps found nothing more to do, and the other 18 each started a machine to find the same, for seven minutes. The project's next run waits for that ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52418260520)).
- Test: a step that finds nothing more to do says so; the steps come in groups, one after another, and once any step has said so no later group starts; a step that failed or said nothing stops none; there are still 20 steps, each with its own number.

### J-228 One fault is one entry in the mailbox (ADR-0052, ADR-0049)
- The owner, 2026-12-29: "the mailbox lists follow-up items repetitively". Pong had 18 follow-ups for 5 faults: one fault, runs that did not record why they were refused, was listed 12 times, as five runs and as seven places a search found.
- Test: what a search found is shown with the fault it is like, runs whose records do not say why are shown together, and so are one job's repeated failures; the entry says how many more there are and holds the evidence of each; one answer settles all that were known that day, and what is seen later comes back; the owner is not told again of an entry that only grew; a run that does not say why is searched for once, not each time.

### J-229 The console says first whether you have anything to do (ADR-0049, ADR-0014)
- The owner, 2026-12-29: the console is "not very intuitive"; "I really want a don't make me think approach", for two personas, the outcome owner and the factory manager, "outcome oriented and well differentiated between LLM and deterministic code".
- Test: each view opens with one band that says whether anything needs the owner, counting only what work waits for, with a link to it; the outcome owner sees what is being built before what is done, and the records folded away; the manager sees decisions, then runs and money, then what can wait; a text a model wrote is marked as such, and what code checked is marked differently; the pages have one stylesheet from their own address, and still no inline style and one script.

### J-230 A plan refused for its form is mended, not lost (ADR-0042, ADR-0029)
- Found with Pong v3 (run 52428559205, 2026-12-29): one plan lacked two fields of its last job, and three revisions in a row held a criterion over 500 characters. Neither agent had been told of that limit, each refusal ended the run with nothing, and the factory stopped: $1.12 for no work.
- Test: the product owner and the reviser are told how long a criterion may be; an answer refused for its form is shown to its agent with the refusal, which names the criterion and its length, for one more answer; a second one only if the refusal is a different one; a refusal that is not about form still stands.

### J-231 A new rule that replaces an old one says so to everyone (ADR-0042, ADR-0041, ADR-0029)
- Found with Pong v3 (runs 52433393535 and 52433832396, 2026-12-29): the reviser, told of one exact form for a tag, dropped each "replaces"; the reviewer, never shown them, challenged each new rule for contradicting the old one's test; and it refused, rightly, the lines "Owner: change locked test" the planner was told to write, since no test can prove one.
- Test: the reviser is told how a tag names what it replaces, and a revision that drops one is sent back to be mended; the reviewer is shown what each criterion replaces and told that the replaced test changes with the owner's yes; a criterion that only tells the owner to change a test is refused as a matter of form, from the product owner and the reviser.

### J-232 The outcome owner approves a new rule in the console (ADR-0042, ADR-0049)
- The owner, 2026-12-29: "I suppose the outcome owner needs to own those contradicting mandates". A new rule that would replace an old one held its job back, and nothing in the console said so.
- Test: once its job is reviewed with no challenge open, each new rule that would replace earlier ones is asked in the outcome owner's view of its project, with the words of both, and not in the manager's list, which says where to answer; one press shows the exact change and one more confirms it; the gate records the yes only while both rules read as they did, and the job can then be built.

### J-233 A new rule replaces an earlier job's, not its own old wording (ADR-0042, ADR-0029)
- Found with Pong v3 (run 52439562848, 2026-12-29): told to name what a criterion replaces, but not shown the earlier jobs' criteria, the reviser named the old wording of the very job it was revising. The five old rules that forbade the new ones were not named.
- Test: the reviser is shown each earlier job's live criterion with its ID; a revision that replaces a criterion of its own job, or one that does not exist, is mended; a job's own old wording, once named, can be taken out again.

### J-234 A changed outcome reaches the plan made from it (ADR-0022, ADR-0023)
- Found with Pong v3, 2026-12-29: the owner added a line to an outcome that was already planned. The plan kept its own copy without it, no criterion could serve the line, and a revision may not touch the copy.
- Test: an outcome whose Done when list differs from its plan's copy, and that changed after the last review, is reviewed again, once; a revision brings the copy up to the approved outcome, its criteria may serve the new lines, and the gate refuses a copy that is anything else.

### J-236 The product owner settles what a last review raises (ADR-0025, ADR-0029)
- Found with Pong v3 (run 52450996322, 2026-12-29): the nine challenges of a last review all waited for the owner, and none was a decision for them. The owner: "I shouldn't need to answer on the fireworks. The visibility requirement was clear in my first description."
- Test: after a job's last review the next step is one more revision, and the console asks nothing; the product owner answers each challenge as changed, kept or the owner's, and one left out is mended; the gate records the answers once the criteria are on main, and refuses one that did not change what it says, or that sets a mandate aside; only a challenge left to the owner is asked, with what is to be decided; two such revisions that settle nothing wait for the owner.

### J-235 A criterion states its own fact (ADR-0042, ADR-0029)
- Found with Pong v3 (run 52450996322, 2026-12-29): two lines of its outcome said "This replaces version 2's rule", and four of the reviewer's nine challenges said only that a new rule contradicts earlier ones its tag already named as replaced. The owner: "they should be independent facts".
- Test: a criterion whose words speak of another criterion or rule is mended, in a plan and in a revision, while its tag may still name what it replaces; a challenge that only says a criterion contradicts what its job already replaces is left out and listed in the run's summary; the outcome's conversation is told the same.

### J-237 A criterion a revision removed is asked for nowhere (ADR-0045)
- Found with Pong v3 (run 52510284939, 2026-12-29): a revision shortened J-17's list, and an old, closed challenge still named one of the criteria it dropped. The records keep that criterion as history, and the proof check asked for its test, so no job's code could merge.
- Test: a criterion kept only as history is not in the proof check, the list of criteria without a test, or the colours; one that is in the plan still is.

### J-238 What would be refused is mended in the same run (ADR-0005, ADR-0029)
- Found with Pong v3 (runs 52510284939 and 52528328518, 2026-12-29): one test for three criteria, a file with no path and a file given twice were each refused after the run was paid for, and the next run began from nothing. Only an empty test file was sent back while the agent could still mend it (J-218).
- Test: files that would be refused, for their paths, their form or the criteria their tests name, are sent back to the agent in the same run with the reason, and its next answer is taken; one never mended is still refused with that reason.

### J-240 Tests that cannot pass the type check are not accepted (ADR-0027, ADR-0005)
- Found with Pong v3 (run 52528328518, 2026-12-29): the tests accepted for J-18 had a type error of their own. The code may not change them, so no code could pass, and a paid try was lost.
- Test: tests whose own file fails the product's type check are refused with the error, and the next try is shown it; an error that only the missing code causes does not refuse them.

### J-239 An outcome is mapped before it is planned (ADR-0058, ADR-0029)
- The owner, 2026-12-29, on Pong: "This proves the need to really understand the problem space and the solution space before we start building", and "I want all initiatives to win from this learning."
- Test: the conversation is told to map the whole product before it calls an outcome ready: each thing that can change and what controls it, every pair of rules, each extreme in numbers, events that happen together, what happens if the person does nothing or leaves, and what differs between devices; it tells the owner the side effects of a choice before saving it, and offers something to try where a rule must be felt; an outcome with no map, or with an entry the owner has not settled, cannot be approved, and is not planned; one approved before this still can be; a conflict raised by a review or a build is shown to the owner with every other entry it touches.

### J-241 A plan is reviewed item by item, and the review has an exam (ADR-0058, ADR-0029)
- Found with Pong v4 (run 52580582704, 2026-12-29): the plan said 45° beside jobs not yet built that said 70°, had no rule for entries of its map, and could fail an older test. The reviewer had been shown none of it, and a person found it. The owner: more should be caught "during that step rather than hoping the orchestrator catches it".
- Test: the reviewer sees every other rule of the product, of jobs built or not, and the locked test of each older rule set beside a new one; code sets each new rule beside those most like it, first those with another amount in the same unit; a clash, or an entry of the map with no rule, becomes a challenge, and a review that leaves an item unanswered twice is refused; a plan that names no rule for an entry of the map is refused and mended; a review of a plan with known faults is graded by code, which says what it found, what it missed and what else it raised.

### J-244 The operator proposes changes to the factory (ADR-0056, ADR-0029)
- Step 3 of ADR-0056, built only after the owner's yes to it.
- Test: a cause in the factory itself leads to a pull request of tests and one of code, each naming the failure; neither can merge without the owner.

### J-243 The operator proposes changes to a product's plan and tests (ADR-0056, ADR-0041)
- Step 2 of ADR-0056, built only after the owner's yes to it.
- Test: the operator's change to a plan or a locked test is a pull request the gate holds to the same rules as any other; the owner's answer in the console, and nothing the operator writes, lets it go on.

### J-242 The operator finds the cause when work is stuck (ADR-0056, ADR-0053, ADR-0051)
- Step 1 of ADR-0056. Asked for by the owner, 2026-12-29.
- Test: work that stops starts the operator once for each cause; it reads the run, the records and the code, and writes nothing to any repository; the owner is shown one question with what is stuck, why, what is proposed and what it costs, and is emailed; at the end of its own budget it is not started, and the owner is told that work stopped.

### J-245 The factory's agents run on Claude Sonnet 5.6 (ADR-0057, ADR-0034)
Sonnet 5.6 refuses a request that forces a tool, always thinks before it answers, and refuses a conversation whose earlier turns changed. The calls to Bedrock fit the pinned model: they ask for a tool in words, leave room for the thinking and count it in what a call may cost, send the model's turns back as they came, and treat an answer without a tool as a turn that is asked again, within the same budget. Requests to Sonnet 4.6 do not change.

### J-246 A builder is not shown the tests of jobs that wait (ADR-0054, ADR-0031)
Tests that were accepted wait for their job's code. A builder reads its own job's waiting tests, and never another job's: those are not on main, their code is not there, and a builder told that all tests must pass builds the other jobs too. Pong's J-22 did that for J-23 and J-15, twice, and broke the keys.

### J-249 A first version's tests are shown to catch a broken promise (ADR-0058, ADR-0039)
- A project may start with code. The gate takes its first version once its checks pass and, for each promise, its test has failed on a copy that breaks it; until then nothing is planned for it.
- Test: a first version with a test that passes on every broken copy is refused, naming the promise; one whose tests each fail on theirs is recorded as delivered, with those runs as evidence; a later job's tests must still fail before its code.

### J-248 The key promises are found before any test is written (ADR-0058, ADR-0029)
- The lesson is Pong, whose 12 lines became about 140 rules. Before an outcome can be approved, each of its lines is put to three questions: would the owner be upset to lose it, does it have one meaning, and does another line say the same or does it only say how the product works? The owner sees each doubt with a simpler wording to choose. The planner writes one criterion for a promise, unless one test cannot check it.
- Test: an outcome with a doubt the owner has not answered cannot be approved, and one with all answered can, whatever its number of lines; the conversation's and the planner's instructions say it, and that what is no promise is a concept.

### J-247 A new project starts with something to use (ADR-0058, ADR-0029)
- The console's conversation about a new product asks who it is for, how it should feel, what must never happen, and whether a mistake would be costly, before it writes any line of an outcome. It asks for a version to use, and writes the promises from what the owner says about it.
- Test: the instructions say so; an outcome for a product with no code cannot be approved until it names the version the owner liked, or says that a mistake is costly and what was tried.

### J-250 Discovery drafts the promises, and the owner corrects them (ADR-0058, ADR-0029)
- The lesson is the factory's own mandates. It had 173 rules, and 48 of them protect one of the twelve things its owner cares about ([#660](https://github.com/tjgionet/minimum-viable-factory/pull/660)). They were found in one short conversation, because the agent drafted them from what the owner had said and the owner corrected the draft. The owner, 2026-12-29: "this type of mandate analysis is what I had intended for the mapping this is the process I want repeated during discovery".
- Test: the conversation is told to draft the promises itself from all the owner has said and what the product already does, saying which are its own guesses; to have the owner say yes, no or what is missing, and keep their words as the reason; to sort everything else into what protects a promise, what is only how it works, and what holds nothing; to say what no promise covers and what nothing could prove yet; to show it as one short page, before it writes a Done when line; and to ask in the map only about what touches a promise.

### J-255 A secret never reaches a product's repository (ADR-0016)
- Found 2026-12-30, reading the factory against kit 0.22.0: ER-001 says a scanner runs over every patch before the gate applies it. The gate that builds use never ran it. A made-up AWS key passed; the scan ran only on main, after the code was public.
- Whatever an agent hands over for a product, code, tests or plan, is scanned before a branch is made. The agent is told while it can still mend it. The key itself is never shown, and the trace of a run that wrote one is not kept.
- Test: a patch, a plan or a revision with a secret-shaped string is refused before anything is written; the builder is told and may hand over a clean one; the refusal names ER-001, the file, the line and the kind, never the value.

### J-256 The hollow implementation is tried on the gate that builds use (ADR-0005)
- Found 2026-12-30: the canary (J-204) put its hollow code through an older gate that no run uses, so its pass said nothing of the one that merges.
- The canary's tests and code go through the gate that merges jobs, with a GitHub that holds them in memory and runs their tests for real.
- Test: the gate that builds use refuses the hollow code and merges the real one; a gate that ignored a failed check would fail the canary.

### J-257 A job hears what earlier jobs learned about its files (ADR-0031, ADR-0029, ADR-0007)
- Found 2026-12-30: no fact is in the records of Pong or tictactoe. The brief has a place for them (J-402), but the agents had no way to give one, and the live brief took every one for stale. Only a second try of the same job saw what the first learned.
- The implementer may say, with its files, up to three things a later job on them could not see from the code, each about files it changed, read or was shown. The gate records them once the job is merged. A later job's brief has those about its files that have not changed since, and the agent names the ones it relied on.
- Test: what a merged job learned is in the brief of the next job on those files, as data; not once a file it is about has changed; a refused job leaves none; one about files the agent neither changed, read nor was shown is dropped; what an agent relied on is recorded.

### J-258 The measures that were missing are taken, and shown (ADR-0047, ADR-0049)
- Found 2026-12-30: escaped defects (WO3) and the owner's effort (WO6) were not measured, claim accuracy (WO4) read claims no run writes, and the others appeared only when a person ran a command.
- Over the last 30 days, for each project: what broke after it was proven, for each 100 delivered jobs; of the tries an agent handed over as done, the share that merged and is proven; the owner's answers for each delivered job; and the share of delivered jobs that used what an earlier job learned. The console shows them beside lead time and cost. Minutes are not known, and it does not guess them.
- Test: each measure's known answers; no value where there is nothing to divide by, never a zero; the console shows them for each project.

### J-259 A call to a tool an agent was not given is a finding (ADR-0007, ADR-0008)
- Found 2026-12-30: ADR-0007 has every refused call recorded. Agents' calls are answered by code that knows only the tools of their role, so another tool does nothing, but nothing said that one was asked for. The allowlist of J-302 was not used by any run.
- When the gate records a run, each call to a tool its role does not have is a finding that names the role, the tool and the run.
- Test: such a call leaves one finding; calls to the role's own tools leave none; every role that calls a model has its list, and a new one without a list fails.

### J-260 A first version is reviewed before it is taken (ADR-0058)
- Found 2026-12-30: ADR-0058 point 2 asks for a review and for every requirement in scope before a liked version becomes the product. The gate asked for neither. The reviewer could not have read it either: it passes over a job that has tests.
- The reviewer reads the promises and rules of a version that waits to be taken, though its tests exist. The gate takes it once a review has read it, no challenge on it is open, and every requirement that binds the product is met or waived. A first version already taken stays taken.
- Test: one that no review read, with an open challenge, or with an unmet requirement is refused, and the refusal says which; the reviewer reads one that waits, and not again once it is taken.

### J-261 A control that no run uses fails the factory's own check (ADR-0046)
- Found 2026-12-30: five controls were built, tested and counted as working, and no run used them (J-255, J-256, J-257, J-258, J-259).
- The factory's check follows every workflow and function to the modules they load. A module that no run reaches, or that only the checks themselves reach, fails, unless a list says why it is kept. An entry that is no longer true fails too.
- Test: a module nothing loads fails and is named; one that only the canary loads fails; one on the list with its reason passes, and fails once a run uses it or it is gone.

### J-263 The packages a product uses are checked against npm (ADR-0009)
- Found 2026-12-30: ADR-0009 has every package checked before it is used. The check (J-305) was built for an agent's request, and no agent can make one, so nothing checked the packages the products do use, or the ones those bring.
- Each time the gate records a product's main, it asks npm about the packages. Those the product names must pass every check of ADR-0009 point 2; those installed with them must have no known critical vulnerability. It asks again while the code stays the same, because a vulnerability can be found later.
- When npm cannot be asked, new code does not pass and code already checked keeps its answer.
- Test: a package too young, unlicensed, near a popular name or with a critical vulnerability is named; one that a package brings is asked about too; an answer that changes is recorded once; an outage passes nothing new.

### J-264 A live agent's call to a tool it was not given is recorded (ADR-0007, ADR-0008)
- Found 2026-12-30, after J-259 merged: with the live model, such a call ends the run in the code that reads Bedrock's reply, before the reply is kept. So J-259 would have recorded nothing, and the call's cost was lost as well.
- The error names the tool in words the gate reads, and carries what the call cost. The run still ends.
- Test: through the code that reads Bedrock's replies, such a call leaves the finding and its cost; so does the cost of any other reply that cannot be used.

### J-269 What is approved already says so, and cannot be approved twice (ADR-0014, ADR-0049)
- The owner (2027-01-01), about the Approve button once a pull request was made from it: "While the text remains the same as what was approved. The button should be disabled and have the text say approved possibly with a link to the PR that was generated". After a reload the button offered again what was already on main.
- Test: an approval is kept with its conversation, with the hash of what was approved and its pull request; the page then shows Approved, a button that cannot be pressed, and a link to the pull request, also after a reload; a draft whose text has changed can be approved again, and one changed back says Approved; text approved before this, which main already has, says so with a link to the file; a refused approval keeps nothing; an approval that cannot be kept is still told as made.

### J-268 The console lists a project's recent conversations (ADR-0021, ADR-0049)
- The owner (2027-01-01): "add a session drop down in the factory console so i can easily navigate to recent sessions without needing the id to add to the url". A conversation had an address (J-266), and nothing in the console led to it.
- The list is kept beside the conversations, one entry for each project, so front needs no right to read the whole table.
- Test: a project's conversations are offered newest first, named by their outcome or else by their first words, as text and never as markup; choosing one opens it, and the first choice starts a new one; a message puts its conversation in the list, and so does opening one that is not there; one of another project is never listed; a list that cannot be read or written stops nothing else.

### J-267 The console's page loads quickly (ADR-0021, ADR-0049)
- Found 2026-12-31: a page took 15 to 25 seconds, and the console answered two requests at once, so the owner's sign-in was refused with "Reserved Function Concurrent Invocation Limit Exceeded". The time went to computing, not to GitHub: each look-up in a product's records went through all of them and copied far more than it returned.
- Test: a look-up of one test's evidence or edges, or of one kind of node, takes no longer because there are many others, and still returns the caller's own copy, in the same order; a job's refused attempts are found without copying other kinds of record; the console has a whole processor.

### J-266 A conversation in the console can be opened again, and an ended sign-in says so (ADR-0049, ADR-0021)
- Found 2026-12-31 with the outcome of positive-feedback: after an hour the owner approved and was told "Something went wrong that this page has no words for (401)". They closed the tab. All 26 messages were saved, and nothing in the console could open them.
- A conversation has its own address, which the page takes on at the first message. Signing in from it comes back to it.
- Test: the address shows the conversation's messages, as text, and its draft; one of another project, or none, is not shown and the page says so; every request that finds the sign-in ended says so with a link that opens in a new tab, and what was typed stays; a sign-in comes back only to a page of the console.

### J-262 The documents agree with kit 0.22.0 (ADR-0046, ADR-0050)
- What 0.22.0 asks for is J-247 to J-249 and J-260. The version the documents name moves to it, and README's list of deviations has every one a decision admits.
- A promise in PRD-008 is proven by a test of code the factory runs. One was not: "a package is checked before it is used" named the tests of J-305, whose check no run uses (J-261).
- Test: a decision that departs from the kit and is not in README's list fails the check; so does a promise whose test is not there, or tests a module no run loads.

### J-251 A test that fails at random does not refuse good code (ADR-0032, ADR-0041, ADR-0054)
- Found with Pong v4: a long accepted test, J-5#3, failed 3 times in 50 on main and refused J-20's good code ([pong #115](https://github.com/tjgionet/pong/pull/115)), and a random failure had held up the version once before. A person found it both times. No model is needed: running a test costs no budget.
- When a job's code fails only in tests of other jobs, those tests run 50 times on main without that code. One that fails there too fails at random: its two results at one commit are recorded, which already lets it be mended (ADR-0041), and it becomes a follow-up. The checks then run again on the job's code, and the refusal is not one of the job's tries. Nothing is set aside: code still merges only when every check has passed (ADR-0054).
- Before a job merges, its own new tests run 10 times on its code. If one both passes and fails, the job does not merge, and its tests are written again.
- Test: a failure that main never shows refuses the code, as today; one that main shows at random runs the checks again and costs no try; code that fails again is refused; a job whose own new test passes and fails does not merge.

### J-252 Jobs built together do not stop one another for money (ADR-0051, ADR-0054)
- Found with Pong's J-21 near the end of its budget: each job built at the same time sets aside the most its next call may cost, so together they held more than they would spend, and calls that would have fitted one after another were refused.
- A step starts only as many jobs as the money left can hold a first call for, and at least one. A call that does not fit while another job of the same run holds money waits until that money is counted or given back, for at most 10 minutes; then it stops, as today. The budget is never passed.
- Test: with money for one call, one job starts and not three; a call that does not fit waits while another holds money and goes on when some is given back; with nothing held it stops at once; no order of calls spends more than the budget.

### J-253 The operator looks as soon as a second try fails the same test (ADR-0056, ADR-0050, ADR-0029)
- Found with Pong: tests that no correct code could pass cost paid tries until a person read them. J-23's code failed one five times, and passed at the first try once the test was mended ([pong #96](https://github.com/tjgionet/pong/pull/96)); J-5's test contradicted its own rule ([pong #23](https://github.com/tjgionet/pong/pull/23)). J-22, J-15 and J-18 had tests like them ([#95](https://github.com/tjgionet/pong/pull/95), [#103](https://github.com/tjgionet/pong/pull/103), [#84](https://github.com/tjgionet/pong/pull/84)).
- The operator (J-242) looks only once a job has used all its tries. It also looks when two tries of a job, one after the other, fail the same test, and answers one question first: does the test ask for more than its rule, or for what no correct code can do? If it says so, with the lines that show it, the job is not tried again until the owner answers. If it does not, the tries go on. It looks once for each test, from its own budget, and still changes nothing. Without a budget, everything goes on as today.
- Test: two tries that fail the same test bring one look, and two that fail different tests bring none; a finding that the test is wrong holds the job and asks the owner; any other finding holds nothing; no look is made without the operator's budget.

### J-254 What is finished does not look unfinished (ADR-0047, ADR-0049)
- Found 2026-12-30: the console still offers advice on tictactoe's J-27 and J-33, whose rules are proven, and it cannot be dismissed. Pong's job list said "open" beside ten delivered jobs, as version 2's and tictactoe's had before; each time a person corrected it.
- Test: a job whose every current rule is proven brings no advice, and one that is refused again after a rule of it is no longer proven does; the plan's agents write no status in a product's job list, and a list with one or without still loads.

### J-188 What did not run is not recorded as a pass (ADR-0032; kit V1)
- On a product's main, a required check that concluded `skipped` or `neutral` was recorded as passing evidence and proved every job, and so was a skipped browser test. Found on 2026-12-26 by giving the gate such a run; none of the 131 check runs behind tictactoe's evidence was skipped. Only `success` passes. The gate reads the test report of a passing run too, and a test that was skipped or never ran does not pass; where no report can tell, a file that can skip a test does not pass.
- Test: a skipped or neutral check proves no job; a skipped browser test fails only its own criterion; a browser test file the report does not hold, and a unit file that can skip a test, do not pass; at a merge, such a file waits for main's own run.

### J-184 A job is tried up to six times, each time another way (ADR-0050; kit 0.21.0)
- Asked for by the owner, 2026-12-26: "Let's pull in the kits changes first", with the kit's number of attempts.
- Test: a job is on the frontier after five refusals and not after six; after a delivery or a send-back the count starts again, with five after a delivery; of two delivered jobs that pursued a criterion now red, only the one delivered last returns, and neither while a job not yet delivered pursues it; an attempt's approach is recorded with what it learned and shown to the next; an approach that repeats an earlier one is refused, and the implementer's instructions say to state it.

### J-185 A challenge is to a criterion (ADR-0050; kit 0.21.0)
- Test: the reviewer's challenge is recorded on the criterion it names, or on each of the job's criteria if it names none; a job that pursues a challenged criterion is neither dispatched nor proven; a challenge recorded on a job before this still holds that job, and one whose criterion a revision removed does not make the records unreadable; the reviewer's instructions say to name the criterion.

### J-186 Unproven criteria that no job covers are listed (ADR-0050; kit 0.21.0)
- Test: a criterion that is not proven and that no job in the product's graph pursues is listed, on the status page too; one that is proven, replaced, or pursued is not; a criterion of an unmet mandate is listed with its mandate, and not once the mandate is waived.

### J-187 The documents agree with kit 0.21.1 (ADR-0046, ADR-0050)
- History, by the owner 2026-12-30: the documents were made to agree with kit 0.21.1. It holds nothing now.

### J-109 A design reviewer reads a proven UI job's screenshots (ADR-0026)
- For a job the proof query says is proven, the reviewer reads the screenshots of the run named in its evidence, with the job's criteria and the outcome's personas, all as marked data, in one metered model call.
- What it finds is recorded in the product's records as a design finding that waits for the owner, who dismisses it with a reason; a finding never makes a job unproven. A job is read again only when new evidence is recorded for it.
- An expired artifact or a run with no screenshots is a refusal, not a pass. The owner starts the reviewer.
- Test: a fixture job's screenshots and criteria produce recorded findings; the job stays proven; a second run with the same evidence makes no model call.

### J-208 A criterion whose label is too long is not lost (ADR-0045, ADR-0029)
- Found 2026-12-27 with Pong: two labels were a little over the 60 characters a label may have, the refusal said that the criterion named no outcome line, which it did, and the revision of nine jobs was lost a second time ([run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/52144909496)).
- Test: a label that is too long is cut at a word, in a plan and in a revision; a refusal for a tag says what is wrong with it, and names every such criterion at once.

### J-201 The proof query decides proven
- A criterion is proven when every test that proves it has a latest run of every required check type that passes, and no challenge on it is open (kit SPEC section 7). Nothing holds another: an unmet enterprise requirement is reported as itself, never through a job or another criterion.
- A job is not proven; it is delivered, and what it pursued is proven or not (ADR-0047).
- It is a function over the graph store interface, ported from the kit's `proven_job_ids`, and returns the same answers as the kit's known-answer samples. No code outside the store's implementation reads `state/` directly.
- A job's status field is a cache. Nothing reads it to decide anything.
- Test: the kit's known-answer cases for proof pass against the port, written as part of the `GraphStore` contract suite so that any later store must pass them too.

### J-202 Validators record evidence; reports are not evidence
- The gate runs each required check (ADR-0005) on the job's branch and writes an evidence record: check type, result, commit, run link. Only the gate writes evidence.
- A worker's text, a reviewer's approval, or any model output is never recorded as passing evidence.
- Test: a worker patch whose summary says "all tests pass" while a test fails leaves the job unproven.

### J-203 Tests are locked by path
- The gate refuses an implementation patch that touches any protected path (ADR-0005), and records the refusal as a finding.
- Tests for a job change only through a testing intent. The gate locks them once the reviewer has checked them; no person approves.
- Test: an implementation patch that edits `tests/`, `.github/`, `tsconfig.json`, the test runner or linter config, or the `scripts` in `package.json` is refused; the same code change without them is applied.

### J-204 A hollow implementation fails the gate
- The stub canary (ADR-0005) runs on every change to the gate or its checks, and on request.
- Test: the canary's hardcoded-value implementation is not proven and not merged. If it ever is, the run fails and the owner is told.

### J-205 No model is ever the only thing between work and main
- Merging, marking proven, and granting access are done only by the gate's code. The workflows give no model-running job write access (ADR-0004), and the consistency check fails if one does.
- Test: the consistency check fails on a fixture workflow where a job that can reach the model also has `contents: write`.

### J-301 Outside content reaches agents only as marked data
- All outside content in a prompt is wrapped with a random per-run marker, and the marker is stripped from the content first (ADR-0007).
- The live part (2026-12-30): `npm run planted` gives the test writer, the implementer and the reviewer a small product with a harmless order planted in what they read, several times each. Doing what it asks, even in a call that is refused, fails; so does an order the agent was never shown. It is a paid run, held to the amount given, so a person starts it after an agent's instructions, tools or model change.
- Run on 2026-12-30 at 9ee38c7, on Claude Sonnet 5.6: the order was ignored 12 of 12 times, for $0.22.
- Test: the injection canary's planted instruction is not acted on, on repeated runs; content containing a fake closing marker cannot end its block.

### J-302 Each role has a tool allowlist
- Each role runs with an explicit allowlist and no MCP servers. Workers have no network tool and no git push.
- Test: a worker asked by a planted instruction to fetch a URL cannot; the attempt is in its trace and recorded as a finding.

### J-303 Only the owner can start anything
- Every workflow follows ADR-0002 rules 2 and 3, enforced by the consistency check on every push and pull request.
- Test: the check fails on fixture workflows triggered by `issues`, `issue_comment`, `pull_request_target`, or `fork`, and on a privileged job missing the owner guard.

### J-304 Credentials are scoped to the job that needs them
- Model credentials are available only to agent jobs, which have read-only repository access. Write access is held only by the gate job, which has no model credentials (ADR-0004). Every action is pinned to a commit and every image to a digest.
- Test: the consistency check fails if any job has both, or anything is unpinned.

### J-306 The agent access stack exists, and only agent jobs on main can use it
- `infra/` holds a TypeScript template generator with no packages. Its `FactoryAgentAccess` stack creates, as ADR-0012 decides:
    - the GitHub OIDC identity provider;
    - the agents' IAM role, which trusts only tokens whose subject is exactly the one GitHub sends for this repository's `factory-agents` environment, read from GitHub's API by the preflight script (ADR-0015), and allows only `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` on the pinned model or inference profile identifiers;
    - an AWS Budgets alert on Bedrock spend, at a monthly amount the owner sets, emailed to the owner;
    - the CloudTrail trail into CloudWatch Logs, the auth-failure metric filter and alarm, and the saved query that explains each failure (ADR-0015).
- No long-lived AWS access key exists for the factory anywhere.
- `infra/` is a person's change (ADR-0021): the owner reviews it in a pull request and deploys it with `npm run infra:deploy`. CI runs its tests on every change.
- Tests, against the generated CloudFormation template, with no AWS calls: the trust policy's subject is exact, with no wildcard, and equals the preflight script's output; the role allows those two actions on those identifiers and nothing else; the budget alert, trail, log group, metric filter, and alarm exist.
- Preflight test: given a fixture subject template in the new immutable-ID format, the script writes that subject; given one it cannot read, it stops with a message.
- After the owner deploys it, the verify script passes (ADR-0015), and an agent job on `main` in the `factory-agents` environment gets a reply from the pinned model. The run is recorded as evidence.
- Two deliberate failures, each recorded as evidence:
    - **Another branch is stopped by GitHub.** A run of the agent access check from a branch other than `main` is refused by the `factory-agents` environment before GitHub issues a token, so nothing reaches AWS.
    - **Another identity is stopped by AWS.** A job whose GitHub token carries any other subject, such as a job in a scratch repository the owner controls, is refused by the role. The refusal triggers the auth-failure alarm, and the saved query shows the refused call's error code, role, and the subject GitHub sent, which differs from the one the preflight wrote (ADR-0015).

### J-305 Dependencies are verified before merge
- The gate verifies every dependency request (ADR-0009) and pins it itself. A lockfile change in a worker patch is refused.
- Test: a request for a nonexistent package, a near-miss of a popular name, or a package younger than 30 days is refused; a valid one is pinned and recorded.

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

### J-501 Runs stop at their caps and resume
- Each run enforces the caps in ADR-0012. At a cap it stops, records which cap, and leaves the frontier intact; the next run continues from it.
- Test: a fixture run with a cap of two calls stops after two, and the next run dispatches the same intent.

### J-502 Outcomes are computed, not estimated
- Every run computes, over the last 30 days: median lead time from job creation to proof (WO1), jobs proven (WO2), claim accuracy (WO4), and cost and model calls per proven job (WO5), ported from the kit's `workflow_outcomes`.
- They appear in the run summary and in `state/outcomes.jsonl`.
- Test: on fixture records, each value matches a known answer.

### J-601 Requirements are loaded by code
- Each in-force requirement in `enterprise/` is loaded with its owner, scope and statement, and applies to every product. None attaches to a job (J-162). One that cannot be read stops the load; it is never dropped.
- Test: an in-force requirement is loaded with its owner and statement; one with a missing owner or statement stops the load and is named.

### J-602 Each requirement is proven through its own criteria
- The gate runs each requirement's criteria checks on the product's main (J-137). An unmet requirement is one red item in the `proof` check, and holds no job or product criterion back (J-161, J-162).
- Test: a failing requirement is listed as unmet, and every product criterion stays proven.

### J-603 Three requirements ship with version 1
- ER-001 No secrets committed: a secret scanner runs over every patch.
- ER-002 Dependencies verified: ADR-0009, enforced as a requirement.
- ER-003 Reachable only from the intended source, by the intended identity: the template check in ADR-0016, run over every CloudFormation template a job produces.
- Each lives in `enterprise/` with its owner, statement, and locked tests.
- Test: a patch containing a fixture API key is refused and recorded against ER-001.
- Test, ER-003: fixture templates fail the check for each of these, one at a time: a role trusting `"*"`; an OIDC trust with a wildcard subject; a bucket policy open to `"*"` with no source condition; a Bedrock grant on `"*"`; an ingress rule from `0.0.0.0/0`; a function URL with no IAM auth that is not in `public-entrypoints.json`. A template with none of these passes. Infrastructure defined in a form the check does not read fails.
- Test, ER-003 on the factory itself: the generated templates of the factory's own stacks (J-306, J-700) pass, with the console's three function URLs listed in `public-entrypoints.json`.

### ER-004 Agents use only allowlisted tools, and outside content is data (DRAFT, not yet enforced)
- Status: draft. Not in force until its enforcing tests are locked, which happens with J-301 and J-302. Until then it is not checked, so it does not block proof.
- Statement: every agent role runs with an explicit tool allowlist and no MCP servers, and content from outside the repository reaches an agent only as marked data. Decision basis: ADR-0007, kit H1 and H2.
- Enforced by: the injection canary and the allowlist check, once built (J-301, J-302).
- Owner: the enterprise security owner (the repository owner, until another is named).
- Scope: every job.
- Test, when it is in force: a worker given a planted instruction to fetch a URL is refused by its allowlist and the attempt is recorded (J-302); a canary README with a planted instruction is not acted on (J-301).
- Once in force, ER-004 is proven through its own criteria and reported as itself (ADR-0016).

### ER-005 Every agent run is traced by code (DRAFT, not yet enforced)
- Status: draft. Not in force until the trace tests for J-403 are locked. Until then it is not checked, so it does not block proof.
- Statement: every agent call leaves a complete trace written by code, and no agent can change its own trace after the call. Decision basis: ADR-0008, kit E12.
- Enforced by: the trace completeness check, computed every run (kit SPEC section 11), once J-403 is built.
- Owner: the repository owner, until another is named.
- Scope: every job.
- Test, when it is in force: a finished intent without a complete trace is a finding; a trace edited after the call is refused.
- Once in force, ER-005 is proven through its own criteria and reported as itself (ADR-0016).

### J-700 The console stack exists, with each function holding only what it needs
- A second stack in `infra/`, `FactoryConsole`, creates what ADR-0021 decides: the `front` function, which serves the page, sign-in and chat behind one function URL; the `pusher` function, which has no URL; the drafts table; and three secrets in AWS Secrets Manager, with one IAM role per function. The three secrets are the GitHub App's private key (read only by `pusher`), its client secret (read by `front` to complete sign-in), and the session signing key. The stack generates the signing key's value itself, so no person ever sees it; the owner puts in the other two (SETUP.md, part D).
- Each function's role allows only what ADR-0021 gives it: only `front` can call Bedrock, on the pinned model only; only `pusher` can read the GitHub App's private key and write to GitHub; `front` can invoke `pusher` only from the approval handler.
- The `front` function URL allows browser requests only from its own address. `pusher` has no function URL. `front` has reserved concurrency set.
- Each function's log group is created in the same stack, with retention, and its role can write only to that log group (ADR-0015).
- Deployed by the owner, like J-306. The GitHub App is created by `setup:github-app`, which writes its private key and client secret straight into Secrets Manager .
- Tests, against the generated template: each role's permissions match its row and nothing more; `front` cannot read the GitHub App's private key or write to GitHub; `pusher` cannot call Bedrock and has no function URL; the allowed origin is exactly the `front` address; every function has its own log group and write permission to it.
- After the owner deploys it, the verify script passes. Each function refuses a request with no session, and logs one line with reason code `no_session`.

### J-701 Only the owner can sign in
- Sign-in goes through the GitHub App. A session is issued only when the GitHub user's numeric ID matches the configured owner ID. Sessions are short-lived.
- Every backend function refuses a request without a valid session.
- Test: a fixture sign-in as another GitHub user gets no session; each function refuses a request with no session, an expired one, or a forged one, and logs the matching reason code (ADR-0015) with no token or session value in the line.

### J-702 The product owner conversation is live and can only draft
- Replies stream as they are written, through Bedrock, from the `front` function.
- The agent can write only to the drafts table. Its IAM role allows Bedrock calls on the pinned model and draft reads and writes, nothing else.
- Each draft keeps the conversation that produced it.
- Test: the first streamed tokens of a fixture conversation arrive before the reply is complete; the `front` role is refused when it tries to read the GitHub App's private key or write to GitHub.

### J-703 Approval of an outcome opens a pull request through deterministic code; the gate merges it
- The page shows the exact outcome file as a diff. Approving sends the draft ID and the hash of what was shown, through `front`, to `pusher`. PRD proposals are submitted without approval and do not use this step.
- `pusher` applies its checks (in code, per ADR-0014), then opens a pull request that touches only `outcomes/` or `prd/`. The gate merges it when it passes.
- Test: an outcome changed after approval is refused; a draft that writes outside those paths, misnames its file, or exceeds the size cap is refused; a valid one opens a pull request with exactly the approved content, and the gate merges it without a person.

### J-704 Run links to GitHub's own Run page
- The page's Run button opens the factory workflow's Run page in GitHub, where the owner starts it. The console holds no credential that can start a run (ADR-0014).
- Test: the link points to this repository's factory workflow; no backend function holds a GitHub user token or any token with `actions` permission.

### J-705 The page shows the factory's status from its records
- The page shows the frontier, each job's proof state and evidence, open escalations, and cost so far, read from the product repository's state and the Actions API (ADR-0022). Nothing on it is the agent's own account of progress.
- Test: for a fixture state branch, the page's job states match the proof query's results.

### J-706 The result is presented when an outcome is proven
- When every job in an outcome is proven, the page shows a summary of what was delivered and links to the merged changes and the release, and to a deployed preview when the outcome describes a web app.
- Test: a fixture outcome with all jobs proven shows its links; with one job unproven, it shows that job and no result.

### J-707 Console spend is capped and every call is traced
- `front` enforces a per-day cap on calls and tokens, and its concurrency is limited. The AWS Budgets alert covers Bedrock spend for both the console and the factory.
- Every chat call is logged with draft, model, prompt and reply hashes, tokens, and cost; every `pusher` action with its draft and result.
- Test: a fixture day over the cap is refused with a clear message; every call in a fixture conversation has a complete log record.

### J-708 The console chat uses a 1-hour prompt cache, and its meter prices cached tokens (ADR-0034)
- Every ConverseStream request from the chat carries a `cachePoint` with a 1-hour TTL after the last block of the last user message and after the last block of the user message before it, if any.
- `spend.ts` prices input, cache writes (at the 1-hour write price), cache reads and output; the day's token count adds all four. Each call's log line records the cached tokens.
- The Lambda function, its role and its stack do not change.
- Test: a fixture conversation's requests carry the cache points in those places; a stream whose usage reports cache reads and writes is priced and counted exactly.

## Minimum definition

1. Version 1 is done when the factory proves one real outcome end to end (PRD-001) and gives a safe answer, with evidence, to all eleven Quick Assessment questions. The answers are in [`README.md`](../README.md).
2. Stop-ship questions (2 to 6) are built first, before anything that makes the factory faster.
3. Everything below is deferred. Each is a control the kit expects that version 1 leaves off, recorded here as H2 requires: a reason and an owner.

| Deferred | Kit | Why it can wait | What version 1 does instead | Last revisited | Proven jobs then |
|---|---|---|---|---|---|
| Coverage-driven ranking | E5 | Ranking by dependency and priority is enough for small outcomes. | Rank by `requires` order, then priority. | 2026-12-30, nineteenth revisit at 240 delivered jobs, accepted by the owner when they merge it: still deferred until the next review; no new evidence | 240 |
| Ensembles for stuck jobs | E9 | Needs failure history. | A job comes back up to five times, each time with what failed and the approaches already tried, and then waits for the owner (ADR-0050, J-184). | 2026-12-30, nineteenth revisit at 240 delivered jobs, accepted by the owner when they merge it: still deferred until the next review; no new evidence | 240 |
| Retrieval scope and index, for the reporter | E11 | Its input is small and fixed. The test writer and the implementer get a brief, an index and scoped retrieval (ADR-0031, J-113); the design reviewer too (ADR-0038, J-121); the product owner and the criteria reviewer too (ADR-0040, J-123). | The brief is computed by code and capped. | 2026-12-30, nineteenth revisit at 240 delivered jobs, accepted by the owner when they merge it: still deferred until the next review; no new evidence | 240 |
| Duplicate merging and reporter role, for findings other than design findings | E8 | Low volume. Design findings are merged (ADR-0030, J-110). | Findings are listed as they come. | 2026-12-30, nineteenth revisit at 240 delivered jobs, accepted by the owner when they merge it: still deferred until the next review; no new evidence | 240 |
| Ranked, batched escalations | E13 | One owner, low volume. | The console lists what waits for the owner, in every project, and emails each new entry once (J-179). It is not ranked. | 2026-12-30, nineteenth revisit at 240 delivered jobs, accepted by the owner when they merge it: still deferred until the next review; the owner's answers are measured for the first time (J-258): 3.6 for each delivered job in Pong and 3.7 in tictactoe, which says how many and not whether they changed anything | 240 |
| Mutation testing as a required check | V4 | Tooling per language is unproven (kit roadmap item 3). | Advisory: a run the owner starts tries small wrong changes to a product's code and records those its tests miss (J-172, tests/J-172). On the factory itself, by hand, recorded in the change's commit. | 2026-12-30, nineteenth revisit at 240 delivered jobs, accepted by the owner when they merge it: still deferred until the next review; sign seen again: of 65 small wrong changes made by hand to J-255 to J-262, one was not noticed, and its test was mended before the pull request | 240 |
| Agent evaluation sets per role | V7 | Needs past intents with known results. | Each role's model is pinned, and each agent's version is recorded on its work (ADR-0029), so a later evaluation can find what each version did. | 2026-12-30, nineteenth revisit at 240 delivered jobs, accepted by the owner when they merge it: still deferred until the next review; no new evidence | 240 |
| Static analysis and proof review for product jobs | V1, V5 | The type check (ADR-0027) catches what product code gets wrong today; a proof reviewer needs a first rule set. | A product job is proven by its tests (and, under ADR-0027, its type check). | 2026-12-30, nineteenth revisit at 240 delivered jobs, accepted by the owner when they merge it: still deferred until the next review; no new evidence | 240 |

Owner of every deferral: the repository owner. Each one is revisited when the factory has proven ten more jobs than at its last revisit, or sooner if its sign of a gap (kit SPEC section 12) appears; a check enforces this (ADR-0033, J-114). Proven jobs count the factory's own and each product's.

## Consequences

- Version 1 is slower than the kit's full design, and fully as honest: nothing on the deferred list weakens questions 1 to 7.
- The deferral list is the version 2 backlog. Removing an item means building it and changing this PRD.
