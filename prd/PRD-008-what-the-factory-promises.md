# PRD-008: What the factory promises its owner

Outcome: the owner says what they want, uses something early, and gets working software they can trust, within the time and money they set.
Personas: P1 Owner.

These are the factory's product mandates. Everything else about how the factory works is free to change. Enterprise requirements (`enterprise/`) and decisions (`adr/`) are mandates of their own kinds and stay beside these.

## Done when
- An outcome I approve becomes working software that does what I approved
- I get to use something early, before anything is locked
- My key promises are found, made clear and simplified before any test is written
- Done means tests prove it, not that an agent says so
- It keeps going without me, and needs no chat session
- It comes to me only for what is mine to decide, and tells me why
- It never spends more than the budget I set, and I can see where the time and money went
- Independent work happens at the same time
- A mistake found once is fixed for every future project
- Nobody else can steer it, and nothing reaches a product without passing the gate
- I can see at a glance what needs me
- I can look back at what any agent was given and what it did

## Promises
Starts from: the product as it is: the owner has run the factory on two games, so nothing new had to be tried

- 1: "I need this factory to build product according to my expectations. Else I would build it manually."
- 2: "The pong Claude artifact was a great product that offered what I wanted to build."
- 3: "The most important part is that the key promises are identified and clarified and simplified before the tests are written."
- 4: "So criterion are all tested by code."
- 5: "... that it doesn't depend on my entering a Claude chat session"
- 6: "I shouldn't need to answer on the fireworks. The visibility requirement was clear in my first description."
- 7: "i can control the budget"
- 8: "speed and time are my limiting factors"
- 9: "I want all initiatives to win from this learning."
- 10: "If it could be controlled by someone else I wouldn't be able to protect my spending or ensure that the product was to my liking"
- 11: "I really want a 'don't make me think' approach to the design."
- 12: "... tell me why it didn't log the failure reasons"

## What proves each one

Each check is a test that exists today. "Gap" is a part of the promise that no test proves yet.

### 1. An outcome I approve becomes working software that does what I approved
- An approved outcome is planned, reviewed and built, in that order [test: tests/J-193/automatic-runs.test.ts "an approved outcome is planned, its jobs reviewed, what was challenged revised and read again, then built"]
- Only the exact text the owner saw can be approved [test: tests/J-703/pusher.test.ts "an outcome changed after the owner saw it is refused"]
- Gap: no test takes one outcome all the way to software that runs. Pong and tic-tac-toe are the evidence so far.

### 2. I get to use something early, before anything is locked
- An outcome that does not say what the product starts from is not approved, merged or planned [test: tests/J-247/starts-from.test.ts "[J-247#3] an outcome that does not say what it starts from is not approved, merged or planned"]
- Nothing is planned or built until the version the owner liked is taken [test: tests/J-249/first-version.test.ts "[J-249#4] nothing is started for a project until the version its owner liked is taken"]
- Gap: the factory asks for a version to use, and does not make one. It is made outside the factory.

### 3. My key promises are found, made clear and simplified before any test is written
- Every line has the owner's reason, and no two say the same [test: tests/J-248/key-promises.test.ts "[J-248#1] every line has the owner's reason, and no two lines say the same"]
- A doubt about a promise waits for the owner's answer [test: tests/J-248/key-promises.test.ts "[J-248#3] a doubt about a promise holds the outcome until the owner answers it"]

### 4. Done means tests prove it, not that an agent says so
- Code that only looks finished is not proven and not merged [test: tests/J-256/canary-gate.test.ts "[J-256#1] the gate that builds use refuses the hollow code for its failed check, and merges and proves the real one"]
- A check that did not run is not a pass [test: tests/J-188/not-run-is-not-a-pass.test.ts "a required check that was skipped or neutral on main is not a pass, and proves no job"]
- A test changes only under a rule, and none is lost [test: tests/J-125/test-change-rules.test.ts "whatever the rule: only tests, no test lost or skipped, no file removed; a new file needs no rule"]
- No test file is removed or renamed [test: tests/J-125/no-file-removed.test.ts "no file under tests/ is removed or renamed, a helper without a test of its own included"]
- A first version's test must fail on a copy that breaks its promise [test: tests/J-249/first-version.test.ts "[J-249#2] a rule's own test must fail on the copy that breaks it"]
- A test that fails at random does not refuse good code [test: tests/J-251/gate.test.ts "[J-251#2] one that main shows at random runs the checks again and costs no try; it is recorded, and is a follow-up"]
- A first version is taken only once a review has read it [test: tests/J-260/reviewed-first.test.ts "[J-260#1] a version no review has read is not taken; one that a review read and found nothing in is"]

### 5. It keeps going without me, and needs no chat session
- A failed job is tried again up to five times [test: tests/J-184/requeues.test.ts "a job has a first try and five re-queues; a delivery starts the count again, with five"]
- Each try takes a different approach [test: tests/J-184/approach.test.ts "an approach that repeats one already tried is sent back, and refused on the last turn"]
- Work that stops has its cause looked into, once [test: tests/J-242/operator.test.ts "[J-242#1] work that stops is one cause, once: until something it rests on changes, a report of it is enough"]
- Gap: the operator says what would mend it, and does not prepare it. J-243 and J-244 are not built.

### 6. It comes to me only for what is mine to decide, and tells me why
- What a review leaves open is settled without the owner unless it is a decision [test: tests/J-236/last-revision.test.ts "a job's last review leaves its challenges to the product owner's last revision, not to the owner"]
- What stops is recorded with why [test: tests/J-226/says-why.test.ts "a refused run's record says why, and its follow-up shows it"]

### 7. It never spends more than the budget I set, and I can see where the time and money went
- No call starts that does not fit what is left of the month [test: tests/J-194/month-meter.test.ts "a run stops before the first call that does not fit the month, and its record says so"]
- Builds and conversation share one budget [test: tests/J-194/month-meter.test.ts "runs and chat together never pass the budget, and each part is known"]
- What the conversation spent counts before a build starts [test: tests/J-181/chat-budget.test.ts "a paid run counts what the chat has spent, and does not start if it cannot read it"]
- Time and cost are computed for each outcome [test: tests/J-138/cost-of-a-period.test.ts "an outcome's cost is what the runs of its period cost, and an outcome met in another period is not counted"]

### 8. Independent work happens at the same time
- Up to three jobs that do not wait for each other are built together [test: tests/J-220/same-time.test.ts "a step builds up to three jobs whose requirements are delivered"]
- A job that makes everything else fail is built alone [test: tests/J-220/same-time.test.ts "a job that makes main fail is built alone, before the others"]
- Jobs built together do not stop one another for money [test: tests/J-252/held-money.test.ts "[J-252#3] a call that does not fit waits while another job of its run holds money, and goes on when some is given back"]

### 9. A mistake found once is fixed for every future project
- A failure becomes follow-up work, once for each cause [test: tests/J-211/follow-ups.test.ts "the same cause seen again is the same follow-up"]
- The factory, the starter files and every project are searched for the same fault [test: tests/J-212/variant-search.test.ts "given J-210's fault, the factory, the starter files and each project are searched, and J-213's place is found"]
- What a job learned reaches the next job on the same files [test: tests/J-257/learned.test.ts "[J-257#1] what a merged job learned is in the brief of the next job on those files, as data, and what that one relied on is recorded"]
- Gap: finding is automatic, fixing the factory is not. J-244 is not built.

### 10. Nobody else can steer it, and nothing reaches a product without passing the gate
- Nothing a stranger does starts work [test: tests/J-303/owner-only.test.ts "every event a stranger can cause is refused, whatever the workflow does"]
- What an agent reads cannot give it orders [test: tests/J-301/marked-data.test.ts "content with a fake closing line cannot end the block: only the real closing line ends it"]
- What runs a model cannot write [test: tests/J-205/no-model-writes.test.ts "a job that reaches the model through AWS and has contents: write fails the check"]
- An agent cannot add a package [test: tests/J-106/job-patch.test.ts "tests, CI, the graph, PRDs and package files are never the implementation's, whatever the anchors say"]
- Every package a product uses is checked against npm, and again while it is used [test: tests/J-263/packages.test.ts "[J-263#3] npm's answer is recorded when it changes, though the code did not"]
- A secret never reaches a product's repository [test: tests/J-255/secrets.test.ts "[J-255#1] code and tests with a secret are refused before anything is written, and the agent hears why from the same check"]
- Only the owner can sign in [test: tests/J-701/sign-in.test.ts "another GitHub user signing in gets no session"]
- An agent that followed a planted order would be noticed [test: tests/J-301/planted.test.ts "[J-301#1] an agent that does what the order says is found, whether or not its call was refused"]
- Gap: the live test covers the test writer, the implementer and the reviewer, and not the product owner, the operator, the searcher or the design reviewer.

### 11. I can see at a glance what needs me
- The page says first whether the owner has anything to do [test: tests/J-229/says-first.test.ts "the outcome owner's band says whether the product needs them, is being built or is done"]
- With nothing to decide, nothing is listed [test: tests/J-179/mailbox.test.ts "a project with nothing to decide has no entry"]

### 12. I can look back at what any agent was given and what it did
- Every agent call leaves its brief, version and cost [test: tests/J-403/trace.test.ts "each intent's trace has its brief, agent version, every call with hashes and cost; a missing field is a finding [J-403#1]"]
- A run can be replayed from its records alone [test: tests/J-404/replay.test.ts "a run is replayed from state/ alone, matching its prompt and every call by hash [J-404#1]"]
