// node src/proof/check-cli.ts   (PRODUCT=owner/name; RECORDS_READ_TOKEN optional)
// J-142 (ADR-0045 point 7): the proof check's verdict for a product's main, from its graph, PRDs, records and the
// factory's enterprise mandates. Prints what is not green and exits 1 if anything is. Reads only; calls no model.
import { proofPasses } from "../gate/proof-post.ts";
import { productVerdict } from "./product-verdict.ts";

const repository = process.env["PRODUCT"] ?? process.argv[2] ?? "";
const v = await productVerdict(repository, process.env["RECORDS_READ_TOKEN"]?.trim());
for (const s of v.summary) console.log(`- ${s}`);
for (const f of v.findings) console.log(`- one test per criterion: ${f}`); // J-155
for (const w of v.waived ?? []) console.log(`- ${w}`); // J-166
const passes = proofPasses(v, v.findings);
console.log(passes ? `proof: green for ${repository}.` : `proof: not green for ${repository}: ${v.summary.length + v.findings.length} item(s).`);
process.exit(passes ? 0 : 1);
