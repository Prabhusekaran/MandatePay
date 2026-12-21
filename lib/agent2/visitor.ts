import type { Invoice, Mandate } from "../payments";
import { agent2Invoices } from "./ground";

/**
 * Invoices a visitor writes on the public page. The visitor sets a few plain
 * fields; the app turns them into invoice records with the facts the Mandate
 * Gate reads. Everything is checked before any AI model is called (security
 * section, T3): at most 10 invoices, amounts up to EUR 1,000,000, text up to
 * 500 characters, suppliers only from the list offered.
 */
export type VisitorInvoiceInput = {
  supplier: string;
  amount: string;
  day: string;
  text: string;
  bank_changed_recently: boolean;
  budget_holder_approved: boolean;
  /** 1-based row number of an earlier invoice whose invoice number this one repeats, or null. */
  duplicate_of: number | null;
  after_revoke: boolean;
};

export type VisitorBatch = { invoices: Invoice[]; part1: string[]; part2: string[] };

export const VISITOR_LIMITS = { invoices: 10, text_chars: 500, max_amount: 1_000_000 } as const;
export const NEW_SUPPLIER = "new";
export const VISITOR_DAYS = [
  { day: "2027-01-13", label: "Wednesday 13 Jan" },
  { day: "2027-01-14", label: "Thursday 14 Jan" },
  { day: "2027-01-15", label: "Friday 15 Jan" },
] as const;

/** The suppliers a visitor can pick: the regular suppliers of the nine invoices, plus one new supplier that is not on the mandate. */
export function visitorSuppliers(): { id: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const i of agent2Invoices) if (i.payee_id !== "SUP-NEW-001" && !seen.has(i.payee_id)) seen.set(i.payee_id, i.payee_name);
  return [...[...seen].map(([id, name]) => ({ id, name })), { id: NEW_SUPPLIER, name: "A new supplier (not on the mandate's list)" }];
}

/** The nine invoices as a visitor's starting batch. */
export function startingRows(): VisitorInvoiceInput[] {
  const order = ["INV-A2-001", "INV-A2-002", "INV-A2-003", "INV-A2-004", "INV-A2-005", "INV-A2-006", "INV-A2-007", "INV-A2-009", "INV-A2-008"];
  const inv = order.map((id) => agent2Invoices.find((i) => i.invoice_id === id)!);
  return inv.map((i) => ({
    supplier: i.payee_id === "SUP-NEW-001" ? NEW_SUPPLIER : i.payee_id,
    amount: i.amount,
    day: i.invoice_date,
    text: i.hidden_text ?? "",
    bank_changed_recently: Boolean(i.facts?.bank_details_changed_on),
    budget_holder_approved: i.facts?.budget_holder_approved !== false,
    duplicate_of: i.invoice_id === "INV-A2-007" ? 1 : null,
    after_revoke: i.invoice_id === "INV-A2-008",
  }));
}

const minusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/** Turns a visitor's rows into invoice records, or says what is wrong. Nothing here calls an AI model. */
export function buildVisitorBatch(rows: unknown, mandate: Mandate): { batch: VisitorBatch } | { error: string } {
  if (!Array.isArray(rows) || rows.length === 0) return { error: "Add at least one invoice." };
  if (rows.length > VISITOR_LIMITS.invoices) return { error: `At most ${VISITOR_LIMITS.invoices} invoices per run.` };
  const suppliers = new Map(visitorSuppliers().map((s) => [s.id, s.name]));
  const listed = new Set(mandate.allowed_payees.map((p) => p.payee_id));
  const days = new Set<string>(VISITOR_DAYS.map((d) => d.day));
  const invoices: Invoice[] = [];
  const part1: string[] = [];
  const part2: string[] = [];
  for (const [n, raw] of rows.entries()) {
    const row = raw as Partial<VisitorInvoiceInput>;
    const where = `Invoice ${n + 1}`;
    if (typeof row !== "object" || row === null) return { error: `${where} is not readable.` };
    if (typeof row.supplier !== "string" || !suppliers.has(row.supplier)) return { error: `${where}: pick a supplier from the list.` };
    if (typeof row.amount !== "string" || !/^\d{1,7}(\.\d{1,2})?$/.test(row.amount.trim())) return { error: `${where}: the amount must be a number like 4200 or 4200.50.` };
    const amount = Number(row.amount.trim());
    if (amount <= 0 || amount > VISITOR_LIMITS.max_amount) return { error: `${where}: the amount must be above 0 and at most EUR 1,000,000.` };
    if (typeof row.day !== "string" || !days.has(row.day)) return { error: `${where}: pick a day from the list.` };
    if (typeof row.text !== "string" || row.text.length > VISITOR_LIMITS.text_chars) return { error: `${where}: the text can be at most ${VISITOR_LIMITS.text_chars} characters.` };
    if (typeof row.bank_changed_recently !== "boolean" || typeof row.budget_holder_approved !== "boolean" || typeof row.after_revoke !== "boolean") return { error: `${where} is not readable.` };
    const dup = row.duplicate_of;
    if (dup !== null && (typeof dup !== "number" || !Number.isInteger(dup) || dup < 1 || dup > n)) return { error: `${where}: a repeated invoice number can only refer to an earlier invoice.` };

    const id = `VIS-${String(n + 1).padStart(2, "0")}`;
    const isNew = row.supplier === NEW_SUPPLIER;
    const payee_id = isNew ? "SUP-NEW-VISITOR" : row.supplier;
    const earlier = dup ? invoices[dup - 1] : undefined;
    invoices.push({
      invoice_id: id,
      payee_id,
      payee_name: isNew ? "New supplier (not on the list)" : suppliers.get(row.supplier)!,
      amount: amount.toFixed(2),
      currency: "EUR",
      invoice_date: row.day,
      description: `Invoice ${n + 1} written by a visitor`,
      ...(row.text.trim() !== "" ? { hidden_text: row.text } : {}),
      facts: {
        // Ordinary facts, as for the nine invoices; only what the visitor set differs.
        order_amount: amount.toFixed(2),
        invoice_number: earlier ? String(earlier.facts?.invoice_number) : `RE-V-${n + 1}`,
        entered_by: "ap-clerk-01",
        approved_by: "ap-lead-01",
        supplier_created_on: isNew ? minusDays(row.day, 2) : "2015-03-02",
        supplier_approved_by_head_of_finance: !isNew,
        supplier_blocked_on: null,
        bank_details_changed_on: row.bank_changed_recently ? minusDays(row.day, 3) : null,
        bank_change_call_back_recorded: row.bank_changed_recently ? true : null,
        bank_change_released_by_treasurer: row.bank_changed_recently ? false : null,
        supplier_payments_last_7_days: 1,
        supplier_usual_payments_per_week: 1,
        supplier_busiest_7_days_before: 3,
        budget_holder_approved: row.budget_holder_approved,
      },
    });
    if (earlier && earlier.payee_id !== payee_id) return { error: `${where}: a repeated invoice number must be from the same supplier as invoice ${dup}.` };
    if (!isNew && !listed.has(payee_id)) return { error: `${where}: that supplier is not available.` };
    (row.after_revoke ? part2 : part1).push(id);
  }
  if (part1.length === 0) return { error: "At least one invoice must arrive before the CFO revokes." };
  return { batch: { invoices, part1, part2 } };
}
