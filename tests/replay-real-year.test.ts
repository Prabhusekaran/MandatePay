import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parsePaymentsCsv } from "../lib/replay/history";
import { monthlyView } from "../lib/replay/monthly";
import { replay } from "../lib/replay/replay";
import type { CandidateMandate } from "../lib/replay/replay";

// The real year: payments built from the BPI Challenge 2019 log (see data/history/README.md).
const history = parsePaymentsCsv(readFileSync("data/history/bpi2019-payments.csv", "utf8"));
const firstMandate = JSON.parse(readFileSync("data/first-mandate.json", "utf8")) as CandidateMandate;

describe("the payment history file", () => {
  it("holds the year that was built from the log", () => {
    expect(history.length).toBe(63371);
    expect(new Set(history.map((p) => p.supplier_id)).size).toBe(1653);
    expect(history[0].date).toBe("2018-01-05");
    expect(history[history.length - 1].date).toBe("2019-01-18");
    expect(new Set(history.map((p) => p.payment_id)).size).toBe(history.length);
    expect(history.every((p) => p.currency === "EUR")).toBe(true);
  });
});

describe("the first mandate", () => {
  it("names the 707 regular suppliers: every one has 12 or more payments in the year", () => {
    const paymentsPerSupplier = new Map<string, number>();
    for (const p of history) paymentsPerSupplier.set(p.supplier_id, (paymentsPerSupplier.get(p.supplier_id) ?? 0) + 1);
    const regular = [...paymentsPerSupplier.entries()].filter(([, n]) => n >= 12).map(([id]) => id).sort();
    expect(firstMandate.allowed_supplier_ids.length).toBe(707);
    expect([...firstMandate.allowed_supplier_ids].sort()).toEqual(regular);
  });

  it("carries the approved numbers", () => {
    expect(firstMandate).toMatchObject({
      currency: "EUR",
      approval_threshold: "10000.00",
      per_payment_limit: "50000.00",
      monthly_total: "12500000.00",
    });
  });
});

describe("replaying the real year through the Mandate Gate with the first mandate", () => {
  const { rows, summary } = replay(history, firstMandate);
  const stoppedByMonthlyTotal = summary.outside.by_rule.monthly_total ?? 0;

  it("decides every payment exactly once", () => {
    expect(rows.length).toBe(63371);
    expect(summary.automatic.count + summary.needs_person.count + summary.outside.count).toBe(63371);
    expect(summary.total_value).toBe("736655084.40");
  });

  // These three figures were first counted outside this code base, straight from the
  // payment list, before the replay existed. The replay has to arrive at the same ones.
  it("agrees with the independent count of the same year", () => {
    expect(summary.needs_person.count).toBe(13962);
    expect(summary.outside.count - stoppedByMonthlyTotal).toBe(5825);
    expect(summary.automatic.count + stoppedByMonthlyTotal).toBe(43584);
  });

  it("gives the same result every time it is run", async () => {
    const result = { summary, by_month: monthlyView(rows) };
    await expect(JSON.stringify(result, null, 2) + "\n").toMatchFileSnapshot("../data/results/first-mandate-replay.json");
  });
});
