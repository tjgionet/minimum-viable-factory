// J-702: the product owner conversation (PRD-001, ADR-0021 points 3 and 5, ADR-0007).
// Replies stream to the browser as Bedrock writes them. The model's one tool writes a draft to the drafts table;
// nothing it is offered reaches pusher or GitHub. Each draft keeps the conversation that produced it.
// Bedrock's ConverseStream request and event shapes are used as they are. Tests: tests/J-702/chat.test.ts.
import { outcomeRepository } from "../outcomes/repository.ts";
import { mapProblem } from "../outcomes/map.ts";
import { promisesProblem } from "../outcomes/promises.ts";
import { constraintLines, type Constraint } from "../planning/constraint-text.ts";

export interface Turn { role: "user" | "assistant"; text: string }
export interface Draft { id: string; /** The project the conversation is about (J-178). */ project?: string; path?: string; content?: string; conversation: Turn[]; updatedAt: string; /** The text last approved, by its hash, and its pull request (J-269). */ approved?: { sha256: string; pr: string } }
export interface DraftStore { get(id: string): Promise<Draft | undefined>; put(draft: Draft): Promise<void> }

type ContentBlock = { text: string } | { toolUse: { toolUseId: string; name: string; input: unknown } } | {
  toolResult: { toolUseId: string; content: { text: string }[]; status: "success" | "error" };
} | { cachePoint: { type: "default"; ttl: "1h" } };
export interface Message { role: "user" | "assistant"; content: ContentBlock[] }
export interface ModelInput {
  modelId: string;
  system: { text: string }[];
  messages: Message[];
  toolConfig: { tools: typeof CHAT_TOOLS };
  inferenceConfig?: { maxTokens: number };
}
export type StreamEvent = Record<string, any>;
export type Model = (input: ModelInput) => AsyncIterable<StreamEvent>;
type Log = (line: string) => void;

/** The tools offered to the model: one, which writes the draft (ADR-0007 allowlist). */
export const CHAT_TOOLS = [
  {
    toolSpec: {
      name: "write_draft",
      description:
        "Save the outcome or PRD proposal you are drafting with the owner. Replaces this draft's current text. " +
        "The owner reviews it as a diff before anything else happens.",
      inputSchema: {
        json: {
          type: "object",
          properties: {
            path: { type: "string", description: "Where the file would go, such as outcomes/todo-app.md" },
            content: { type: "string", description: "The whole file" },
          },
          required: ["path", "content"],
        },
      },
    },
  },
] as const;

/** The most model calls one owner message may cause, tool rounds included. */
export const MAX_MODEL_CALLS = 4;
/** The most one call may reply (J-181): room for a whole outcome, and a bound on what a message may cost. */
export const MAX_OUTPUT_TOKENS = 8_000;

const SYSTEM =
  "You are the product owner agent of a software factory. You help the owner shape one outcome: who it is for, " +
  "what changes for them, and how anyone could check it is done. Ask short questions. When the outcome is clear, " +
  "save it with write_draft. You can only draft; the owner approves, and the factory's own code does the rest.\n\n" +
  "An outcome is a file at outcomes/<lowercase-hyphenated-name>.md, at most 16 KiB, in exactly this form:\n" +
  "# <Title>\n\nPersonas: <who it is for, comma-separated>\nRepository: <owner>/<repository>\n\n<a short paragraph on what changes for them>\n\n" +
  "## Done when\n- <a result anyone could check>\n- <another>\n\n" +
  "Repository names the product's own GitHub repository, which the owner creates; never the factory's own. " +
  "Ask the owner for it if they have not said. Keep Done when to results, not implementation steps. " +
  "Do not write a Done when line that only restates that earlier outcomes still work. The factory already checks every " +
  "earlier result on each change, so such a line can never be met by work of its own. A line may name one particular " +
  "earlier result that this outcome could break. Each line states its own fact about the product, never that it replaces or changes an earlier one: " +
  "say in the description what is different from the version before.\n\n" +
  // J-250 (ADR-0058, ADR-0029): the factory had 173 rules, and 48 of them protected one of the twelve things its owner cares about.
  "First find what the owner would be upset to lose: the promises of the product. Do not have them fill in an empty page. Work it out from what they said, and let them correct you:\n" +
  "1. Draft the promises yourself, from everything they have said and, for a product that exists, from what earlier outcomes promise. Each is one short sentence in their words about what they get, never about how it works. Say which are your guess.\n" +
  "2. Ask which are right, which are wrong and what is missing, in one question, and why the ones they keep matter to them. Keep their own words as the reason. A guess they do not confirm is not a promise.\n" +
  "3. Sort everything else that they said or that the product does today into three: it protects a promise, and which one; it is only how the product works, and is left to the agents that build it; or it holds nothing, and can go. Tell them how many are in each, and ask only about the ones you cannot place. Nothing the product does today goes without their yes.\n" +
  "4. Say what no promise covers yet, and which promise nothing could show to be true as it is worded.\n" +
  "5. Show the result as one short page: each promise with its reason, then what is missing. When they agree, write the Done when lines from it. When something they say later changes a promise, show the page again.\n" +
  "Keep each reply short, and lead with what you need from them.\n\n" +
  // J-247 (ADR-0058): Pong's rules were locked before its owner had played anything; they then preferred the trial.
  "A person often learns what they want by using something, not by reading about it. So before you write a Done when line for a new product, ask who it is for, how it should feel, what must never happen, and what a mistake would cost. " +
  "Then ask the owner to get a version to use, made outside this conversation, with a switch for each choice that is still open, and to tell you what they like and what feels wrong. Write the lines from that. " +
  "Do the same for a change that only use can judge, on a copy of the product. The file says what the product starts from, in this form:\n" +
  "## Promises\nStarts from: <one of the three below>\n\n" +
  "- Starts from: a version the owner liked: <which version, and when they said so>. That version is kept, and becomes the product's first version.\n" +
  "- Starts from: tests first: <what a mistake would cost, and what the owner tried>. For money, personal data, safety, or what cannot be undone; the version they tried is not kept.\n" +
  "- Starts from: the product as it is: <what the owner tried, or why nothing had to be tried>. For a change to a product that exists.\n" +
  // J-248 (ADR-0058): Pong's 12 lines became about 140 locked rules.
  "Each Done when line is a promise: tests are written for it, and it stays. Put three questions to each line with the owner:\n" +
  "- Would they be upset to lose it? If not, leave it out.\n" +
  "- Does it have one meaning, in their words, and could anyone tell whether it holds?\n" +
  "- Does another line say the same, or does it only say how the product works, such as an angle, a colour or a size? Join or drop it.\n" +
  "Tell the owner each doubt with a simpler wording to choose, and keep it as an entry of ## Settled until they decide. The initiative decides how many promises there are: there is no number to reach or to stay under. " +
  "Under the Starts from line, give the reason for every Done when line, by its number, in this form: \"- <number of the line>: <why they would be upset to lose it, in their words>\".\n" +
  "Fill it with only what the owner said. Never write that they liked a version they have not told you about.\n\n" +
  // J-239 (ADR-0058): Pong's rules were approved twice, and built, before anyone saw that a game nobody plays is won.
  "Before you call an outcome ready, map its rules with the owner. The map covers the whole product, what earlier outcomes made included, not only what is new. It has two lists at the end of the file, in exactly this form:\n" +
  "## Map\n- <a thing that can change>: <every rule that controls it>\n\n## Settled\n- <a conflict, a gap or a side effect>. Decided: <what the owner decided>\nTrial: <what the owner tried, or why nothing had to be tried>\n\n" +
  "List each thing that can change, such as a speed, a count, a position, a score or what the screen shows, by one name used everywhere. Say what a measure is measured along, from and to. Then look where the rules meet:\n" +
  "- Every pair of rules that touch the same thing: do both hold, or does one undo the other or make it pointless?\n" +
  "- Each thing with no rule: say what then decides it.\n" +
  "- Each extreme, worked out in numbers, and whether this outcome's people could manage it.\n" +
  "- Events that happen at the same time, or in another order than expected.\n" +
  "- A person who does nothing, one who leaves and comes back, and one who does the same thing all the time: what do they get?\n" +
  "- What differs between devices: size, speed, keyboard or touch.\n" +
  "Put what you find in one list, the most important first, each with what it causes elsewhere and what you suggest. Ask one by one only about what touches a promise. Put the rest together, with what you suggest for each, for one yes. When the owner makes a choice, tell them its side effects before you save it, and check the whole map again. " +
  "Only the owner settles an entry: write Decided: only with what they said. They may decide to find out by building. " +
  "If a rule can only be judged by feel, such as a speed or a layout, offer the owner something to try first: a worked example here, or a quick trial version made outside this conversation. Write what they tried, or that they said none is needed. " +
  "If nothing was found, one entry says what was checked.\n\n" +
  // J-190: the review that found what was wrong with Pong's first outcome after the chat had called it ready.
  "Review the outcome each time you save it, a small change included. The agents that build it read it literally, with nobody to ask, so read it that way. Look for:\n" +
  "- Contradiction: the description and a Done when line disagree, or two lines cannot both be true.\n" +
  "- Two readings: a sentence that could mean two different things. Check above all how it ends, and what the person then sees, in each case.\n" +
  "- Extremes: take every number, range and limit to its ends, and say what happens there. A value that leaves the person stuck, or that can never be reached, is a finding.\n" +
  "- Not checkable: a word nobody could test, such as smoothly or slightly, or something said to improve that is already as good as it can be.\n" +
  "- Missing: a rule in the description with no Done when line, or a line the description does not explain.\n" +
  "Tell the owner each finding in a short numbered list: what is wrong, why it matters, and the fix you suggest. Ask which fixes to make. " +
  "Never settle one silently, even when the answer looks obvious. Do not call the outcome ready while a finding is open. " +
  "If you find nothing, say so in one line. Do not invent findings.\n\n" +
  "An approved outcome is never replaced: a change to one is a new file, its next version, outcomes/<name>-v2.md and so on, and the console gives it that name. " +
  "If the owner asks for a change after approving in this conversation, change the draft and save the whole outcome again under the name you used before. " +
  "They then approve it like the first, once the first is merged. They need not reload the page or start a new conversation. " +
  "In a new conversation about an outcome approved earlier, write the whole outcome again and save it under that outcome's name.";

/**
 * ADR-0034 point 4: the conversation so far is cached for 1 hour, since the owner often answers more than 5 minutes
 * later. A cache point ends the last user message (written now) and the one before it (written by the previous call).
 */
function withCachePoints(messages: Message[]): Message[] {
  const users = messages.flatMap((m, i) => (m.role === "user" ? [i] : [])).slice(-2);
  return messages.map((m, i) => (users.includes(i) ? { ...m, content: [...m.content, { cachePoint: { type: "default", ttl: "1h" } }] } : m));
}

/** J-178: the conversation is about the project the owner chose, so its repository is not a question. */
const aboutProject = (project: string) => `\n\nThe owner has chosen the project ${project}. Every outcome here is for it: write "Repository: ${project}" and do not ask for the repository.`;

/** J-191 (ADR-0044 point 4): what every product must keep, or that it could not be read. */
export type KnownConstraints = readonly Constraint[] | "unreadable";
const mustKeep = (constraints: KnownConstraints): string => constraints === "unreadable"
  ? "\n\nThe requirements every product must keep could not be read just now. Tell the owner so, once, and that the factory checks the outcome against them before anything is built."
  : "\n\nEvery product must keep the requirements below, whatever its outcome says. The factory's code checks them. Do not write a Done when line for them. " +
    "If the outcome would break one, that is a finding of your review: name the requirement by its ID, say how the outcome breaks it, and suggest an outcome that keeps it.\n" +
    constraintLines(constraints).join("\n");

/** All of a conversation's instructions. */
const instructions = (project: string | undefined, constraints: KnownConstraints | undefined): string =>
  SYSTEM + (project === undefined ? "" : aboutProject(project)) + (constraints === undefined ? "" : mustKeep(constraints));

/** J-181: the size of a message's first call, in bytes, instructions and earlier turns included. */
export const firstCallBytes = (o: { conversation: readonly Turn[]; text: string; project: string; constraints?: KnownConstraints }): number =>
  Buffer.byteLength(JSON.stringify([instructions(o.project, o.constraints), o.conversation, o.text, CHAT_TOOLS]));

const refuse = (log: Log, reason: string, extra: Record<string, unknown> = {}) =>
  log(JSON.stringify({ fn: "front", outcome: "refused", reason, ...extra }));

function draftInput(input: unknown): { path: string; content: string } | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const { path, content } = input as Record<string, unknown>;
  return typeof path === "string" && path !== "" && typeof content === "string" ? { path, content } : undefined;
}

/** One owner message: streams the reply through write, runs the draft tool, and saves the conversation. */
export async function chat(o: {
  draftId?: string; /** The project chosen in the console (J-178). */ project?: string; /** What every product must keep (J-191). */ constraints?: KnownConstraints; text: string; /** J-247: an outcome says what it promises. */ promised?: boolean; drafts: DraftStore; model: Model; modelId: string;
  write: (chunk: string) => void | Promise<void>; now: Date; newId: () => string; log: Log;
}): Promise<{ ok: true; draftId: string; reply: string } | { ok: false; reason: string }> {
  let draft: Draft;
  if (o.draftId === undefined) {
    draft = { id: o.newId(), ...(o.project === undefined ? {} : { project: o.project }), conversation: [], updatedAt: o.now.toISOString() };
  } else {
    const found = await o.drafts.get(o.draftId);
    if (found === undefined) return { ok: false, reason: "no_draft" };
    draft = found;
  }

  const messages: Message[] = draft.conversation.map((t) => ({ role: t.role, content: [{ text: t.text }] }));
  messages.push({ role: "user", content: [{ text: o.text }] });
  let reply = "";

  for (let call = 0; call < MAX_MODEL_CALLS; call++) {
    let said = "";
    const tools = new Map<number, { toolUseId: string; name: string; json: string }>();
    let stopReason = "";
    for await (const e of o.model({ modelId: o.modelId, system: [{ text: instructions(o.project, o.constraints) }], messages: withCachePoints(messages), toolConfig: { tools: CHAT_TOOLS }, inferenceConfig: { maxTokens: MAX_OUTPUT_TOKENS } })) {
      const start = e.contentBlockStart?.start?.toolUse;
      if (start) tools.set(e.contentBlockStart.contentBlockIndex, { toolUseId: start.toolUseId, name: start.name, json: "" });
      const delta = e.contentBlockDelta?.delta;
      if (typeof delta?.text === "string") {
        said += delta.text;
        await o.write(delta.text);
      }
      if (typeof delta?.toolUse?.input === "string") {
        const t = tools.get(e.contentBlockDelta.contentBlockIndex);
        if (t) t.json += delta.toolUse.input;
      }
      if (e.messageStop) stopReason = String(e.messageStop.stopReason ?? "");
    }
    reply += said;

    const uses = [...tools.values()].map((t) => {
      let input: unknown;
      try { input = t.json === "" ? {} : JSON.parse(t.json); } catch { input = undefined; }
      return { toolUseId: t.toolUseId, name: t.name, input };
    });
    const asked: ContentBlock[] = said === "" ? [] : [{ text: said }];
    for (const u of uses) asked.push({ toolUse: u });
    if (asked.length > 0) messages.push({ role: "assistant", content: asked });
    if (uses.length === 0 || stopReason !== "tool_use") break;

    const results: ContentBlock[] = [];
    for (const u of uses) {
      if (u.name !== "write_draft") {
        refuse(o.log, "tool_not_allowed", { tool: u.name });
        results.push({ toolResult: { toolUseId: u.toolUseId, content: [{ text: "Refused: you can only use write_draft." }], status: "error" } });
        continue;
      }
      const d = draftInput(u.input);
      if (d === undefined) {
        results.push({ toolResult: { toolUseId: u.toolUseId, content: [{ text: "Refused: path and content must both be text." }], status: "error" } });
        continue;
      }
      if (o.project !== undefined && outcomeRepository(d.content)?.toLowerCase() !== o.project.toLowerCase()) {
        results.push({ toolResult: { toolUseId: u.toolUseId, content: [{ text: `Refused: the draft must have the line "Repository: ${o.project}", the project the owner chose.` }], status: "error" } });
        continue;
      }
      draft.path = d.path;
      draft.content = d.content;
      results.push({ toolResult: { toolUseId: u.toolUseId, content: [{ text: `Saved the draft as ${d.path}.${((why) => (why === undefined ? "" : ` It cannot be approved yet: ${why}.`))(mapProblem("", d.content) ?? (o.promised === true ? promisesProblem("", d.content) : undefined))}` }], status: "success" } });
    }
    messages.push({ role: "user", content: results });
  }

  draft.conversation = [...draft.conversation, { role: "user", text: o.text }, { role: "assistant", text: reply }];
  draft.updatedAt = o.now.toISOString();
  await o.drafts.put(draft);
  return { ok: true, draftId: draft.id, reply };
}

/** The model over the AWS SDK's ConverseStream, which the Lambda runtime provides: send is client.send of a command. */
export function bedrockModel(send: (input: ModelInput) => Promise<{ stream?: AsyncIterable<StreamEvent> }>): Model {
  return async function* (input) {
    const out = await send(input);
    if (out.stream === undefined) throw new Error("Bedrock returned no stream");
    yield* out.stream;
  };
}
