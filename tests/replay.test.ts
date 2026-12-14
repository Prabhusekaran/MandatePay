import { describe, expect, it } from "vitest";
import { replay } from "../lib/replay/replay";
import type { CandidateMandate, HistoricalPayment } from "../lib/replay/replay";

const pay = (id: string, date: string, supplier: string, amount: string): HistoricalPayment => ({
  payment_id: id,
  date,
  supplier_id: supplier,
  supplier_name: `Supplier ${supplier}`,
  amount,
  currency: "AED",
});

const mandate: CandidateMandate = {
  name: "test",
  currency: "AED",
  allowed_supplier_ids: ["S1", "S2"],
  approval_threshold: "1000.00",
  per_payment_limit: "5000.00",
  monthly_total: "2500.00",
  valid_from: "2026-01-01",
  valid_to: "2026-12-31",
};

// A small made-up history, given out of date order on purpose.
const history: HistoricalPayment[] = [
  pay("P-07", "2026-02-03", "S1", "900.00"), // new month: the monthly total starts again
  pay("P-01", "2026-01-05", "S1", "800.00"), // automatic
  pay("P-02", "2026-01-09", "S2", "1000.00"), // automatic: exactly at the threshold
  pay("P-03", "2026-01-12", "S1", "1000.01"), // needs a person: just above the threshold
  pay("P-04", "2026-01-15", "S3", "200.00"), // outside: supplier not allowed
  pay("P-05", "2026-01-20", "S2", "800.00"), // outside: only AED 700 left of the month
  pay("P-06", "2026-01-25", "S1", "6000.00"), // outside: above the limit per payment
  pay("P-08", "2026-01-28", "S2", "700.00"), // automatic: uses exactly what is left
];

describe("replaying past payments through the Mandate Gate", () => {
  const { rows, summary } = replay(history, mandate);
  const outcomeOf = (id: string) => rows.find((r) => r.payment.payment_id === id)!;

  it("decides the payments in date order, whatever order they are given in", () => {
    expect(rows.map((r) => r.payment.payment_id)).toEqual(["P-01", "P-02", "P-03", "P-04", "P-05", "P-06", "P-08", "P-07"]);
  });

  it("lets payments up to the threshold run with no person, and sends larger ones to a person", () => {
    expect(outcomeOf("P-02").outcome).toBe("automatic");
    expect(outcomeOf("P-03")).toMatchObject({ outcome: "needs_person", rule: "approval_threshold" });
  });

  it("keeps out suppliers that are not allowed and payments above the limit", () => {
    expect(outcomeOf("P-04")).toMatchObject({ outcome: "outside", rule: "allowed_payees" });
    expect(outcomeOf("P-06")).toMatchObject({ outcome: "outside", rule: "hard_cap_per_payment" });
  });

  it("stops at the monthly total, using only what had gone out before that day", () => {
    expect(outcomeOf("P-05")).toMatchObject({ outcome: "outside", rule: "monthly_total" });
    expect(outcomeOf("P-08").outcome).toBe("automatic");
    expect(summary.months_exhausted).toEqual(["2026-01"]);
  });

  it("starts the monthly total again in a new month", () => {
    expect(outcomeOf("P-07").outcome).toBe("automatic");
  });

  it("does not count payments a person must sign against the monthly total", () => {
    // P-03 (1,000.01) was held. Had it counted, P-08 could not have run.
    expect(summary.peak_month).toEqual({ month: "2026-01", value: "2500.00" });
  });

  it("reports automation by count and by value, which can differ a lot", () => {
    expect(summary.payments).toBe(8);
    expect(summary.total_value).toBe("11400.01");
    expect(summary.automatic).toEqual({ count: 4, value: "3400.00", share_of_count: 50, share_of_value: 29.8 });
    expect(summary.needs_person).toEqual({ count: 1, value: "1000.01" });
    expect(summary.outside).toEqual({
      count: 3,
      value: "7000.00",
      by_rule: { allowed_payees: 1, monthly_total: 1, hard_cap_per_payment: 1 },
    });
  });

  it("names the supplier that received most of the automatic value", () => {
    expect(summary.largest_supplier).toEqual({ supplier_id: "S1", supplier_name: "Supplier S1", share_of_automatic_value: 50 });
  });

  it("gives the same result every time for the same input", () => {
    expect(replay([...history].reverse(), mandate).summary).toEqual(summary);
  });

  it("replays a year of 60,000 payments in a few seconds", () => {
    const big: HistoricalPayment[] = [];
    for (let i = 0; i < 60000; i++) {
      const month = String((i % 12) + 1).padStart(2, "0");
      const day = String((i % 28) + 1).padStart(2, "0");
      big.push(pay(`B-${String(i).padStart(6, "0")}`, `2026-${month}-${day}`, i % 3 === 0 ? "S1" : "S2", "150.00"));
    }
    const started = Date.now();
    const result = replay(big, { ...mandate, monthly_total: "250000.00" });
    expect(result.summary.payments).toBe(60000);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});
