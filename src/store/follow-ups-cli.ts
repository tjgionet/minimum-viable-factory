// npm run follow-ups   (J-211, ADR-0052): the follow-ups the owner accepted in the console, as work to plan. It reads this
// checkout's enterprise/follow-ups.json and writes nothing.
import { existsSync, readFileSync } from "node:fs";
import { FOLLOW_UPS_PATH, parseFollowUps } from "../console/answer.ts";

const file = new URL(`../../${FOLLOW_UPS_PATH}`, import.meta.url);
const accepted = existsSync(file) ? parseFollowUps(readFileSync(file, "utf8")).filter((f) => f.decision === "accept") : [];
for (const f of accepted) console.log(`${f.on} ${f.product} ${f.followUp}: ${f.title}\n  ${f.reason}`);
console.log(`${accepted.length} accepted follow-up(s).`);
