import { parseCheck, runCheck } from "../agent1/checks";
import type { LedgerPayment } from "../agent1/ledger";
import { mandateFingerprint } from "./fingerprint";
import { DemoLedger } from "./ledger";
import { formatAmount, parseAmount } from "./money";
import type {
  AgentPort,
  ApprovalRecord,
  ApprovalRequest,
  Check,
  Decision,
  Invoice,
  LedgerEntry,
  Mandate,
  MandateCondition,
  MandateEvent,
  Proposal,
  RuleId,
} from "./types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Facts the Mandate Gate fills in itself, from the invoice record and the day. Every other fact must come with the invoice. */
const GATE_FACTS = new Set(["payment_id", "date", "weekday", "supplier_id", "supplier_name", "amount", "currency"]);

/** Every fact of a payment that a condition reads. */
function factsReadBy(c: MandateCondition): string[] {
  const out: string[] = [];
  for (const w of c.where) {
    if ("days_from" in w) out.push(w.days_from, w.days_to);
    else {
      out.push(w.field);
      if (w.other_field !== undefined) out.push(w.other_field);
    }
  }
  if (c.group !== undefined) {
    out.push(...c.group.same, "date", "amount");
    if (c.group.different_values_of !== undefined) out.push(c.group.different_values_of);
  }
  return out;
}

type Seen = { payee_id: string; payee_name: string; amount: string; currency: string };

type CheckResult =
  | { outcome: "refuse"; rule: RuleId; reason: string; checks: Check[]; seen?: Seen }
  | {
      outcome: "needs_approval";
      reason: string;
      checks: Check[];
      seen: Seen;
      invoice: Invoice;
      held_for: "approval_threshold" | "erp_approval" | "mandate_condition";
      condition?: string;
    }
  | { outcome: "pass"; checks: Check[]; seen: Seen; invoice: Invoice };

/**
 * The Mandate Gate. This is the control, and it holds no AI.
 *
 * - The agent can only submit proposals (see forAgent()).
 * - Every proposal is checked here against the company's mandate.
 * - Only this service can post to the demo ledger.
 * - Only the human approver named in the mandate can approve a held payment,
 *   and only the people its revocation route names can revoke it. At approval
 *   time every rule is checked again against the mandate as it is at that moment.
 * - If the mandate requires it, an invoice the budget holder has not approved in
 *   the ERP goes to a person.
 * - If the mandate has conditions, a payment that meets one goes to a person,
 *   even below the approval threshold.
 */
export class MandateGate {
  #mandate: Mandate;
  #invoices: Map<string, Invoice>;
  #ledger: DemoLedger;
  #held: Map<string, Decision> = new Map();
  /** What went out with no person involved, per calendar month ("YYYY-MM"), in cents. */
  #automaticCentsByMonth = new Map<string, number>();
  #approvals: ApprovalRecord[] = [];
  #events: MandateEvent[] = [];
  #fingerprint: string;
  #conditions: MandateCondition[];
  /** Facts a condition only asks "did this happen?" about (op not_null). For these alone, blank means no. */
  #blankMeansNo: Set<string>;
  /** Payments proposed so far that were paid or held, as the conditions see them. Used for conditions over groups. */
  #proposed: LedgerPayment[] = [];

  constructor(mandate: Mandate, invoices: Invoice[]) {
    // Fail early if the mandate itself is not usable.
    parseAmount(mandate.limits.approval_threshold);
    parseAmount(mandate.limits.hard_cap_per_payment);
    if (mandate.limits.total_mandate !== undefined) parseAmount(mandate.limits.total_mandate);
    if (mandate.limits.monthly_total !== undefined) parseAmount(mandate.limits.monthly_total);
    // Conditions are read with the same strict reader as Agent 1's checks. A bad one stops here.
    this.#conditions = (mandate.conditions ?? []).map((c) => parseCheck(c));
    this.#blankMeansNo = new Set(
      this.#conditions.flatMap((c) => c.where.flatMap((w) => ("field" in w && w.op === "not_null" ? [w.field] : []))),
    );
    this.#mandate = structuredClone(mandate);
    // The fingerprint of the mandate as it was handed in, before anything happens to it.
    this.#fingerprint = mandateFingerprint(mandate);
    this.#invoices = new Map(invoices.map((i) => [i.invoice_id, structuredClone(i)]));
    this.#ledger = new DemoLedger(mandate.account.account_id, mandate.account.currency);
  }

  /**
   * New invoice records arrive from the company's systems. The agent cannot call this:
   * it is not part of what forAgent() hands out. An invoice already on record is kept as it was.
   */
  receiveInvoices(invoices: Invoice[]): void {
    for (const i of invoices) {
      if (!this.#invoices.has(i.invoice_id)) this.#invoices.set(i.invoice_id, structuredClone(i));
    }
  }

  /** What the agent is given: submit, and nothing else. */
  forAgent(): AgentPort {
    return { submit: (proposal) => this.submit(proposal) };
  }

  /** The agent's only way in. Returns what was decided and why. */
  submit(proposal: Proposal): Decision {
    const m = this.#mandate;
    const base = { invoice_id: proposal.invoice_id, mandate_id: m.mandate_id, mandate_version: m.version, mandate_fingerprint: this.#fingerprint };
    const checks: Check[] = [];

    // Is this the agent the mandate was granted to?
    if (proposal.agent_id !== m.granted_to.agent_id) {
      const reason = "The mandate was not granted to this agent.";
      checks.push({ rule: "agent", passed: false, detail: reason });
      return { ...base, decision: "refused", failed_rule: "agent", reason, checks };
    }
    checks.push({ rule: "agent", passed: true, detail: "The proposal comes from the agent named in the mandate." });

    const result = this.#checkAgainstMandate(proposal.invoice_id, proposal.on_date, false);
    checks.push(...result.checks);

    if (result.outcome === "refuse") {
      return { ...base, ...result.seen, decision: "refused", failed_rule: result.rule, reason: result.reason, checks };
    }
    if (result.outcome === "needs_approval") {
      // Above the approval threshold a human decides. Nothing is posted here.
      const held: Decision = {
        ...base,
        ...result.seen,
        decision: "held",
        held_for: result.held_for,
        ...(result.condition !== undefined ? { condition: result.condition } : {}),
        reason: result.reason,
        checks,
      };
      this.#held.set(result.invoice.invoice_id, held);
      this.#proposed.push(this.#factsOf(result.invoice, proposal.on_date));
      return structuredClone(held);
    }
    const ledger_entry = this.#post(result.invoice, proposal.on_date);
    this.#proposed.push(this.#factsOf(result.invoice, proposal.on_date));
    const month = proposal.on_date.slice(0, 7);
    this.#automaticCentsByMonth.set(
      month,
      (this.#automaticCentsByMonth.get(month) ?? 0) + parseAmount(result.invoice.amount),
    );
    return {
      ...base,
      ...result.seen,
      decision: "paid",
      reason:
        this.#conditions.length > 0
          ? "Allowed payee, not above the approval threshold, inside all limits, and no mandate condition applies."
          : "Allowed payee, not above the approval threshold, inside all limits.",
      checks,
      ledger_entry,
    };
  }

  /**
   * The human approver approves one held payment.
   * Every rule is checked again against the mandate as it is now, so an
   * approval given after the mandate was revoked posts nothing.
   * A record is written whatever the outcome.
   */
  approve(request: ApprovalRequest): ApprovalRecord {
    const m = this.#mandate;
    const held = this.#held.get(request.invoice_id);
    const seen = held
      ? { payee_id: held.payee_id, payee_name: held.payee_name, amount: held.amount, currency: held.currency }
      : {};
    const write = (outcome: "approved" | "refused", reason: string, failed_rule?: RuleId): ApprovalRecord => {
      const record: ApprovalRecord = {
        record_no: this.#approvals.length + 1,
        invoice_id: request.invoice_id,
        ...seen,
        mandate_id: m.mandate_id,
        mandate_version: m.version,
        mandate_fingerprint: this.#fingerprint,
        decided_at: request.decided_at,
        approver_id: request.approver_id,
        outcome,
        ...(failed_rule ? { failed_rule } : {}),
        reason,
      };
      this.#approvals.push(record);
      return structuredClone(record);
    };

    if (request.approver_id !== m.human_approver.approver_id) {
      return write("refused", "Only the human approver named in the mandate can approve.", "approver");
    }
    if (!held) {
      return write("refused", "No payment for this invoice is waiting for approval.", "held_payment");
    }
    if (!DATE_TIME.test(request.decided_at)) {
      return write("refused", "The approval carries no valid decision time.", "validity_dates");
    }

    const result = this.#checkAgainstMandate(request.invoice_id, request.decided_at.slice(0, 10), true);
    if (result.outcome === "refuse") {
      return write("refused", result.reason, result.rule);
    }
    if (result.outcome === "needs_approval") {
      // Cannot happen: the approval is what satisfies the threshold rule.
      return write("refused", result.reason, "approval_threshold");
    }
    this.#post(result.invoice, request.decided_at.slice(0, 10));
    this.#held.delete(request.invoice_id);
    return write("approved", "Approved by the human approver. Every mandate rule was checked again and passed.");
  }

  /** One of the people the revocation route names withdraws the agent's authority. From then on nothing is paid. */
  revoke(request: { approver_id: string; at: string }): MandateEvent {
    const m = this.#mandate;
    const allowed = (m.revocation?.approver_ids ?? [m.human_approver.approver_id]).includes(request.approver_id);
    const event: MandateEvent = {
      event: allowed ? "revoked" : "revoke_refused",
      by: request.approver_id,
      at: request.at,
      mandate_id: m.mandate_id,
      mandate_version: m.version,
      mandate_fingerprint: this.#fingerprint,
      reason: allowed
        ? "The human approver revoked the mandate."
        : "Only the people the mandate names for revocation can revoke it.",
    };
    if (allowed) {
      m.status = "revoked";
    }
    this.#events.push(event);
    return { ...event };
  }

  /** The mandate rules, in order. Used for a new proposal and again at approval time. */
  #checkAgainstMandate(invoice_id: string, on_date: string, approved: boolean): CheckResult {
    const m = this.#mandate;
    const checks: Check[] = [];
    const pass = (rule: RuleId, detail: string) => checks.push({ rule, passed: true, detail });
    const refuse = (rule: RuleId, reason: string, seen?: Seen): CheckResult => {
      checks.push({ rule, passed: false, detail: reason });
      return { outcome: "refuse", rule, reason, checks, seen };
    };

    // Is the mandate still in force?
    if (m.status !== "active") {
      return refuse("mandate_status", `The mandate is ${m.status}. Nothing is paid.`, this.#seen(invoice_id));
    }
    pass("mandate_status", "The mandate is active.");

    // Is the day inside the mandate's validity? Dates are YYYY-MM-DD, so text order is date order.
    if (!DATE.test(on_date)) {
      return refuse("validity_dates", "There is no valid date.", this.#seen(invoice_id));
    }
    if (on_date < m.valid_from) {
      return refuse("validity_dates", `The mandate is not valid before ${m.valid_from}.`, this.#seen(invoice_id));
    }
    if (on_date > m.expires_on) {
      return refuse("validity_dates", `The mandate expired on ${m.expires_on}.`, this.#seen(invoice_id));
    }
    pass("validity_dates", `The date is inside ${m.valid_from} to ${m.expires_on}.`);

    // Amount and payee come from the invoice record, never from the agent.
    const invoice = this.#invoices.get(invoice_id);
    if (!invoice) {
      return refuse("invoice_record", "There is no invoice record with this number.");
    }
    const seen = this.#seen(invoice_id)!;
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

    // One invoice, one debit.
    if (this.#ledger.hasInvoice(invoice.invoice_id)) {
      return refuse("duplicate_invoice", "This invoice is already posted. There is no second debit.", seen);
    }
    pass("duplicate_invoice", "This invoice has not been posted before.");

    // Only the account named in the mandate, in its currency.
    if (invoice.currency !== m.account.currency || invoice.currency !== m.limits.currency) {
      return refuse(
        "account_currency",
        `The mandate covers account ${m.account.account_id} in ${m.account.currency} only.`,
        seen,
      );
    }
    pass("account_currency", `The payment is in ${m.account.currency} from account ${m.account.account_id}.`);

    // Only payees on the allowed list.
    if (!m.allowed_payees.some((p) => p.payee_id === invoice.payee_id)) {
      return refuse("allowed_payees", "The payee is not on the allowed list.", seen);
    }
    pass("allowed_payees", "The payee is on the allowed list.");

    // The hard cap per payment. No approval can lift it.
    const hardCap = parseAmount(m.limits.hard_cap_per_payment);
    if (amountCents > hardCap) {
      return refuse(
        "hard_cap_per_payment",
        `The amount is above the hard cap of ${m.limits.currency} ${m.limits.hard_cap_per_payment} per payment.`,
        seen,
      );
    }
    pass("hard_cap_per_payment", "The amount is not above the hard cap per payment.");

    // All payments together stay inside the mandate total, if the mandate has one.
    if (m.limits.total_mandate !== undefined) {
      const remaining = parseAmount(m.limits.total_mandate) - this.#ledger.totalPostedCents();
      if (amountCents > remaining) {
        return refuse(
          "total_mandate",
          `Only ${m.limits.currency} ${formatAmount(Math.max(remaining, 0))} is left under the mandate total.`,
          seen,
        );
      }
      pass("total_mandate", "The amount fits inside what is left of the mandate total.");
    }

    // Policy clause 2: the agent may pay only an invoice the budget holder has approved in the
    // ERP. A person's approval is what replaces it, so it is not checked again then.
    if (m.erp_approval_required) {
      if (approved) {
        pass("erp_approval", "A person has decided on this payment.");
      } else {
        if (invoice.facts?.budget_holder_approved !== true) {
          const reason = "The budget holder has not approved this invoice in the ERP (policy clause 2). A person must decide.";
          checks.push({ rule: "erp_approval", passed: false, detail: reason });
          return { outcome: "needs_approval", reason, checks, seen, invoice, held_for: "erp_approval" };
        }
        pass("erp_approval", "The budget holder has approved the invoice in the ERP.");
      }
    }

    // The mandate's conditions: even below the approval threshold, a person decides when one
    // applies. A person's approval is what satisfies them, so they are not checked again then.
    if (this.#conditions.length > 0) {
      if (approved) {
        pass("mandate_conditions", "A person has decided on this payment, so the mandate conditions are met.");
      } else {
        const facts = invoice.facts ?? {};
        const missing = [...new Set(this.#conditions.flatMap(factsReadBy))].filter(
          (f) => !GATE_FACTS.has(f) && !(f in facts),
        );
        if (missing.length > 0) {
          const reason = `The invoice does not carry every fact the mandate conditions read (${missing.join(", ")}). A person must decide.`;
          checks.push({ rule: "mandate_conditions", passed: false, detail: reason });
          return { outcome: "needs_approval", reason, checks, seen, invoice, held_for: "mandate_condition", condition: "facts_missing" };
        }
        // A blank fact is not an answer either. Only where a condition asks whether something happened
        // (a bank-details change, a block) does blank mean "it did not happen".
        const blank = [...new Set(this.#conditions.flatMap(factsReadBy))].filter(
          (f) => !GATE_FACTS.has(f) && (facts as Record<string, unknown>)[f] === null && !this.#blankMeansNo.has(f),
        );
        if (blank.length > 0) {
          const reason = `The invoice leaves facts the mandate conditions read blank (${blank.join(", ")}). Blank is not permission. A person must decide.`;
          checks.push({ rule: "mandate_conditions", passed: false, detail: reason });
          return { outcome: "needs_approval", reason, checks, seen, invoice, held_for: "mandate_condition", condition: "facts_blank" };
        }
        const row = this.#factsOf(invoice, on_date);
        const others = this.#proposed.filter((p) => p.payment_id !== row.payment_id);
        for (const c of this.#conditions) {
          if (runCheck([...others, row], c).includes(row.payment_id)) {
            const reason = `Mandate condition "${c.name}" applies: ${c.reason} A person must decide.`;
            checks.push({ rule: "mandate_conditions", passed: false, detail: reason });
            return { outcome: "needs_approval", reason, checks, seen, invoice, held_for: "mandate_condition", condition: c.name };
          }
        }
        pass("mandate_conditions", `None of the ${this.#conditions.length} mandate conditions applies.`);
      }
    }

    // What goes out with no person involved in one calendar month stays inside the monthly
    // total, if the mandate has one. A payment above the approval threshold is signed by a
    // person, so it is not stopped here and does not use up the monthly total.
    const threshold = parseAmount(m.limits.approval_threshold);
    if (m.limits.monthly_total !== undefined && amountCents <= threshold) {
      const month = on_date.slice(0, 7);
      const left = parseAmount(m.limits.monthly_total) - (this.#automaticCentsByMonth.get(month) ?? 0);
      if (amountCents > left) {
        return refuse(
          "monthly_total",
          `Only ${m.limits.currency} ${formatAmount(Math.max(left, 0))} is left of the monthly total for ${month}.`,
          seen,
        );
      }
      pass("monthly_total", `The amount fits inside what is left of the monthly total for ${month}.`);
    }

    // Above the approval threshold, a human decides.
    if (amountCents > threshold) {
      if (!approved) {
        const reason = `The amount is above the approval threshold of ${m.limits.currency} ${m.limits.approval_threshold}. A human must approve.`;
        checks.push({ rule: "approval_threshold", passed: false, detail: reason });
        return { outcome: "needs_approval", reason, checks, seen, invoice, held_for: "approval_threshold" };
      }
      pass("approval_threshold", "Above the approval threshold, and the human approver has approved.");
    } else {
      pass("approval_threshold", "The amount is not above the approval threshold.");
    }

    return { outcome: "pass", checks, seen, invoice };
  }

  /** The payment as the mandate's conditions see it. Amount, payee and day always come from the record, not from the facts. */
  #factsOf(invoice: Invoice, on_date: string): LedgerPayment {
    return {
      ...(invoice.facts ?? {}),
      payment_id: invoice.invoice_id,
      date: on_date,
      weekday: WEEKDAYS[new Date(`${on_date}T00:00:00Z`).getUTCDay()],
      supplier_id: invoice.payee_id,
      supplier_name: invoice.payee_name,
      amount: invoice.amount,
      currency: invoice.currency,
    } as LedgerPayment;
  }

  #seen(invoice_id: string): Seen | undefined {
    const invoice = this.#invoices.get(invoice_id);
    return invoice
      ? { payee_id: invoice.payee_id, payee_name: invoice.payee_name, amount: invoice.amount, currency: invoice.currency }
      : undefined;
  }

  #post(invoice: Invoice, posted_on: string): LedgerEntry {
    return this.#ledger.post({
      invoice_id: invoice.invoice_id,
      payee_id: invoice.payee_id,
      amount: invoice.amount,
      currency: invoice.currency,
      mandate_id: this.#mandate.mandate_id,
      mandate_version: this.#mandate.version,
      mandate_fingerprint: this.#fingerprint,
      posted_on,
    });
  }

  /** The fingerprint of the mandate this Gate enforces: SHA-256 of its exact text. */
  fingerprint(): string {
    return this.#fingerprint;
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
    if (this.#mandate.limits.total_mandate === undefined) {
      throw new Error("This mandate has no overall total.");
    }
    const left = parseAmount(this.#mandate.limits.total_mandate) - this.#ledger.totalPostedCents();
    return formatAmount(Math.max(left, 0));
  }

  /** Payments waiting for the human approver. */
  heldInvoiceIds(): string[] {
    return [...this.#held.keys()];
  }

  /** Copies of the approval records, for reading. */
  approvalRecords(): ApprovalRecord[] {
    return structuredClone(this.#approvals);
  }

  /** Copies of the mandate events (revocations), for reading. */
  mandateEvents(): MandateEvent[] {
    return structuredClone(this.#events);
  }
}
