import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BudgetError, openBudget } from "../semantic/budget";
import { openIndex } from "../semantic/store";

test("request reservations survive reopening and are shared by independent connections", () => {
  const folder = mkdtempSync(join(tmpdir(), "semantic-budget-"));
  const file = join(folder, "requests.sqlite");
  const now = () => Date.parse("2026-11-17T09:00:00Z");
  let first = openBudget(file, 2, now);
  const second = openBudget(file, 2, now);
  try {
    first.reserve();
    first.close();
    first = openBudget(file, 2, now);
    second.reserve();
    expect(() => first.reserve()).toThrow(BudgetError);
    expect(second.status()).toEqual({
      day: "2026-11-17",
      timezone: "America/Los_Angeles",
      limit: 2,
      used: 2,
      remaining: 0,
    });
  } finally {
    first.close();
    second.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test.each([
  ["2026-11-17T07:59:59Z", "2026-11-17T08:00:00Z"],
  ["2026-07-17T06:59:59Z", "2026-07-17T07:00:00Z"],
] as const)("daily allowance resets at Pacific midnight (%s -> %s)", (before, after) => {
  let clock = Date.parse(before);
  const budget = openBudget(":memory:", 1, () => clock);
  try {
    budget.reserve();
    expect(() => budget.reserve()).toThrow(BudgetError);
    clock = Date.parse(after);
    expect(budget.status().remaining).toBe(1);
    budget.reserve();
    expect(budget.status().used).toBe(1);
  } finally {
    budget.close();
  }
});

test("quota path refuses to overwrite an existing vector database", () => {
  const folder = mkdtempSync(join(tmpdir(), "semantic-budget-wrong-file-"));
  const file = join(folder, "vectors.sqlite");
  const index = openIndex(file);
  index.close();
  try {
    const db = new Database(file, { readonly: true });
    const before = db.query("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
    db.close();
    expect(() => openBudget(file, 10)).toThrow(/quota ledger/i);
    const dbAfter = new Database(file, { readonly: true });
    expect(dbAfter.query("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()).toEqual(before);
    dbAfter.close();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
