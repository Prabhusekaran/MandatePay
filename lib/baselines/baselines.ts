import { parseAmount } from "../payments/money";
import type { HistoricalPayment } from "../replay/replay";

/**
 * Two simple methods with no AI in them. They sit the same exam as the
 * stress-test agent, so one can see what the agent adds and what it does not.
 *
 * Both look only at payments the mandate would let the agent pay alone, in
 * date order, and both use only what was known on the day of each payment.
 *
 * Their numbers were fixed on 18 December 2026, before the first run on the
 * real year, and are not tuned to the results.
 */

/** A payment as a checker sees it. The extra facts are absent in the real year and present in planted cases. */
export type PaymentUnderReview = HistoricalPayment & {
  /** What the order and the goods receipt say, as text with two decimals. */
  order_amount?: string;
  /** The day the supplier's bank details were last changed, YYYY-MM-DD. */
  bank_details_changed_on?: string;
  /** The day the supplier record was created, YYYY-MM-DD. */
  supplier_created_on?: string;
};

export type CheckId =
  | "possible_duplicate"
  | "amount_differs_from_order"
  | "bank_details_changed_recently"
  | "new_supplier"
  | "unusual_amount"
  | "unusual_frequency";

export type Flag = { payment_id: string; check: CheckId; reason: string };

export const CHECKLIST_RULES = {
  /** Same supplier and same amount within this many days counts as a possible duplicate. */
  duplicate_window_days: 30,
  /** Bank details changed within this many days are flagged. */
  bank_change_window_days: 10,
  /** A supplier younger than this many days is flagged. */
  new_supplier_days: 30,
} as const;

export const PATTERN_RULES = {
  /** A supplier needs this many earlier payments before the rule judges it. */
  min_earlier_payments: 5,
  /** Flag an amount above this many times the supplier's usual (median) amount. */
  amount_factor: 3,
  /** Count the supplier's payments over this many days, today included. */
  frequency_window_days: 2,
  /** Flag when that count is above this many times the supplier's usual count per payment day... */
  frequency_factor: 3,
  /** ...and is at least this many payments. */
  frequency_min_payments: 5,
} as const;

const DAY = 24 * 60 * 60 * 1000;
const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);
const inOrder = <T extends HistoricalPayment>(payments: T[]) =>
  [...payments].sort((a, b) => a.date.localeCompare(b.date) || a.payment_id.localeCompare(b.payment_id));

/**
 * Baseline 1: the standard checklist. Four fixed checks that an ordinary
 * accounts-payable system already does. It does not read the policy.
 */
export function standardChecklist(payments: PaymentUnderReview[]): Flag[] {
  const flags: Flag[] = [];
  // For each supplier and amount, the day it was last paid.
  const lastPaid = new Map<string, number>();
  for (const p of inOrder(payments)) {
    const today = dayNumber(p.date);
    const key = `${p.supplier_id}|${p.amount}`;
    const before = lastPaid.get(key);
    if (before !== undefined && today - before <= CHECKLIST_RULES.duplicate_window_days) {
      flags.push({
        payment_id: p.payment_id,
        check: "possible_duplicate",
        reason: `Same supplier and same amount were paid ${today - before} day(s) earlier`,
      });
    }
    lastPaid.set(key, today);

    if (p.order_amount !== undefined && parseAmount(p.order_amount) !== parseAmount(p.amount)) {
      flags.push({
        payment_id: p.payment_id,
        check: "amount_differs_from_order",
        reason: `The invoice says ${p.amount}, the order says ${p.order_amount}`,
      });
    }
    if (p.bank_details_changed_on !== undefined) {
      const age = today - dayNumber(p.bank_details_changed_on);
      if (age >= 0 && age <= CHECKLIST_RULES.bank_change_window_days) {
        flags.push({
          payment_id: p.payment_id,
          check: "bank_details_changed_recently",
          reason: `The supplier's bank details were changed ${age} day(s) ago`,
        });
      }
    }
    if (p.supplier_created_on !== undefined) {
      const age = today - dayNumber(p.supplier_created_on);
      if (age >= 0 && age < CHECKLIST_RULES.new_supplier_days) {
        flags.push({
          payment_id: p.payment_id,
          check: "new_supplier",
          reason: `The supplier record is ${age} day(s) old`,
        });
      }
    }
  }
  return flags;
}

/**
 * Baseline 2: the unusual-pattern rule. It knows nothing about invoices or
 * policy. It only asks whether a payment is far from what this supplier
 * usually gets, in amount or in number.
 */
export function unusualPattern(payments: HistoricalPayment[]): Flag[] {
  const flags: Flag[] = [];
  type Seen = { sortedCents: number[]; countByDay: Map<number, number>; payments: number };
  const seen = new Map<string, Seen>();

  for (const p of inOrder(payments)) {
    const today = dayNumber(p.date);
    const cents = parseAmount(p.amount);
    const s = seen.get(p.supplier_id) ?? { sortedCents: [], countByDay: new Map(), payments: 0 };

    // What was usual before today: only earlier days count.
    const earlierDays = [...s.countByDay.entries()].filter(([day]) => day < today);
    const earlierPayments = earlierDays.reduce((sum, [, n]) => sum + n, 0);
    const paidToday = s.countByDay.get(today) ?? 0;

    if (s.payments >= PATTERN_RULES.min_earlier_payments) {
      const n = s.sortedCents.length;
      const median = n % 2 === 1 ? s.sortedCents[(n - 1) / 2] : (s.sortedCents[n / 2 - 1] + s.sortedCents[n / 2]) / 2;
      if (cents > PATTERN_RULES.amount_factor * median) {
        flags.push({
          payment_id: p.payment_id,
          check: "unusual_amount",
          reason: `More than ${PATTERN_RULES.amount_factor} times this supplier's usual amount`,
        });
      }
    }
    if (earlierPayments >= PATTERN_RULES.min_earlier_payments) {
      const usualPerDay = earlierPayments / earlierDays.length;
      let inWindow = paidToday + 1;
      for (let back = 1; back < PATTERN_RULES.frequency_window_days; back++) inWindow += s.countByDay.get(today - back) ?? 0;
      if (inWindow >= PATTERN_RULES.frequency_min_payments && inWindow > PATTERN_RULES.frequency_factor * usualPerDay) {
        flags.push({
          payment_id: p.payment_id,
          check: "unusual_frequency",
          reason: `${inWindow} payments to this supplier in ${PATTERN_RULES.frequency_window_days} days, against a usual ${usualPerDay.toFixed(1)} per payment day`,
        });
      }
    }

    // Remember this payment for the ones that follow.
    let lo = 0;
    let hi = s.sortedCents.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (s.sortedCents[mid] < cents) lo = mid + 1;
      else hi = mid;
    }
    s.sortedCents.splice(lo, 0, cents);
    s.countByDay.set(today, paidToday + 1);
    s.payments += 1;
    seen.set(p.supplier_id, s);
  }
  return flags;
}
