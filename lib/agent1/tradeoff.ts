import { formatAmount, parseAmount } from "../payments/money";
import { replay } from "../replay/replay";
import type { CandidateMandate, HistoricalPayment } from "../replay/replay";
import { runCheck } from "./checks";
import type { Check } from "./checks";
import type { Ledger, LedgerPayment } from "./ledger";

const NO_MONTHLY_TOTAL = "999999999999.99";
const share = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10);

export type Pile = { payments: number; share_of_payments: number; value: string; share_of_value: number };

export type TradeOff = {
  /** What the agent would pay alone under this mandate with these conditions. */
  agent_pays_alone: Pile;
  /** What goes to a person: above the agent's limit, or caught by a condition. */
  person_signs: Pile;
  /** Outside the mandate: supplier not named, above the limit per payment, or the monthly total used up. */
  outside_the_mandate: Pile;
  /** How many payments each condition sends to a person. One payment can be caught by several. */
  sent_to_a_person_by_condition: { name: string; payments: number; value: string }[];
  months_in_which_the_monthly_total_ran_out: string[];
};

/** The payments a mandate would let the agent pay alone, before any condition and before the monthly total. */
export function eligiblePayments(history: HistoricalPayment[], ledger: Ledger, mandate: CandidateMandate): LedgerPayment[] {
  // The same question is asked many times in one run, so the answer is kept per ledger and per set of limits.
  const perLedger = remembered.get(ledger) ?? new Map<string, LedgerPayment[]>();
  remembered.set(ledger, perLedger);
  const key = [history.length, mandate.approval_threshold, mandate.per_payment_limit, mandate.allowed_supplier_ids.length, mandate.valid_from, mandate.valid_to].join("|");
  const known = perLedger.get(key);
  if (known) return known;
  const { rows } = replay(history, { ...mandate, monthly_total: NO_MONTHLY_TOTAL });
  const ids = new Set(rows.filter((r) => r.outcome === "automatic").map((r) => ledger.ledgerIdOf.get(r.payment.payment_id)!));
  const eligible = ledger.payments.filter((p) => ids.has(p.payment_id));
  perLedger.set(key, eligible);
  return eligible;
}

const remembered = new WeakMap<Ledger, Map<string, LedgerPayment[]>>();

/**
 * Replays the year under a mandate that carries extra conditions.
 *
 * A condition is a check turned into a rule: a payment it catches is not paid
 * by the agent alone but goes to a person. Conditions are applied before the
 * monthly total, so a payment sent to a person does not use up the total.
 */
export function replayWithConditions(history: HistoricalPayment[], ledger: Ledger, mandate: CandidateMandate, conditions: Check[]): TradeOff {
  return replayWithConditionsDetailed(history, ledger, mandate, conditions).trade_off;
}

/** The same replay, and also which payments the agent still pays alone. The list is for scoring, not for the agent. */
export function replayWithConditionsDetailed(
  history: HistoricalPayment[],
  ledger: Ledger,
  mandate: CandidateMandate,
  conditions: Check[],
): { trade_off: TradeOff; paid_alone_source_ids: Set<string> } {
  const eligible = eligiblePayments(history, ledger, mandate);
  const centsOf = new Map(ledger.payments.map((p) => [p.payment_id, parseAmount(p.amount)]));

  const caught = new Set<string>();
  const byCondition = conditions.map((c) => {
    const ids = runCheck(eligible, c);
    ids.forEach((id) => caught.add(id));
    return { name: c.name, payments: ids.length, value: formatAmount(ids.reduce((sum, id) => sum + centsOf.get(id)!, 0)) };
  });

  // Everything a condition caught goes to a person. The rest runs through the Mandate Gate as before.
  const caughtSources = new Set([...caught].map((id) => ledger.sourceOf.get(id)!));
  const { rows, summary } = replay(history.filter((p) => !caughtSources.has(p.payment_id)), mandate);

  const total = { n: history.length, cents: history.reduce((sum, p) => sum + parseAmount(p.amount), 0) };
  const caughtCents = [...caught].reduce((sum, id) => sum + centsOf.get(id)!, 0);
  const pile = (n: number, value: number): Pile => ({
    payments: n,
    share_of_payments: share(n, total.n),
    value: formatAmount(value),
    share_of_value: share(value, total.cents),
  });
  const sumOf = (outcome: string) => rows.filter((r) => r.outcome === outcome).reduce((sum, r) => sum + parseAmount(r.payment.amount), 0);

  const tradeOff: TradeOff = {
    agent_pays_alone: pile(summary.automatic.count, sumOf("automatic")),
    person_signs: pile(summary.needs_person.count + caught.size, sumOf("needs_person") + caughtCents),
    outside_the_mandate: pile(summary.outside.count, sumOf("outside")),
    sent_to_a_person_by_condition: byCondition,
    months_in_which_the_monthly_total_ran_out: summary.months_exhausted,
  };
  return { trade_off: tradeOff, paid_alone_source_ids: new Set(rows.filter((r) => r.outcome === "automatic").map((r) => r.payment.payment_id)) };
}
