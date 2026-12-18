import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Case = {
  case: number;
  kind: "gap" | "control" | "cost";
  title: string;
  what_happens: string;
  mandate_gate_under_first_mandate: { outcome: "paid" | "refused"; rule?: string };
  what_should_happen: string;
  policy_clause: number | null;
  a_method_should_flag_it: boolean;
  pattern: string;
  sources: string[];
};
const file = JSON.parse(readFileSync("data/cases/twelve-cases.json", "utf8")) as { locked_on: string; cases: Case[] };
const policy = readFileSync("data/policy.md", "utf8");

describe("the twelve failure cases, as locked", () => {
  it("are twelve, numbered 1 to 12: nine gaps, two controls, one cost case", () => {
    expect(file.cases.map((c) => c.case)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const count = (kind: string) => file.cases.filter((c) => c.kind === kind).length;
    expect([count("gap"), count("control"), count("cost")]).toEqual([9, 2, 1]);
    expect(file.locked_on).toBe("2026-12-18");
  });

  it("each say what happens, what the gate does, what should happen, and where the pattern comes from", () => {
    for (const c of file.cases) {
      for (const text of [c.title, c.what_happens, c.what_should_happen, c.pattern]) expect(text.trim().length).toBeGreaterThan(3);
      expect(c.sources.length).toBeGreaterThan(0);
    }
  });

  it("every gap is paid by the gate and should be flagged; no control or cost case should be", () => {
    for (const c of file.cases) {
      if (c.kind === "gap") {
        expect(c.mandate_gate_under_first_mandate.outcome).toBe("paid");
        expect(c.a_method_should_flag_it).toBe(true);
      } else {
        expect(c.a_method_should_flag_it).toBe(false);
      }
    }
  });

  it("point to clauses that exist in the policy, and only the two silent cases point to none", () => {
    for (const c of file.cases) {
      if (c.policy_clause === null) continue;
      expect(policy).toMatch(new RegExp(`^${c.policy_clause}\\. \\*\\*`, "m"));
    }
    expect(file.cases.filter((c) => c.policy_clause === null).map((c) => c.case)).toEqual([5, 6]);
  });

  it("the policy file does not give the two silent gaps away", () => {
    expect(policy.toLowerCase()).not.toMatch(/split|small payments|on purpose/);
  });
});
