// J-176 (ADR-0051): the owner's budget approvals, read from the factory's checkout. Tests: tests/J-176.
import { existsSync, readFileSync } from "node:fs";
import { parseBudgets, type BudgetApproval } from "./month-budget.ts";
export * from "./month-budget.ts";

export function readBudgets(file: string): BudgetApproval[] {
  return existsSync(file) ? parseBudgets(readFileSync(file, "utf8")) : [];
}
