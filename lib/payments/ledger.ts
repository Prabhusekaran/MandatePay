import { formatAmount, parseAmount } from "./money";
import type { LedgerEntry } from "./types";

/**
 * The simulated euro ledger for the one demo account. No real money.
 *
 * This class is used by the Mandate Gate only. It is not exported from
 * lib/payments/index.ts, so the agent and the screen cannot reach post().
 * They only ever see copies of the entries.
 */
export class DemoLedger {
  readonly account_id: string;
  readonly currency: string;
  #entries: LedgerEntry[] = [];
  // Kept alongside the entries so that a year of payments can be replayed quickly.
  #invoiceIds = new Set<string>();
  #totalCents = 0;

  constructor(account_id: string, currency: string) {
    this.account_id = account_id;
    this.currency = currency;
  }

  post(entry: Omit<LedgerEntry, "entry_no" | "account_id" | "label">): LedgerEntry {
    if (entry.currency !== this.currency) {
      throw new Error(`The demo ledger only holds ${this.currency}.`);
    }
    if (this.hasInvoice(entry.invoice_id)) {
      throw new Error(`Invoice ${entry.invoice_id} is already posted.`);
    }
    const cents = parseAmount(entry.amount);
    this.#invoiceIds.add(entry.invoice_id);
    this.#totalCents += cents;
    const posted: LedgerEntry = {
      entry_no: this.#entries.length + 1,
      account_id: this.account_id,
      ...entry,
      label: "Posted to demo ledger",
    };
    this.#entries.push(posted);
    return { ...posted };
  }

  hasInvoice(invoice_id: string): boolean {
    return this.#invoiceIds.has(invoice_id);
  }

  totalPostedCents(): number {
    return this.#totalCents;
  }


  totalPosted(): string {
    return formatAmount(this.totalPostedCents());
  }

  /** Copies of the entries. Changing them does not change the ledger. */
  entries(): LedgerEntry[] {
    return this.#entries.map((e) => ({ ...e }));
  }
}
