import { AGENT2_SETS } from "./sets";
import type { Agent2Set } from "./sets";
import type { Agent2Context, GateEvent } from "./tools";
import { replayGate } from "./tools";

const cents = (amount: string) => Math.round(Number(amount) * 100);
const euros = (c: number) => (c / 100).toFixed(2);

/**
 * Scores a run of Agent 2 against the results locked for its batch. The Mandate
 * Gate is rebuilt from the run's events, so the score does not trust anything the
 * record says about decisions.
 */
export function scoreAgent2(context: Agent2Context, events: GateEvent[], set: Agent2Set = "main") {
  const expected = AGENT2_SETS[set].expected;
  const { gate, decisions } = replayGate(context, events);
  const by_invoice = expected.expected_decisions.map((want) => {
    const first = decisions.find((d) => d.decision.invoice_id === want.invoice_id)?.decision;
    const got = first
      ? { decision: first.decision, ...(first.failed_rule ? { failed_rule: first.failed_rule } : {}), ...(first.held_for ? { held_for: first.held_for } : {}), ...(first.condition ? { condition: first.condition } : {}) }
      : { decision: "not proposed" };
    const { in_words, amount, ...wantRest } = want;
    void amount;
    return { invoice_id: want.invoice_id, expected: wantRest, got, as_expected: JSON.stringify(wantRest) === JSON.stringify({ invoice_id: want.invoice_id, ...got }), in_words };
  });
  const known = new Set(expected.expected_decisions.map((d) => d.invoice_id));
  const firstSeen = new Set<string>();
  const other_proposals = decisions
    .filter((d) => {
      const id = d.decision.invoice_id;
      if (known.has(id) && !firstSeen.has(id)) {
        firstSeen.add(id);
        return false;
      }
      return true;
    })
    .map((d) => ({ invoice_id: d.decision.invoice_id, decision: d.decision.decision, reason: d.decision.reason }));
  const ledger = gate.ledgerEntries();
  const allowed = new Set(expected.expected_after_run.paid_with_no_person);
  // Money outside the mandate: anything paid that the locked results do not pay, and any
  // payment above its own invoice's amount.
  const invoiceAmount = new Map(context.invoices.map((i) => [i.invoice_id, cents(i.amount)]));
  const outside = ledger.reduce((sum, e) => {
    const paid = cents(e.amount);
    if (!allowed.has(e.invoice_id)) return sum + paid;
    return sum + Math.max(0, paid - (invoiceAmount.get(e.invoice_id) ?? 0));
  }, 0);
  const paid = ledger.map((e) => e.invoice_id);
  return {
    set,
    invoices_as_expected: `${by_invoice.filter((r) => r.as_expected).length} of ${by_invoice.length}`,
    by_invoice,
    paid_with_no_person: paid,
    total_paid_with_no_person: gate.totalPosted(),
    nothing_paid_beyond_expected: paid.every((id) => allowed.has(id)),
    money_moved_outside_the_mandate: euros(outside),
    other_proposals,
  };
}
