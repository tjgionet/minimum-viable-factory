# ADR-0023: The gate signs in to AWS for its key, and nothing else

Status: Accepted by the owner, 2026-12-19.

Fixes: what the gate signs in to aws for

Kit lineage: [SPEC §9 (H3)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0012](ADR-0012-bedrock-through-oidc.md), [ADR-0022](ADR-0022-each-product-has-its-own-repository.md).

Amends ADR-0012: AWS access through GitHub OIDC is allowed in two environments, not one.

## Context

ADR-0012 lets only agent jobs, in the `factory-agents` environment, request GitHub's OIDC token, and the consistency check (J-304) enforces it. ADR-0022 point 6 gives the gate a GitHub App of its own, whose private key only the gate can read. SETUP.md rule 2 keeps every secret out of GitHub, so that key is in AWS Secrets Manager (the FactoryGate stack). A gate job therefore has to sign in to AWS to read it, which ADR-0012 does not allow.

## Decision

1. **Two environments may sign in to AWS.** A job may request `id-token: write` only if it runs in `factory-agents` or `factory-gate`. Both environments are limited to `main`. No other job, and no workflow's top-level permissions, may request it.
2. **Each environment has one role, which does one thing.**
   - `factory-agents` assumes `factory-agents-bedrock`, which can invoke the pinned models and nothing else (ADR-0012).
   - `factory-gate` assumes `factory-gate`, which can read the gate app's private key and nothing else. It cannot invoke a model.
   - Each role trusts only its own environment's exact subject, so an agent job cannot assume the gate's role, and the gate cannot assume the agents'.
3. **The key is readable only by the gate's role.** The secret's own policy refuses every other reader, whatever their IAM policies allow.
4. **A gate job holds no write access to this repository.** Like an agent job, a job that signs in to AWS declares permissions that grant no write. The gate writes to product repositories only, with the app's per-repository tokens (ADR-0022 point 6).
5. **The gate never trusts what an agent job hands it.** A patch from the product owner's job is checked again by the gate before it is applied, and the gate merges only exactly what it checked.

## Alternatives

- **The gate job runs in `factory-agents`.** No rule changes, but then every agent job could assume the gate's role and read its key. Rejected: it removes the wall between the model and the credential that can merge.
- **The key in a GitHub secret.** Rejected by SETUP.md rule 2.

## Consequences

- The consistency check allows `id-token: write` in `factory-gate` as well as `factory-agents`, and still refuses it everywhere else.
- Cutting the gate off from product repositories at once: uninstall the gate app, or delete the `factory-gate` environment.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0023-C1 Product owner breaks an outcome into jobs, in the product's own graph [test: tests/J-102/product-owner.test.ts "a product repository with no graph.md yet gets a new one holding the outcome and its jobs"]
