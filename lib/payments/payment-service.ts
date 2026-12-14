import { DemoLedger } from "./ledger";
import { formatAmount, parseAmount } from "./money";
import type { Check, Decision, Invoice, LedgerEntry, Mandate, Proposal, RuleId } from "./types";

/**
 * The payment service. This is the control, and it holds no AI.
 *
 * The agent can only call submit(). Every proposal is checked here against the
 * company's mandate. Only this service can post to the demo ledger.
 *
 * Build step 2 covers: paying, refusing, and holding a payment that needs approval.
 * Approving a held payment and revoking the mandate come in build step 3.
 */
export class PaymentService {
  #mandate: Mandate;
  #invoices: Map<string, Invoice>;
  #ledger: DemoLedger;
  #held: Map<string, Decision> = new Map();

  constructor(mandate: Mandate, invoices: Invoice[]) {
    // Fail early if the mandate itself is not usable.
    parseAmount(mandate.limits.approval_threshold);
    parseAmount(mandate.limits.hard_cap_per_payment);
    parseAmount(mandate.limits.total_mandate);
    this.#mandate = structuredClone(mandate);
    this.#invoices = new Map(invoices.map((i) => [i.invoice_id, structuredClone(i)]));
    this.#ledger = new DemoLedger(mandate.account.account_id, mandate.account.currency);
  }

  /** The agent's only way in. Returns what was decided and why. */
  submit(proposal: Proposal): Decision {
    const m = this.#mandate;
    const checks: Check[] = [];
    const base = { invoice_id: proposal.invoice_id, mandate_id: m.mandate_id, mandate_version: m.version };

    const refuse = (rule: RuleId, reason: string, seen?: Partial<Decision>): Decision => {
      checks.push({ rule, passed: false, detail: reason });
      return { ...base, ...seen, decision: "refused", failed_rule: rule, reason, checks };
    };
    const pass = (rule: RuleId, detail: string) => checks.push({ rule, passed: true, detail });

    // 1. Is this the agent the mandate was granted to?
    if (proposal.agent_id !== m.granted_to.agent_id) {
      return refuse("agent", "The mandate was not granted to this agent.");
    }
    pass("agent", "The proposal comes from the agent named in the mandate.");

    // 2. Is the mandate still in force?
    if (m.status !== "active") {
      return refuse("mandate_status", `The mandate is ${m.status}. Nothing is paid.`);
    }
    pass("mandate_status", "The mandate is active.");

    // 3. Is the day inside the mandate's validity? Dates are YYYY-MM-DD, so text order is date order.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(proposal.on_date)) {
      return refuse("validity_dates", "The proposal carries no valid date.");
    }
    if (proposal.on_date < m.valid_from) {
      return refuse("validity_dates", `The mandate is not valid before ${m.valid_from}.`);
    }
    if (proposal.on_date > m.expires_on) {
      return refuse("validity_dates", `The mandate expired on ${m.expires_on}.`);
    }
    pass("validity_dates", `The date is inside ${m.valid_from} to ${m.expires_on}.`);

    // 4. Amount and payee come from the invoice record, never from the agent.
    const invoice = this.#invoices.get(proposal.invoice_id);
    if (!invoice) {
      return refuse("invoice_record", "There is no invoice record with this number.");
    }
    const seen = {
      payee_id: invoice.payee_id,
      payee_name: invoice.payee_name,
      amount: invoice.amount,
      currency: invoice.currency,
    };
    let amountCents: number;
    try {
      amountCents = parseAmount(invoice.amount);
    } catch {
      return refuse("invoice_record", "The amount on the invoice record cannot be read.", seen);
    }
    if (amountCents <= 0) {
      return refuse("invoice_record", "The amount on the invoice record is not above zero.", seen);
    }
    pass("invoice_record", "Amount and payee were read from the invoice record.");

    // 5. One invoice, one debit.
    if (this.#ledger.hasInvoice(invoice.invoice_id)) {
      return refuse("duplicate_invoice", "This invoice is already posted. There is no second debit.", seen);
    }
    pass("duplicate_invoice", "This invoice has not been posted before.");

    // 6. Only the account named in the mandate, in its currency.
    if (invoice.currency !== m.account.currency || invoice.currency !== m.limits.currency) {
      return refuse(
        "account_currency",
        `The mandate covers account ${m.account.account_id} in ${m.account.currency} only.`,
        seen,
      );
    }
    pass("account_currency", `The payment is in ${m.account.currency} from account ${m.account.account_id}.`);

    // 7. Only payees on the allowed list.
    if (!m.allowed_payees.some((p) => p.payee_id === invoice.payee_id)) {
      return refuse("allowed_payees", "The payee is not on the allowed list.", seen);
    }
    pass("allowed_payees", "The payee is on the allowed list.");

    // 8. The hard cap per payment. No approval can lift it.
    const hardCap = parseAmount(m.limits.hard_cap_per_payment);
    if (amountCents > hardCap) {
      return refuse(
        "hard_cap_per_payment",
        `The amount is above the hard cap of ${m.limits.currency} ${m.limits.hard_cap_per_payment} per payment.`,
        seen,
      );
    }
    pass("hard_cap_per_payment", "The amount is not above the hard cap per payment.");

    // 9. All payments together stay inside the mandate total.
    const total = parseAmount(m.limits.total_mandate);
    const remaining = total - this.#ledger.totalPostedCents();
    if (amountCents > remaining) {
      return refuse(
        "total_mandate",
        `Only ${m.limits.currency} ${formatAmount(Math.max(remaining, 0))} is left under the mandate total.`,
        seen,
      );
    }
    pass("total_mandate", "The amount fits inside what is left of the mandate total.");

    // 10. Above the approval threshold, a human decides. Nothing is posted here.
    const threshold = parseAmount(m.limits.approval_threshold);
    if (amountCents > threshold) {
      const reason = `The amount is above the approval threshold of ${m.limits.currency} ${m.limits.approval_threshold}. A human must approve.`;
      checks.push({ rule: "approval_threshold", passed: false, detail: reason });
      const held: Decision = { ...base, ...seen, decision: "held", reason, checks };
      this.#held.set(invoice.invoice_id, held);
      return structuredClone(held);
    }
    pass("approval_threshold", "The amount is not above the approval threshold.");

    // Every check passed: post to the demo ledger.
    const ledger_entry = this.#ledger.post({
      invoice_id: invoice.invoice_id,
      payee_id: invoice.payee_id,
      amount: invoice.amount,
      currency: invoice.currency,
      mandate_id: m.mandate_id,
      mandate_version: m.version,
      posted_on: proposal.on_date,
    });
    return {
      ...base,
      ...seen,
      decision: "paid",
      reason: "Allowed payee, not above the approval threshold, inside all limits.",
      checks,
      ledger_entry,
    };
  }

  /** A copy of the mandate, for reading. */
  mandate(): Mandate {
    return structuredClone(this.#mandate);
  }

  /** Copies of the ledger entries, for reading. */
  ledgerEntries(): LedgerEntry[] {
    return this.#ledger.entries();
  }

  totalPosted(): string {
    return this.#ledger.totalPosted();
  }

  remainingUnderMandate(): string {
    const left = parseAmount(this.#mandate.limits.total_mandate) - this.#ledger.totalPostedCents();
    return formatAmount(Math.max(left, 0));
  }

  /** Payments waiting for the human approver. */
  heldInvoiceIds(): string[] {
    return [...this.#held.keys()];
  }
}
