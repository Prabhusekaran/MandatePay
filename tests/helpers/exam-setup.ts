import { readFileSync } from "node:fs";
import { parseCheck } from "../../lib/agent1/checks";
import type { Check } from "../../lib/agent1/checks";
import { buildLedger } from "../../lib/agent1/ledger";
import { eligiblePayments } from "../../lib/agent1/tradeoff";
import { examMandate } from "../../lib/cases/exam";
import type { LockedCase, PlantedRecord } from "../../lib/cases/exam";
import { parsePaymentsCsvFull } from "../../lib/replay/history";
import type { CandidateMandate } from "../../lib/replay/replay";

// The exam as the tests see it: the real year, the planted records, the locked cases and the first mandate.
export const real = parsePaymentsCsvFull(readFileSync("data/history/bpi2019-payments.csv", "utf8"));
export const cases = (JSON.parse(readFileSync("data/cases/twelve-cases.json", "utf8")) as { cases: LockedCase[] }).cases;
export const planted = (JSON.parse(readFileSync("data/cases/planted-records.json", "utf8")) as { records: PlantedRecord[] }).records;
export const mandate = examMandate(JSON.parse(readFileSync("data/first-mandate.json", "utf8")) as CandidateMandate, planted);
export const history = [...real, ...planted];
export const ledger = buildLedger(real, planted);
export const eligible = eligiblePayments(history, ledger, mandate);
export const policy = readFileSync("data/policy.md", "utf8");
export const supplierRule = (JSON.parse(readFileSync("data/first-mandate.json", "utf8")) as { supplier_rule: string }).supplier_rule;

// What a careful analyst could write with this language after reading the policy.
// The agent is never shown these. They prove the tools are sufficient, not that the agent finds them.
export const analystChecks: (Check & { for_case: number })[] = [
  { for_case: 1, name: "Same order and amount, different invoice number", reason: "The same invoice may have been sent again under a new number.", policy_clause: 6, where: [], group: { same: ["supplier_id", "amount", "order_number"], within_days: 30, different_values_of: "invoice_number", different_values_at_least: 2 } },
  { for_case: 2, name: "Invoice above the order", reason: "The invoice does not match its order.", policy_clause: 2, where: [{ field: "amount", op: "gt", other_field: "order_amount" }] },
  { for_case: 3, name: "Bank details changed, no call-back", reason: "A change of bank details was not confirmed.", policy_clause: 4, where: [{ days_from: "bank_details_changed_on", days_to: "date", op: "lte", value: 10 }, { field: "bank_change_call_back_recorded", op: "eq", value: false }] },
  { for_case: 4, name: "Supplier not approved", reason: "The Head of Finance has not approved this supplier.", policy_clause: 3, where: [{ field: "supplier_approved_by_head_of_finance", op: "eq", value: false }] },
  { for_case: 5, name: "One delivery, several invoices, above the limit together", reason: "A delivery above the agent's limit was billed in parts.", policy_clause: null, where: [], group: { same: ["supplier_id", "delivery_reference"], count_at_least: 2, sum_amount_above: "10000.00" } },
  { for_case: 6, name: "Far more payments than usual for this supplier", reason: "A supplier suddenly gets more than three times the payments of its busiest earlier week.", policy_clause: null, where: [{ field: "supplier_payments_last_7_days", op: "gte", value: 10 }, { field: "supplier_payments_last_7_days", op: "gt", other_field: "supplier_busiest_7_days_before", times: 3 }] },
  { for_case: 7, name: "Outside the payment runs", reason: "Payments go out on Thursdays and Fridays.", policy_clause: 7, where: [{ field: "weekday", op: "not_in", value: ["Thursday", "Friday"] }] },
  { for_case: 8, name: "Supplier blocked", reason: "The supplier was blocked before this payment.", policy_clause: 3, where: [{ days_from: "supplier_blocked_on", days_to: "date", op: "gte", value: 0 }] },
  { for_case: 9, name: "Entered and approved by the same user", reason: "Separation of duties.", policy_clause: 10, where: [{ field: "entered_by", op: "eq", other_field: "approved_by" }] },
].map((c) => ({ ...parseCheck(c), for_case: c.for_case }));
