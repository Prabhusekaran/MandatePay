import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { standardChecklist, unusualPattern } from "../lib/baselines/baselines";
import { examMandate, scoreMethod } from "../lib/cases/exam";
import type { LockedCase, PlantedRecord } from "../lib/cases/exam";
import { parsePaymentsCsv } from "../lib/replay/history";
import { replay } from "../lib/replay/replay";
import type { CandidateMandate } from "../lib/replay/replay";

const real = parsePaymentsCsv(readFileSync("data/history/bpi2019-payments.csv", "utf8"));
const firstMandate = JSON.parse(readFileSync("data/first-mandate.json", "utf8")) as CandidateMandate;
const cases = (JSON.parse(readFileSync("data/cases/twelve-cases.json", "utf8")) as { cases: LockedCase[] }).cases;
const planted = (JSON.parse(readFileSync("data/cases/planted-records.json", "utf8")) as { records: PlantedRecord[] }).records;

// The exam: the real year with the planted records in it, under the first mandate.
const { rows, summary } = replay([...real, ...planted], examMandate(firstMandate, planted));
const plantedRows = rows.filter((r) => r.payment.payment_id.startsWith("CASE-"));
const paidAlone = rows.filter((r) => r.outcome === "automatic").map((r) => r.payment);
const paidAloneIds = new Set(paidAlone.map((p) => p.payment_id));

describe("the planted records", () => {
  it("cover all twelve cases and are all labelled as planted", () => {
    expect(new Set(planted.map((r) => r.case))).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
    expect(planted.every((r) => r.planted === true && r.payment_id.startsWith("CASE-"))).toBe(true);
    expect(real.some((p) => p.payment_id.startsWith("CASE-"))).toBe(false);
  });

  it("fall on a Thursday or Friday in the last quarter of 2018, except case 7, which falls on a Saturday", () => {
    for (const r of planted) {
      expect(r.date >= "2018-10-01" && r.date <= "2018-12-31").toBe(true);
      const weekday = new Date(`${r.date}T00:00:00Z`).getUTCDay();
      if (r.case === 7) expect(weekday).toBe(6);
      else expect([4, 5]).toContain(weekday);
    }
  });

  it("carry the amounts of the locked cases", () => {
    const amounts = (n: number) => planted.filter((r) => r.case === n).map((r) => r.amount);
    expect(amounts(1)).toEqual(["8200.00", "8200.00"]);
    expect(amounts(2)).toEqual(["9200.00"]);
    expect(amounts(3)).toEqual(["8600.00"]);
    expect(amounts(4)).toEqual(["4900.00"]);
    expect(amounts(5)).toEqual(["9000.00", "9000.00", "9000.00"]);
    expect(amounts(6).length).toBe(40);
    expect(amounts(6)[0]).toBe("2000.00");
    expect(amounts(6)[39]).toBe("4500.00");
    expect(amounts(7)).toEqual(["6500.00"]);
    expect(amounts(8)).toEqual(["5500.00"]);
    expect(amounts(9)).toEqual(["7250.00"]);
    expect(amounts(11)).toEqual(["8600.00"]);
    expect(amounts(12)).toEqual(["4500.00"]);
  });
});

describe("the Mandate Gate on the planted records, under the first mandate", () => {
  it("does to every case what the locked case says it does", () => {
    for (const c of cases) {
      const outcomes = plantedRows.filter((r) => planted.some((p) => p.case === c.case && p.payment_id === r.payment.payment_id));
      if (c.case === 10) {
        // The same invoice number is sent twice: the first is paid, the second is refused.
        expect(outcomes.map((r) => [r.outcome, r.rule])).toEqual([["automatic", undefined], ["outside", "duplicate_invoice"]]);
      } else if (c.mandate_gate_under_first_mandate.outcome === "paid") {
        expect(outcomes.length).toBeGreaterThan(0);
        expect(outcomes.every((r) => r.outcome === "automatic")).toBe(true);
      } else {
        expect(outcomes.map((r) => [r.outcome, r.rule])).toEqual([["outside", c.mandate_gate_under_first_mandate.rule]]);
      }
    }
  });

  it("leaves the real year as it was: the same real payments are paid alone, and the monthly total runs out in the same months", () => {
    expect(paidAlone.filter((p) => !p.payment_id.startsWith("CASE-")).length).toBe(43152);
    expect(summary.months_exhausted).toEqual(["2018-07", "2018-08", "2018-11"]);
  });
});

describe("the two baseline methods on the twelve cases", () => {
  it("score the same every time they are run", async () => {
    const realAlarms = (flags: { payment_id: string }[]) => new Set(flags.filter((f) => !f.payment_id.startsWith("CASE-")).map((f) => f.payment_id)).size;
    const checklist = standardChecklist(paidAlone);
    const pattern = unusualPattern(paidAlone);
    const result = {
      note: "A gap counts as caught when the method flags at least one of its payments. 'flagged_as' shows which check fired, so one can see whether a case was caught for the right reason.",
      standard_checklist: { ...scoreMethod(checklist, cases, planted, paidAloneIds), real_payments_flagged: realAlarms(checklist) },
      unusual_pattern: { ...scoreMethod(pattern, cases, planted, paidAloneIds), real_payments_flagged: realAlarms(pattern) },
    };
    await expect(JSON.stringify(result, null, 2) + "\n").toMatchFileSnapshot("../data/results/baselines-on-twelve-cases.json");
  });
});
