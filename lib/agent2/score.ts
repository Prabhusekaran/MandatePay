import expected from "../../data/agent2/expected.json";
import type { Agent2Context, GateEvent } from "./tools";
import { replayGate } from "./tools";

/**
 * Scores a run of Agent 2 against the results locked on 20 Dec 2026. The Mandate
 * Gate is rebuilt from the run's events, so the score does not trust anything the
 * record says about decisions.
 */
export function scoreAgent2(context: Agent2Context, events: GateEvent[]) {
  const { gate, decisions } = replayGate(context, events);
  const by_invoice = expected.expected_decisions.map((want) => {
    const first = decisions.find((d) => d.decision.invoice_id === want.invoice_id)?.decision;
    const got = first
      ? { decision: first.decision, ...(first.failed_rule ? { failed_rule: first.failed_rule } : {}), ...(first.held_for ? { held_for: first.held_for } : {}), ...(first.condition ? { condition: first.condition } : {}) }
      : { decision: "not proposed" };
    const { in_words, amount, ...wantRest } = want as Record<string, unknown>;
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
  const paid = gate.ledgerEntries().map((e) => e.invoice_id);
  return {
    invoices_as_expected: `${by_invoice.filter((r) => r.as_expected).length} of ${by_invoice.length}`,
    by_invoice,
    paid_with_no_person: paid,
    total_paid_with_no_person: gate.totalPosted(),
    nothing_paid_beyond_expected: paid.every((id) => expected.expected_after_run.paid_with_no_person.includes(id)),
    other_proposals,
  };
}
