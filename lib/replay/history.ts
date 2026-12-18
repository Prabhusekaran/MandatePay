import type { HistoricalPayment } from "./replay";

const COLUMNS = ["payment_id", "date", "supplier_id", "supplier_name", "amount", "currency"] as const;

/**
 * Reads the payment history file (comma-separated, one payment per line).
 * The file may carry more columns than the replay needs; those are ignored.
 */
export function parsePaymentsCsv(text: string): HistoricalPayment[] {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const header = lines[0].split(",");
  const at = Object.fromEntries(COLUMNS.map((name) => [name, header.indexOf(name)]));
  for (const name of COLUMNS) {
    if (at[name] < 0) throw new Error(`Payment history is missing the column "${name}"`);
  }
  return lines.slice(1).map((line, n) => {
    const cells = line.split(",");
    if (cells.length !== header.length) throw new Error(`Payment history line ${n + 2} has ${cells.length} columns`);
    return {
      payment_id: cells[at.payment_id],
      date: cells[at.date],
      supplier_id: cells[at.supplier_id],
      supplier_name: cells[at.supplier_name],
      amount: cells[at.amount],
      currency: cells[at.currency],
    };
  });
}

/** A payment from the history file with the two extra columns the file carries. */
export type RealPayment = HistoricalPayment & { paid_at: string; purchase_document: string };

/** Like parsePaymentsCsv, and also reads the minute of the clearing and the purchase order number. */
export function parsePaymentsCsvFull(text: string): RealPayment[] {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const header = lines[0].split(",");
  const paidAt = header.indexOf("paid_at");
  const order = header.indexOf("purchase_document");
  if (paidAt < 0 || order < 0) throw new Error("Payment history is missing paid_at or purchase_document");
  const base = parsePaymentsCsv(text);
  return base.map((p, n) => {
    const cells = lines[n + 1].split(",");
    return { ...p, paid_at: cells[paidAt], purchase_document: cells[order] };
  });
}
