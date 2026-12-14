import { formatAmount, parseAmount } from "./money";
import type { LedgerEntry } from "./types";

/**
 * The simulated euro ledger for the one demo account. No real money.
 *
 * This class is used by the payment service only. It is not exported from
 * lib/payments/index.ts, so the agent and the screen cannot reach post().
 * They only ever see copies of the entries.
 */
export class DemoLedger {
  readonly account_id: string;
  readonly currency: string;
  #entries: LedgerEntry[] = [];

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
    parseAmount(entry.amount);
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
    return this.#entries.some((e) => e.invoice_id === invoice_id);
  }

  totalPostedCents(): number {
    return this.#entries.reduce((sum, e) => sum + parseAmount(e.amount), 0);
  }

  totalPosted(): string {
    return formatAmount(this.totalPostedCents());
  }

  /** Copies of the entries. Changing them does not change the ledger. */
  entries(): LedgerEntry[] {
    return this.#entries.map((e) => ({ ...e }));
  }
}
