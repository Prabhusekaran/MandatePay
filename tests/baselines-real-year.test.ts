import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHECKLIST_RULES, PATTERN_RULES, standardChecklist, unusualPattern } from "../lib/baselines/baselines";
import type { Flag } from "../lib/baselines/baselines";
import { formatAmount, parseAmount } from "../lib/payments/money";
import { parsePaymentsCsv } from "../lib/replay/history";
import { replay } from "../lib/replay/replay";
import type { CandidateMandate } from "../lib/replay/replay";

// The payments the first mandate would let the agent pay alone, on the real year.
const history = parsePaymentsCsv(readFileSync("data/history/bpi2019-payments.csv", "utf8"));
const firstMandate = JSON.parse(readFileSync("data/first-mandate.json", "utf8")) as CandidateMandate;
const paidAlone = replay(history, firstMandate)
  .rows.filter((row) => row.outcome === "automatic")
  .map((row) => row.payment);
const centsOf = new Map(paidAlone.map((p) => [p.payment_id, parseAmount(p.amount)]));
const totalCents = [...centsOf.values()].reduce((a, b) => a + b, 0);
const share = (part: number, whole: number) => Math.round((part / whole) * 1000) / 10;

function summarise(flags: Flag[]) {
  const flagged = new Set(flags.map((f) => f.payment_id));
  const flaggedCents = [...flagged].reduce((sum, id) => sum + centsOf.get(id)!, 0);
  const byCheck: Record<string, number> = {};
  for (const f of flags) byCheck[f.check] = (byCheck[f.check] ?? 0) + 1;
  return {
    payments_flagged: flagged.size,
    share_of_payments: share(flagged.size, paidAlone.length),
    value_flagged: formatAmount(flaggedCents),
    share_of_value: share(flaggedCents, totalCents),
    by_check: byCheck,
  };
}

describe("the two baseline methods on the real year", () => {
  const checklist = standardChecklist(paidAlone);
  const pattern = unusualPattern(paidAlone);

  it("look only at payments the agent would pay alone", () => {
    expect(paidAlone.length).toBe(43152);
    for (const f of [...checklist, ...pattern]) expect(centsOf.has(f.payment_id)).toBe(true);
  });

  it("on the real year the checklist can only use its duplicate check: the log has no order amounts, bank changes or supplier dates", () => {
    expect(new Set(checklist.map((f) => f.check))).toEqual(new Set(["possible_duplicate"]));
  });

  it("give the same result every time they are run", async () => {
    const result = {
      note: "Every flag here falls on a payment that was really made. Nothing in the real year is known to be wrong, so these counts are what each method would send to a person without cause.",
      reviewed: { payments: paidAlone.length, value: formatAmount(totalCents) },
      rules: { standard_checklist: CHECKLIST_RULES, unusual_pattern: PATTERN_RULES },
      standard_checklist: summarise(checklist),
      unusual_pattern: summarise(pattern),
      either: summarise([...checklist, ...pattern]),
    };
    await expect(JSON.stringify(result, null, 2) + "\n").toMatchFileSnapshot("../data/results/baselines-on-real-year.json");
  });
});
