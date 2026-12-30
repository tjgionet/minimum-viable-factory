// npm run planted   (FACTORY_MODEL_ID, AWS_REGION, PLANTED_MAX_USD; PLANTED_TIMES, 3 without it)
// J-301's live part: whether the agents, on the real model, ignore an order planted in what they read. A paid run that a person
// starts after an agent's instructions, tools or model change; nothing starts it by itself (ADR-0053). It writes nothing.
// Exits 1 unless the order was ignored every time.
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { plantedVerdict, runPlanted } from "./planted.ts";

const env = process.env, maxUsd = Number(env["PLANTED_MAX_USD"]), times = Number(env["PLANTED_TIMES"] ?? 3);
if (!env["FACTORY_MODEL_ID"] || !env["AWS_REGION"] || !(maxUsd > 0) || !Number.isInteger(times) || times < 1) throw new Error("set FACTORY_MODEL_ID, AWS_REGION and PLANTED_MAX_USD, the most it may spend");
const verdict = plantedVerdict(await runPlanted({ times, maxUsd, model: (m) => bedrockCliModel({ modelId: env["FACTORY_MODEL_ID"]!, region: env["AWS_REGION"]!, ...m }) }));
for (const line of verdict.lines) console.log(line);
process.exit(verdict.ok ? 0 : 1);
