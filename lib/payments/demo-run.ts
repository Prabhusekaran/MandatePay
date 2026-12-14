import invoicesFile from "../../data/invoices.json";
import mandateFile from "../../data/mandate.json";
import { PaymentService } from "./payment-service";
import type { Decision, Invoice, LedgerEntry, Mandate } from "./types";

export const demoMandate = mandateFile as Mandate;
export const demoInvoices = invoicesFile.invoices as Invoice[];

export type DemoRunResult = {
  mandate: Mandate;
  rows: { invoice: Invoice; decision: Decision }[];
  ledger: LedgerEntry[];
  total_posted: string;
  remaining_under_mandate: string;
};

/**
 * Build step 2 run: the five invoices are submitted in order, with no AI in front.
 * Each proposal is made on the invoice's own date, on the demo calendar (January 2027).
 */
export function runDemo(): DemoRunResult {
  const service = new PaymentService(demoMandate, demoInvoices);
  const rows = demoInvoices.map((invoice) => ({
    invoice,
    decision: service.submit({
      agent_id: demoMandate.granted_to.agent_id,
      invoice_id: invoice.invoice_id,
      on_date: invoice.invoice_date,
    }),
  }));
  return {
    mandate: service.mandate(),
    rows,
    ledger: service.ledgerEntries(),
    total_posted: service.totalPosted(),
    remaining_under_mandate: service.remainingUnderMandate(),
  };
}
