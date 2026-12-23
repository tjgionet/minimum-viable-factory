// node src/planning/constraints-cli.ts
// Prints the constraints every product must keep, one per line, as the product owner and the criteria reviewer see
// them (J-130, ADR-0044). Reads only this repository's enterprise/ and adr/.
import { constraintLines, factoryConstraints } from "./constraints.ts";

for (const line of constraintLines(factoryConstraints(new URL("../../", import.meta.url)))) console.log(line);
