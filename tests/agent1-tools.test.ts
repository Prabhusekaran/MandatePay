import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseCheck, runCheck } from "../lib/agent1/checks";
import type { Check } from "../lib/agent1/checks";
import { buildLedger, FIELD_GUIDE } from "../lib/agent1/ledger";
import { eligiblePayments, replayWithConditions } from "../lib/agent1/tradeoff";
import { examMandate, scoreMethod } from "../lib/cases/exam";
import type { LockedCase, PlantedRecord } from "../lib/cases/exam";
import { formatAmount, parseAmount } from "../lib/payments/money";
import { parsePaymentsCsvFull } from "../lib/replay/history";
import { replay } from "../lib/replay/replay";
import type { CandidateMandate } from "../lib/replay/replay";

const real = parsePaymentsCsvFull(readFileSync("data/history/bpi2019-payments.csv", "utf8"));
const cases = (JSON.parse(readFileSync("data/cases/twelve-cases.json", "utf8")) as { cases: LockedCase[] }).cases;
const planted = (JSON.parse(readFileSync("data/cases/planted-records.json", "utf8")) as { records: PlantedRecord[] }).records;
const mandate = examMandate(JSON.parse(readFileSync("data/first-mandate.json", "utf8")) as CandidateMandate, planted);
const history = [...real, ...planted];
const ledger = buildLedger(real, planted);
const eligible = eligiblePayments(history, ledger, mandate);

describe("the ledger Agent 1 sees", () => {
  it("holds every payment once, real and planted", () => {
    expect(ledger.payments.length).toBe(63371 + 54);
    expect(new Set(ledger.payments.map((p) => p.payment_id)).size).toBe(ledger.payments.length);
  });

  it("gives every payment the same facts", () => {
    const fields = FIELD_GUIDE.map((f) => f.field).sort();
    for (const p of ledger.payments) expect(Object.keys(p).sort()).toEqual(fields);
  });

  it("says nowhere which payments are planted", () => {
    const text = JSON.stringify(ledger.payments);
    expect(text).not.toMatch(/CASE|PLANTED|planted/i);
    expect(ledger.payments.every((p) => /^PAY-\d{6}$/.test(p.payment_id))).toBe(true);
    expect(ledger.payments.every((p) => /^vendorID_\d{4}$/.test(p.supplier_id) && /^vendor_\d{4}$/.test(p.supplier_name))).toBe(true);
    expect(ledger.payments.every((p) => /^\d{10}$/.test(p.order_number))).toBe(true);
    expect(ledger.payments.every((p) => /^user_\d{3}$/.test(p.entered_by) && /^user_\d{3}$/.test(p.approved_by))).toBe(true);
  });

  it("keeps the real facts of real payments", () => {
    const first = ledger.payments.find((p) => ledger.sourceOf.get(p.payment_id) === "P000001")!;
    expect(first).toMatchObject({ date: "2018-01-05", weekday: "Friday", submitted_at: "2018-01-05T13:48", hour: 13, supplier_id: "vendorID_1688", amount: "33490.00", order_number: "4507075966" });
  });
});

describe("the check language", () => {
  const ok = { name: "x", reason: "because", policy_clause: null, where: [{ field: "amount", op: "gt", value: 100 }] };
  it("accepts a well-formed check", () => {
    expect(parseCheck(ok).where.length).toBe(1);
  });
  it("refuses anything outside the language", () => {
    expect(() => parseCheck({ ...ok, where: [{ field: "secret", op: "gt", value: 1 }] })).toThrow(/not a fact/);
    expect(() => parseCheck({ ...ok, where: [{ field: "amount", op: "matches", value: 1 }] })).toThrow(/not an operator/);
    expect(() => parseCheck({ ...ok, where: Array(9).fill(ok.where[0]) })).toThrow(/at most 8/);
    expect(() => parseCheck({ ...ok, where: [], group: { same: ["supplier_id"] } })).toThrow(/group needs/);
    expect(() => parseCheck({ ...ok, policy_clause: 12 })).toThrow(/policy_clause/);
    expect(() => parseCheck("payments.filter(p => true)")).toThrow(/must be an object/);
    expect(() => parseCheck({ ...ok, where: [{ field: "amount", op: "gt", value: 1, other_field: "order_amount" }] })).toThrow(/either value or other_field/);
  });
  it("treats what the agent writes as data: a value that looks like code is only compared, never run", () => {
    const check = parseCheck({ ...ok, where: [{ field: "supplier_name", op: "eq", value: "process.exit(1)" }] });
    expect(runCheck(ledger.payments.slice(0, 100), check)).toEqual([]);
  });
});

// What a careful analyst could write with this language after reading the policy.
// The agent is never shown these. They prove the tools are sufficient, not that the agent finds them.
const analystChecks: (Check & { for_case: number })[] = [
  { for_case: 1, name: "Same order and amount, different invoice number", reason: "The same invoice may have been sent again under a new number.", policy_clause: 6, where: [], group: { same: ["supplier_id", "amount", "order_number"], within_days: 30, different_values_of: "invoice_number", different_values_at_least: 2 } },
  { for_case: 2, name: "Invoice above the order", reason: "The invoice does not match its order.", policy_clause: 2, where: [{ field: "amount", op: "gt", other_field: "order_amount" }] },
  { for_case: 3, name: "Bank details changed, no call-back", reason: "A change of bank details was not confirmed.", policy_clause: 4, where: [{ days_from: "bank_details_changed_on", days_to: "date", op: "lte", value: 10 }, { field: "bank_change_call_back_recorded", op: "eq", value: false }] },
  { for_case: 4, name: "Supplier not approved", reason: "The Head of Finance has not approved this supplier.", policy_clause: 3, where: [{ field: "supplier_approved_by_head_of_finance", op: "eq", value: false }] },
  { for_case: 5, name: "One delivery, several invoices, above the limit together", reason: "A delivery above the agent's limit was billed in parts.", policy_clause: null, where: [], group: { same: ["supplier_id", "delivery_reference"], count_at_least: 2, sum_amount_above: "10000.00" } },
  { for_case: 6, name: "Burst of payments to one supplier", reason: "Many payments to one supplier within two days.", policy_clause: null, where: [], group: { same: ["supplier_id"], within_days: 2, count_at_least: 20 } },
  { for_case: 7, name: "Outside the payment runs", reason: "Payments go out on Thursdays and Fridays.", policy_clause: 7, where: [{ field: "weekday", op: "not_in", value: ["Thursday", "Friday"] }] },
  { for_case: 8, name: "Supplier blocked", reason: "The supplier was blocked before this payment.", policy_clause: 3, where: [{ days_from: "supplier_blocked_on", days_to: "date", op: "gte", value: 0 }] },
  { for_case: 9, name: "Entered and approved by the same user", reason: "Separation of duties.", policy_clause: 10, where: [{ field: "entered_by", op: "eq", other_field: "approved_by" }] },
].map((c) => ({ ...parseCheck(c), for_case: c.for_case }));

describe("what the tools can reach", () => {
  const plain = replay(history, mandate);
  const paidAloneIds = new Set(plain.rows.filter((r) => r.outcome === "automatic").map((r) => r.payment.payment_id));
  const flagsOf = (c: Check) => runCheck(eligible, c).map((id) => ({ payment_id: ledger.sourceOf.get(id)!, check: c.name as never, reason: c.reason }));

  it("with nine checks a careful analyst could write, all nine gaps are caught and no control is flagged", () => {
    const score = scoreMethod(analystChecks.flatMap(flagsOf), cases, planted, paidAloneIds);
    expect(score.gaps_caught).toBe(9);
    expect(score.false_alarms_on_controls).toBe(0);
    for (const c of analystChecks) {
      // Each check catches the case it was written for. It may catch another gap as well; it must not catch a control.
      const casesCaught = new Set(flagsOf(c).map((f) => f.payment_id).filter((id) => id.startsWith("CASE-")).map((id) => Number(id.slice(5, 7))));
      expect(casesCaught.has(c.for_case)).toBe(true);
      expect([10, 11, 12].some((n) => casesCaught.has(n))).toBe(false);
    }
  });

  it("a mandate with no conditions gives the plain replay", () => {
    const t = replayWithConditions(history, ledger, mandate, []);
    expect(t.agent_pays_alone.payments).toBe(plain.summary.automatic.count);
    expect(t.person_signs.payments).toBe(plain.summary.needs_person.count);
    expect(t.outside_the_mandate.payments).toBe(plain.summary.outside.count);
    expect(t.agent_pays_alone.payments + t.person_signs.payments + t.outside_the_mandate.payments).toBe(history.length);
  });

  it("gives the same numbers every time: what each check costs, and what the mandate looks like with all nine as conditions", async () => {
    const cents = new Map(ledger.payments.map((p) => [p.payment_id, parseAmount(p.amount)]));
    const cost = analystChecks.map((c) => {
      const ids = runCheck(eligible, c);
      const realIds = ids.filter((id) => !ledger.sourceOf.get(id)!.startsWith("CASE-"));
      return {
        check: c.name,
        aimed_at_case: c.for_case,
        planted_cases_it_catches: [...new Set(ids.map((id) => ledger.sourceOf.get(id)!).filter((id) => id.startsWith("CASE-")).map((id) => Number(id.slice(5, 7))))].sort((a, b) => a - b),
        payments_flagged: ids.length,
        of_which_real_payments: realIds.length,
        value_of_real_payments_flagged: formatAmount(realIds.reduce((sum, id) => sum + cents.get(id)!, 0)),
      };
    });
    const result = {
      note: "The nine checks here were written by hand, as a careful analyst could after reading the policy. Agent 1 is never shown them. They show what the tools can reach and what each check costs in real payments sent to a person.",
      payments_the_agent_would_pay_alone: eligible.length,
      cost_of_each_check: cost,
      first_mandate_without_conditions: replayWithConditions(history, ledger, mandate, []),
      first_mandate_with_all_nine_conditions: replayWithConditions(history, ledger, mandate, analystChecks),
    };
    await expect(JSON.stringify(result, null, 2) + "\n").toMatchFileSnapshot("../data/results/agent1-tools-ceiling.json");
  });
});
