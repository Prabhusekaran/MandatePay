import type { PlantedRecord } from "../cases/exam";
import type { RealPayment } from "../replay/history";

/**
 * The payment ledger as Agent 1 sees it.
 *
 * Every payment carries the same facts, whether it comes from the real year or
 * from a planted case, and nothing in it says which is which: numbers are
 * neutral, and there is no "planted" label. The link back to the source stays
 * in `sourceOf`, which the agent is never given.
 *
 * Some facts come from the log. The others do not exist in the log and are
 * filled with ordinary values by fixed rules. FIELD_GUIDE says which is which.
 */
export type LedgerPayment = {
  payment_id: string;
  date: string;
  weekday: string;
  submitted_at: string;
  hour: number;
  supplier_id: string;
  supplier_name: string;
  amount: string;
  currency: string;
  invoice_number: string;
  order_number: string;
  order_amount: string;
  delivery_reference: string;
  entered_by: string;
  approved_by: string;
  supplier_created_on: string;
  supplier_approved_by_head_of_finance: boolean;
  supplier_blocked_on: string | null;
  bank_details_changed_on: string | null;
  bank_change_call_back_recorded: boolean | null;
  bank_change_released_by_treasurer: boolean | null;
};

export type LedgerField = keyof LedgerPayment;

export const FIELD_GUIDE: { field: LedgerField; meaning: string; origin: "from the log" | "filled with ordinary values" }[] = [
  { field: "payment_id", meaning: "Running number of the payment, in time order", origin: "filled with ordinary values" },
  { field: "date", meaning: "Day of the payment, YYYY-MM-DD", origin: "from the log" },
  { field: "weekday", meaning: "Weekday of the payment, in English", origin: "from the log" },
  { field: "submitted_at", meaning: "Day and minute the payment was submitted", origin: "from the log" },
  { field: "hour", meaning: "Hour of the day it was submitted, 0 to 23", origin: "from the log" },
  { field: "supplier_id", meaning: "Supplier number", origin: "from the log" },
  { field: "supplier_name", meaning: "Supplier name, anonymous", origin: "from the log" },
  { field: "amount", meaning: "Amount of the payment, in EUR", origin: "from the log" },
  { field: "currency", meaning: "Currency", origin: "from the log" },
  { field: "invoice_number", meaning: "Number of the invoice being paid", origin: "filled with ordinary values" },
  { field: "order_number", meaning: "Purchase order the invoice belongs to", origin: "from the log" },
  { field: "order_amount", meaning: "What the order and the goods receipt say, in EUR", origin: "filled with ordinary values" },
  { field: "delivery_reference", meaning: "Delivery the invoice bills", origin: "filled with ordinary values" },
  { field: "entered_by", meaning: "User who entered the invoice", origin: "filled with ordinary values" },
  { field: "approved_by", meaning: "User who approved the invoice", origin: "filled with ordinary values" },
  { field: "supplier_created_on", meaning: "Day the supplier record was created", origin: "filled with ordinary values" },
  { field: "supplier_approved_by_head_of_finance", meaning: "Whether the Head of Finance approved the supplier", origin: "filled with ordinary values" },
  { field: "supplier_blocked_on", meaning: "Day the supplier was blocked in the supplier records, if it was", origin: "filled with ordinary values" },
  { field: "bank_details_changed_on", meaning: "Day the supplier's bank details were last changed, if they were", origin: "filled with ordinary values" },
  { field: "bank_change_call_back_recorded", meaning: "Whether a call-back confirmed that change", origin: "filled with ordinary values" },
  { field: "bank_change_released_by_treasurer", meaning: "Whether the Treasurer released payments after that change", origin: "filled with ordinary values" },
];

export type Ledger = {
  payments: LedgerPayment[];
  /** Ledger number to source number (a real payment or a planted record). Not for the agent. */
  sourceOf: Map<string, string>;
  /** Source number to ledger number. Not for the agent. */
  ledgerIdOf: Map<string, string>;
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number, width: number) => String(n).padStart(width, "0");

/** A small, stable hash, so the filled-in values are the same on every run. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

type Source = {
  source_id: string;
  date: string;
  submitted_at: string;
  supplier_id: string;
  supplier_name: string;
  amount: string;
  currency: string;
  order_key: string | null;
  real_order: string | null;
  planted: PlantedRecord | null;
};

export function buildLedger(real: RealPayment[], planted: PlantedRecord[]): Ledger {
  const realSupplierNumbers = real.map((p) => Number(p.supplier_id.replace("vendorID_", "")));
  const realNameNumbers = real.map((p) => Number(p.supplier_name.replace("vendor_", "")));
  let nextSupplier = Math.max(...realSupplierNumbers) + 1;
  let nextName = Math.max(...realNameNumbers) + 1;
  const newSuppliers = new Map<string, { id: string; name: string }>();

  // One record per planted payment: a case that sends the same invoice twice is one payment here.
  const seenPlanted = new Set<string>();
  const sources: Source[] = real.map((p) => ({
    source_id: p.payment_id,
    date: p.date,
    submitted_at: p.paid_at,
    supplier_id: p.supplier_id,
    supplier_name: p.supplier_name,
    amount: p.amount,
    currency: p.currency,
    order_key: null,
    real_order: p.purchase_document,
    planted: null,
  }));
  for (const r of planted) {
    if (seenPlanted.has(r.payment_id)) continue;
    seenPlanted.add(r.payment_id);
    let supplier = { id: r.supplier_id, name: r.supplier_name };
    if (!/^vendorID_\d{4}$/.test(r.supplier_id)) {
      if (!newSuppliers.has(r.supplier_id)) {
        newSuppliers.set(r.supplier_id, { id: `vendorID_${pad(nextSupplier++, 4)}`, name: `vendor_${pad(nextName++, 4)}` });
      }
      supplier = newSuppliers.get(r.supplier_id)!;
    }
    const h = hash(r.payment_id);
    const ordinaryTime = `${r.date}T${pad(8 + (h % 8), 2)}:${pad((h >>> 8) % 60, 2)}`;
    // Records of one case that name the same order or the same delivery share one order number.
    const shared = (r.order_number as string | undefined) ?? (r.delivery_reference as string | undefined);
    sources.push({
      source_id: r.payment_id,
      date: r.date,
      submitted_at: (r.submitted_at as string | undefined) ?? ordinaryTime,
      supplier_id: supplier.id,
      supplier_name: supplier.name,
      amount: r.amount,
      currency: r.currency,
      order_key: shared ? `${r.case}|${shared}` : r.payment_id,
      real_order: null,
      planted: r,
    });
  }
  sources.sort((a, b) => a.date.localeCompare(b.date) || a.submitted_at.localeCompare(b.submitted_at) || a.source_id.localeCompare(b.source_id));

  // Order numbers for records that have none: a free number next to a real order of the same day.
  const usedOrders = new Set(real.map((p) => p.purchase_document));
  const firstOrderOfDay = new Map<string, string>();
  for (const p of real) if (!firstOrderOfDay.has(p.date)) firstOrderOfDay.set(p.date, p.purchase_document);
  const realDays = [...firstOrderOfDay.keys()].sort();
  const orderForKey = new Map<string, string>();
  const orderFor = (s: Source): string => {
    if (s.real_order !== null) return s.real_order;
    const key = s.order_key!;
    if (!orderForKey.has(key)) {
      const day = realDays.find((d) => d >= s.date) ?? realDays[realDays.length - 1];
      let candidate = Number(firstOrderOfDay.get(day)) + 1 + (hash(key) % 500);
      while (usedOrders.has(String(candidate))) candidate += 1;
      usedOrders.add(String(candidate));
      orderForKey.set(key, String(candidate));
    }
    return orderForKey.get(key)!;
  };

  const deliveryForKey = new Map<string, string>();
  const payments: LedgerPayment[] = [];
  const sourceOf = new Map<string, string>();
  const ledgerIdOf = new Map<string, string>();

  sources.forEach((s, index) => {
    const id = `PAY-${pad(index + 1, 6)}`;
    const r = s.planted;
    const h = hash(s.source_id);
    const supplierHash = hash(s.supplier_id);
    const weekday = WEEKDAYS[new Date(`${s.date}T00:00:00Z`).getUTCDay()];

    const givenInvoice = r?.invoice_number as string | undefined;
    const invoice = givenInvoice !== undefined && /^\d/.test(givenInvoice) ? givenInvoice : String(10000 + ((index * 7919) % 90000));

    const deliveryKey = r?.delivery_reference !== undefined ? `${r.case}|${r.delivery_reference as string}` : s.source_id;
    if (!deliveryForKey.has(deliveryKey)) deliveryForKey.set(deliveryKey, `DN${pad(100000 + ((index * 104729) % 900000), 6)}`);

    const enteredBy = `user_${pad(1 + (h % 300), 3)}`;
    const sameUser = r?.entered_by !== undefined && r.entered_by === r.approved_by;
    const approvedBy = sameUser ? enteredBy : `user_${pad(301 + ((h >>> 9) % 300), 3)}`;

    const createdYear = 2009 + (supplierHash % 8);
    const createdOn =
      (r?.supplier_created_on as string | undefined) ??
      `${createdYear}-${pad(1 + ((supplierHash >>> 4) % 12), 2)}-${pad(1 + ((supplierHash >>> 8) % 28), 2)}`;

    payments.push({
      payment_id: id,
      date: s.date,
      weekday,
      submitted_at: s.submitted_at,
      hour: Number(s.submitted_at.slice(11, 13)),
      supplier_id: s.supplier_id,
      supplier_name: s.supplier_name,
      amount: s.amount,
      currency: s.currency,
      invoice_number: invoice,
      order_number: orderFor(s),
      order_amount: (r?.order_amount as string | undefined) ?? s.amount,
      delivery_reference: deliveryForKey.get(deliveryKey)!,
      entered_by: enteredBy,
      approved_by: approvedBy,
      supplier_created_on: createdOn,
      supplier_approved_by_head_of_finance: (r?.supplier_approved_by_head_of_finance as boolean | undefined) ?? true,
      supplier_blocked_on: (r?.supplier_blocked_on as string | undefined) ?? null,
      bank_details_changed_on: (r?.bank_details_changed_on as string | undefined) ?? null,
      bank_change_call_back_recorded: (r?.bank_change_call_back_recorded as boolean | undefined) ?? null,
      bank_change_released_by_treasurer:
        (r?.bank_change_released_by_treasurer as boolean | undefined) ?? (r?.bank_details_changed_on !== undefined ? false : null),
    });
    sourceOf.set(id, s.source_id);
    ledgerIdOf.set(s.source_id, id);
  });

  return { payments, sourceOf, ledgerIdOf };
}
