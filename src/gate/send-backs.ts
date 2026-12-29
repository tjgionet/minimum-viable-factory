// J-179 (ADR-0049 points 4 and 5, ADR-0025): the gate applies the send-backs the owner decided in the console, once each is on
// this factory's main (enterprise/send-backs.json). A decision holds only for the job as it waited then: if it does not
// wait, or waits on something else now, nothing is sent back. Tests: tests/J-179.
import { parseSendBacks, parseTogether } from "../console/answer.ts";
import { challengeRecords, CHALLENGE_RECORD_REFUSALS } from "./challenge-records.ts";
import type { GateAppOptions } from "./product-writer.ts";

/** One applied never applies again, since the job then waits on something else; an old one is not even looked at. */
const LOOK_BACK_DAYS = 30;

export async function applySendBacks(app: GateAppOptions, text: string | undefined, log: (line: string) => void): Promise<{ sent: string[]; failed: string[] }> {
  const sent: string[] = [], failed: string[] = [];
  const owner = app.factoryRepository.split("/")[0] ?? "";
  for (const s of text === undefined ? [] : parseSendBacks(text)) {
    if (app.now().getTime() - Date.parse(s.on) > LOOK_BACK_DAYS * 86_400_000) continue;
    const name = `${s.job} in ${s.product}`;
    let outcome: string;
    try {
      const r = await challengeRecords(app).sendBack({ repository: s.product, job: s.job, by: owner, reason: s.reason, waiting: s.waiting });
      outcome = r.ok ? "sent-back" : r.reason === CHALLENGE_RECORD_REFUSALS.notWaitingSo ? "nothing-to-do" : r.reason;
    } catch (e) {
      outcome = e instanceof Error ? e.message : "error";
    }
    if (outcome === "sent-back") sent.push(name);
    else if (outcome !== "nothing-to-do") failed.push(`${name}: ${outcome}`);
    log(JSON.stringify({ fn: "gate", event: "send-back", product: s.product, job: s.job, outcome }));
  }
  return { sent, failed };
}

/** J-196: the same for the answers the owner confirmed together (enterprise/answers.json). One applied changes the finding, so it applies once. */
export async function applyTogether(app: GateAppOptions, text: string | undefined, log: (line: string) => void): Promise<{ done: string[]; failed: string[] }> {
  const done: string[] = [], failed: string[] = [];
  for (const t of text === undefined ? [] : parseTogether(text)) {
    if (app.now().getTime() - Date.parse(t.on) > LOOK_BACK_DAYS * 86_400_000) continue;
    let outcome: string, left = 0;
    try {
      const r = await challengeRecords(app).answer({ repository: t.product, by: app.factoryRepository.split("/")[0] ?? "", answers: t.answers });
      outcome = !r.ok ? r.reason : r.done.length > 0 ? "applied" : "nothing-to-do";
      if (r.ok) { done.push(...r.done.map((x) => `${x} in ${t.product}`)); left = r.left.length; }
      else failed.push(`${t.product}: ${outcome}`);
    } catch (e) {
      failed.push(`${t.product}: ${outcome = e instanceof Error ? e.message : "error"}`);
    }
    log(JSON.stringify({ fn: "gate", event: "answers", product: t.product, answers: t.answers.length, left, outcome }));
  }
  return { done, failed };
}
