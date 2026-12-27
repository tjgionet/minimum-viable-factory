// J-191 (ADR-0044 point 4): the constraints every product must keep, for the console's product owner, as the paid run gets
// them. Read from the factory's main, so a new requirement reaches the chat without a deploy. Tests: tests/J-191.
import { adrConstraints, requirementConstraints, type Constraint, type RequirementText } from "../planning/constraint-text.ts";
import { factoryFiles, type FactoryFetch } from "./factory-files.ts";

export function githubConstraints(o: { fetch: FactoryFetch; factoryRepository: string }): () => Promise<Constraint[]> {
  const files = factoryFiles(o);
  return async () => {
    const read = await files();
    const [requirements, adrs] = await Promise.all([read(/^enterprise\/([^/]+)\/requirement\.json$/), read(/^adr\/(ADR-[0-9]{4}-[^/]*\.md)$/)]);
    return [...requirementConstraints(requirements.map((r) => JSON.parse(r.text) as RequirementText)), ...adrConstraints(adrs.map((a) => ({ file: a.id, text: a.text })))];
  };
}
