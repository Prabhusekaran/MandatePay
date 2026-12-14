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
  /**
   * A separate example, not part of the demo run: what happens to invoice 5 when
   * the human approver approves it while the mandate is still in force.
   */
  normal_case: {
    approval: ApprovalRecord;
    ledger_after: LedgerEntry[];
    total_posted_after: string;
    remaining_after: string;
  };
  /** How the demo run ends: the agent is switched off first, then an approval arrives. */
  ending: {
    held_before: string[];
    revocation: MandateEvent;
    approval: ApprovalRecord;
    mandate_status_after: Mandate["status"];
    ledger_after: LedgerEntry[];
    total_posted_after: string;
  };
};

/** The five invoices submitted in order, each on its own date on the demo calendar. */
function submitAll(service: PaymentService) {
  const agent = service.forAgent();
  return demoInvoices.map((invoice) => ({
    invoice,
    decision: agent.submit({
      agent_id: demoMandate.granted_to.agent_id,
      invoice_id: invoice.invoice_id,
      on_date: invoice.invoice_date,
    }),
  }));
}

/**
 * The demo run with no AI in front.
 *
 * Part 1 (build step 2): the five invoices are submitted in order. Each proposal
 * is made on the invoice's own date, on the demo calendar (January 2027).
 *
 * Part 2, the ending (build step 3): while invoice 5 waits for approval, the human
 * approver switches the agent off (revokes the mandate). An approval for invoice 5
 * that arrives afterwards is refused.
 */
export function runDemo(): DemoRunResult {
  const service = new PaymentService(demoMandate, demoInvoices);
  const approver_id = demoMandate.human_approver.approver_id;
  const rows = submitAll(service);
  const afterRun = {
    mandate: service.mandate(),
    ledger: service.ledgerEntries(),
    total_posted: service.totalPosted(),
    remaining_under_mandate: service.remainingUnderMandate(),
  };

  const held_before = service.heldInvoiceIds();
  const revocation = service.revoke({ approver_id, at: REVOKED_AT });
  const approval = service.approve({ approver_id, invoice_id: "INV-005", decided_at: APPROVAL_TRIED_AT });

  // The separate example runs on its own copy, so it cannot touch the demo run.
  const example = new PaymentService(demoMandate, demoInvoices);
  submitAll(example);
  const exampleApproval = example.approve({ approver_id, invoice_id: "INV-005", decided_at: APPROVAL_TRIED_AT });

  return {
    ...afterRun,
    rows,
    normal_case: {
      approval: exampleApproval,
      ledger_after: example.ledgerEntries(),
      total_posted_after: example.totalPosted(),
      remaining_after: example.remainingUnderMandate(),
    },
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
