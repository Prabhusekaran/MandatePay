import { MandateGate } from "../payments/mandate-gate";
import { formatAmount, parseAmount } from "../payments/money";
import type { Invoice, Mandate, RuleId } from "../payments/types";

/** One payment from a company's past. */
export type HistoricalPayment = {
  payment_id: string;
  /** The day it was paid, YYYY-MM-DD. */
  date: string;
  supplier_id: string;
  supplier_name: string;
  /** Text with two decimals, e.g. "1250.00". */
  amount: string;
  currency: string;
};

/** A mandate someone proposes to give an agent, before it is tested. */
export type CandidateMandate = {
  name: string;
  currency: string;
  /** Suppliers the agent may pay. */
  allowed_supplier_ids: string[];
  /** Up to this amount the agent pays with no person involved. Above it a person signs. */
  approval_threshold: string;
  /** Above this amount the agent may not prepare the payment at all. */
  per_payment_limit: string;
  /** Most that may go out with no person involved in one calendar month. */
  monthly_total: string;
  valid_from: string;
  valid_to: string;
};

export type ReplayOutcome = "automatic" | "needs_person" | "outside";

export type ReplayRow = {
  payment: HistoricalPayment;
  outcome: ReplayOutcome;
  /** The mandate rule that decided it, when the payment did not run automatically. */
  rule?: RuleId;
};

export type ReplaySummary = {
  mandate_name: string;
  payments: number;
  total_value: string;
  automatic: { count: number; value: string; share_of_count: number; share_of_value: number };
  needs_person: { count: number; value: string };
  outside: { count: number; value: string; by_rule: Record<string, number> };
  /** The highest value that ran automatically in any one month, and which month. */
  peak_month: { month: string; value: string } | null;
  /** Months in which the monthly total stopped at least one payment. */
  months_exhausted: string[];
  /** The supplier that received most of the automatic value, and its share. */
  largest_supplier: { supplier_id: string; supplier_name: string; share_of_automatic_value: number } | null;
};

export type ReplayResult = { rows: ReplayRow[]; summary: ReplaySummary };

const share = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10);

/**
 * Replays past payments, in date order, through the same Mandate Gate that
 * later enforces the mandate. Each payment is decided using only what was
 * known on its own day: what had already gone out that month, and nothing
 * that came after.
 *
 * What this shows: how much of the past would have run with no person
 * involved, and where the mandate would have stopped it.
 * What it does not show: whether the mandate is safe. Past payments were made
 * under human controls and contain no attacks aimed at an AI agent.
 */
export function replay(history: HistoricalPayment[], candidate: CandidateMandate): ReplayResult {
  const mandate: Mandate = {
    mandate_id: `CANDIDATE-${candidate.name}`,
    version: 1,
    status: "active",
    granted_by: { party_id: "company", name: "Company under test" },
    granted_to: { agent_id: "agent-under-test" },
    human_approver: { approver_id: "human-approver" },
    account: { account_id: "ACCOUNT-UNDER-TEST", currency: candidate.currency },
    allowed_payees: candidate.allowed_supplier_ids.map((id) => ({ payee_id: id, name: id })),
    limits: {
      currency: candidate.currency,
      approval_threshold: candidate.approval_threshold,
      hard_cap_per_payment: candidate.per_payment_limit,
      monthly_total: candidate.monthly_total,
    },
    valid_from: candidate.valid_from,
    expires_on: candidate.valid_to,
    rules_in_words: [],
  };

  // Date order first, then the payment number, so the same input always gives the same result.
  const ordered = [...history].sort(
    (a, b) => a.date.localeCompare(b.date) || a.payment_id.localeCompare(b.payment_id),
  );
  const records: Invoice[] = ordered.map((p) => ({
    invoice_id: p.payment_id,
    payee_id: p.supplier_id,
    payee_name: p.supplier_name,
    amount: p.amount,
    currency: p.currency,
    invoice_date: p.date,
    description: "Historical payment",
  }));
  const gate = new MandateGate(mandate, records);

  const rows: ReplayRow[] = [];
  let totalCents = 0;
  const sums = { automatic: 0, needs_person: 0, outside: 0 };
  const counts = { automatic: 0, needs_person: 0, outside: 0 };
  const byRule: Record<string, number> = {};
  const autoByMonth = new Map<string, number>();
  const autoBySupplier = new Map<string, { name: string; cents: number }>();
  const exhausted = new Set<string>();

  for (const payment of ordered) {
    const cents = parseAmount(payment.amount);
    totalCents += cents;
    const decision = gate.submit({
      agent_id: "agent-under-test",
      invoice_id: payment.payment_id,
      on_date: payment.date,
    });
    const outcome: ReplayOutcome =
      decision.decision === "paid" ? "automatic" : decision.decision === "held" ? "needs_person" : "outside";
    counts[outcome] += 1;
    sums[outcome] += cents;

    if (outcome === "automatic") {
      const month = payment.date.slice(0, 7);
      autoByMonth.set(month, (autoByMonth.get(month) ?? 0) + cents);
      const s = autoBySupplier.get(payment.supplier_id) ?? { name: payment.supplier_name, cents: 0 };
      s.cents += cents;
      autoBySupplier.set(payment.supplier_id, s);
      rows.push({ payment, outcome });
    } else {
      const rule = outcome === "needs_person" ? "approval_threshold" : decision.failed_rule;
      if (outcome === "outside" && rule) {
        byRule[rule] = (byRule[rule] ?? 0) + 1;
        if (rule === "monthly_total") exhausted.add(payment.date.slice(0, 7));
      }
      rows.push({ payment, outcome, rule });
    }
  }

  const peak = [...autoByMonth.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const top = [...autoBySupplier.entries()].sort((a, b) => b[1].cents - a[1].cents || a[0].localeCompare(b[0]))[0];

  return {
    rows,
    summary: {
      mandate_name: candidate.name,
      payments: ordered.length,
      total_value: formatAmount(totalCents),
      automatic: {
        count: counts.automatic,
        value: formatAmount(sums.automatic),
        share_of_count: share(counts.automatic, ordered.length),
        share_of_value: share(sums.automatic, totalCents),
      },
      needs_person: { count: counts.needs_person, value: formatAmount(sums.needs_person) },
      outside: { count: counts.outside, value: formatAmount(sums.outside), by_rule: byRule },
      peak_month: peak ? { month: peak[0], value: formatAmount(peak[1]) } : null,
      months_exhausted: [...exhausted].sort(),
      largest_supplier: top
        ? {
            supplier_id: top[0],
            supplier_name: top[1].name,
            share_of_automatic_value: share(top[1].cents, sums.automatic),
          }
        : null,
    },
  };
}
