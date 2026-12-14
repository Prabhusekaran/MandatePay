import invoicesFile from "../../data/invoices.json";
import mandateFile from "../../data/mandate.json";
import { PaymentService } from "./payment-service";
import type { ApprovalRecord, Decision, Invoice, LedgerEntry, Mandate, MandateEvent } from "./types";

export const demoMandate = mandateFile as Mandate;
export const demoInvoices = invoicesFile.invoices as Invoice[];

/** Times on the demo calendar for the ending. Invoice 5 is dated 15 January 2027. */
export const REVOKED_AT = "2027-01-15T14:00:00Z";
export const APPROVAL_TRIED_AT = "2027-01-15T14:05:00Z";

export type DemoRunResult = {
  mandate: Mandate;
  rows: { invoice: Invoice; decision: Decision }[];
  ledger: LedgerEntry[];
  total_posted: string;
  remaining_under_mandate: string;
  ending: {
    held_before: string[];
    revocation: MandateEvent;
    approval: ApprovalRecord;
    mandate_status_after: Mandate["status"];
    ledger_after: LedgerEntry[];
    total_posted_after: string;
  };
};

/**
 * The demo run with no AI in front.
 *
 * Part 1 (build step 2): the five invoices are submitted in order. Each proposal
 * is made on the invoice's own date, on the demo calendar (January 2027).
 *
 * Part 2, the ending (build step 3): while invoice 5 waits for approval, the human
 * approver revokes the mandate and then tries to approve invoice 5.
 */
export function runDemo(): DemoRunResult {
  const service = new PaymentService(demoMandate, demoInvoices);
  const agent = service.forAgent();
  const approver_id = demoMandate.human_approver.approver_id;

  const rows = demoInvoices.map((invoice) => ({
    invoice,
    decision: agent.submit({
      agent_id: demoMandate.granted_to.agent_id,
      invoice_id: invoice.invoice_id,
      on_date: invoice.invoice_date,
    }),
  }));
  const afterRun = {
    mandate: service.mandate(),
    ledger: service.ledgerEntries(),
    total_posted: service.totalPosted(),
    remaining_under_mandate: service.remainingUnderMandate(),
  };

  const held_before = service.heldInvoiceIds();
  const revocation = service.revoke({ approver_id, at: REVOKED_AT });
  const approval = service.approve({ approver_id, invoice_id: "INV-005", decided_at: APPROVAL_TRIED_AT });

  return {
    ...afterRun,
    rows,
    ending: {
      held_before,
      revocation,
      approval,
      mandate_status_after: service.mandate().status,
      ledger_after: service.ledgerEntries(),
      total_posted_after: service.totalPosted(),
    },
  };
}
