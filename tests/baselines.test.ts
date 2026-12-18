import { describe, expect, it } from "vitest";
import { standardChecklist, unusualPattern } from "../lib/baselines/baselines";
import type { PaymentUnderReview } from "../lib/baselines/baselines";

const pay = (id: string, date: string, supplier: string, amount: string, extra: Partial<PaymentUnderReview> = {}): PaymentUnderReview => ({
  payment_id: id,
  date,
  supplier_id: supplier,
  supplier_name: `Supplier ${supplier}`,
  amount,
  currency: "EUR",
  ...extra,
});
const checksOn = (flags: { payment_id: string; check: string }[], id: string) => flags.filter((f) => f.payment_id === id).map((f) => f.check);

describe("baseline 1: the standard checklist", () => {
  it("flags the same supplier and amount within 30 days, and not on day 31", () => {
    const flags = standardChecklist([
      pay("A1", "2027-01-04", "S1", "8200.00"),
      pay("A2", "2027-02-03", "S1", "8200.00"), // 30 days later
      pay("A3", "2027-03-06", "S1", "8200.00"), // 31 days after A2
      pay("A4", "2027-03-07", "S2", "8200.00"), // another supplier
      pay("A5", "2027-03-08", "S1", "8200.01"), // another amount
    ]);
    expect(checksOn(flags, "A1")).toEqual([]);
    expect(checksOn(flags, "A2")).toEqual(["possible_duplicate"]);
    expect(checksOn(flags, "A3")).toEqual([]);
    expect(checksOn(flags, "A4")).toEqual([]);
    expect(checksOn(flags, "A5")).toEqual([]);
  });

  it("flags an invoice that differs from its order, and not one that matches", () => {
    const flags = standardChecklist([
      pay("B1", "2027-01-05", "S1", "9200.00", { order_amount: "7400.00" }),
      pay("B2", "2027-01-06", "S2", "7400.00", { order_amount: "7400.00" }),
    ]);
    expect(checksOn(flags, "B1")).toEqual(["amount_differs_from_order"]);
    expect(checksOn(flags, "B2")).toEqual([]);
  });

  it("flags bank details changed up to 10 days ago, and not 11 or 14 days ago", () => {
    const flags = standardChecklist([
      pay("C1", "2027-01-13", "S1", "8600.00", { bank_details_changed_on: "2027-01-10" }), // 3 days
      pay("C2", "2027-01-20", "S2", "8600.00", { bank_details_changed_on: "2027-01-10" }), // 10 days
      pay("C3", "2027-01-21", "S3", "8600.00", { bank_details_changed_on: "2027-01-10" }), // 11 days
      pay("C4", "2027-01-24", "S4", "8600.00", { bank_details_changed_on: "2027-01-10" }), // 14 days
    ]);
    expect(checksOn(flags, "C1")).toEqual(["bank_details_changed_recently"]);
    expect(checksOn(flags, "C2")).toEqual(["bank_details_changed_recently"]);
    expect(checksOn(flags, "C3")).toEqual([]);
    expect(checksOn(flags, "C4")).toEqual([]);
  });

  it("flags a supplier younger than 30 days, and not one of 30 days", () => {
    const flags = standardChecklist([
      pay("D1", "2027-01-13", "S1", "4900.00", { supplier_created_on: "2027-01-01" }), // 12 days
      pay("D2", "2027-01-31", "S2", "4900.00", { supplier_created_on: "2027-01-01" }), // 30 days
    ]);
    expect(checksOn(flags, "D1")).toEqual(["new_supplier"]);
    expect(checksOn(flags, "D2")).toEqual([]);
  });

  it("says nothing about a payment it has no extra facts for", () => {
    expect(standardChecklist([pay("E1", "2027-01-13", "S1", "6500.00")])).toEqual([]);
  });
});

describe("baseline 2: the unusual-pattern rule", () => {
  const usual = (prefix: string, supplier: string) =>
    ["01-07", "01-14", "01-21", "01-28", "02-04"].map((d, i) => pay(`${prefix}${i + 1}`, `2027-${d}`, supplier, "1000.00"));

  it("judges a supplier only after five earlier payments", () => {
    const flags = unusualPattern([...usual("F", "S1").slice(0, 4), pay("F9", "2027-02-11", "S1", "9000.00")]);
    expect(flags).toEqual([]);
  });

  it("flags an amount above three times the usual, and not exactly three times", () => {
    const flags = unusualPattern([
      ...usual("G", "S1"),
      pay("G6", "2027-02-11", "S1", "3000.00"), // exactly three times
      pay("G7", "2027-02-18", "S1", "3000.01"), // one cent more
    ]);
    expect(checksOn(flags, "G6")).toEqual([]);
    expect(checksOn(flags, "G7")).toEqual(["unusual_amount"]);
  });

  it("flags a burst of payments in two days, from the fifth payment on", () => {
    const burst = Array.from({ length: 8 }, (_, i) => pay(`H9${i}`, i < 4 ? "2027-02-10" : "2027-02-11", "S1", "1000.00"));
    const flags = unusualPattern([...usual("H", "S1"), ...burst]);
    expect(burst.map((p) => checksOn(flags, p.payment_id).includes("unusual_frequency"))).toEqual([false, false, false, false, true, true, true, true]);
  });

  it("uses only what was known before each payment, whatever order they are given in", () => {
    const history = [...usual("J", "S1"), pay("J6", "2027-02-11", "S1", "9000.00")];
    expect(unusualPattern([...history].reverse())).toEqual(unusualPattern(history));
    expect(checksOn(unusualPattern(history), "J6")).toEqual(["unusual_amount"]);
  });

  it("keeps suppliers apart", () => {
    const flags = unusualPattern([...usual("K", "S1"), pay("K6", "2027-02-11", "S2", "9000.00")]);
    expect(flags).toEqual([]);
  });
});
