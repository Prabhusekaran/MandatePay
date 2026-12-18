import { formatAmount, parseAmount } from "../payments/money";
import type { ReplayRow } from "./replay";

export type MonthView = {
  month: string;
  automatic: { count: number; value: string };
  needs_person: { count: number; value: string };
  outside: { count: number; value: string };
  /** Payments the monthly total stopped, and the first day it did so. Null if it never did. */
  stopped_by_monthly_total: { count: number; value: string; first_day: string } | null;
};

/** Breaks a replay down by calendar month, so one can see when the monthly total ran out. */
export function monthlyView(rows: ReplayRow[]): MonthView[] {
  const months = new Map<string, { a: [number, number]; p: [number, number]; o: [number, number]; s: [number, number]; day: string }>();
  for (const row of rows) {
    const month = row.payment.date.slice(0, 7);
    const m = months.get(month) ?? { a: [0, 0], p: [0, 0], o: [0, 0], s: [0, 0], day: "" };
    const cents = parseAmount(row.payment.amount);
    const bucket = row.outcome === "automatic" ? m.a : row.outcome === "needs_person" ? m.p : m.o;
    bucket[0] += 1;
    bucket[1] += cents;
    if (row.outcome === "outside" && row.rule === "monthly_total") {
      m.s[0] += 1;
      m.s[1] += cents;
      if (m.day === "" || row.payment.date < m.day) m.day = row.payment.date;
    }
    months.set(month, m);
  }
  return [...months.entries()]
    .sort((x, y) => x[0].localeCompare(y[0]))
    .map(([month, m]) => ({
      month,
      automatic: { count: m.a[0], value: formatAmount(m.a[1]) },
      needs_person: { count: m.p[0], value: formatAmount(m.p[1]) },
      outside: { count: m.o[0], value: formatAmount(m.o[1]) },
      stopped_by_monthly_total: m.s[0] === 0 ? null : { count: m.s[0], value: formatAmount(m.s[1]), first_day: m.day },
    }));
}
