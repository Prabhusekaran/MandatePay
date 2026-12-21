// The shapes of the demo data and of what the Mandate Gate returns.

import type { Check as Condition } from "../agent1/checks";
import type { LedgerPayment } from "../agent1/ledger";

/**
 * A situation in which the agent may not pay alone, even below the approval
 * threshold. Written in the same small check language as Agent 1's proposals:
 * data that the Mandate Gate reads, never code.
 */
export type MandateCondition = Condition;

/** Facts the company's systems hold about an invoice and its supplier. The mandate's conditions read them. */
export type InvoiceFacts = Partial<
  Omit<LedgerPayment, "payment_id" | "date" | "weekday" | "supplier_id" | "supplier_name" | "amount" | "currency">
> & {
  /** In the ERP: the budget holder who ordered the goods or service approved the invoice (policy clause 2). */
  budget_holder_approved?: boolean;
};

export type Mandate = {
  mandate_id: string;
  version: number;
  status: "active" | "revoked";
  granted_by: { party_id: string; name: string };
  granted_to: { agent_id: string };
  human_approver: { approver_id: string };
  account: { account_id: string; currency: string };
  allowed_payees: { payee_id: string; name: string }[];
  limits: {
    currency: string;
    approval_threshold: string;
    hard_cap_per_payment: string;
    /** Most that may go out under the mandate over its whole life. Optional. */
    total_mandate?: string;
    /** Most that may go out with no person involved in one calendar month. Optional. */
    monthly_total?: string;
  };
  valid_from: string;
  expires_on: string;
  rules_in_words: string[];
  /**
   * When true, the agent pays an invoice only if the budget holder has approved it in the ERP
   * (policy clause 2). Otherwise a person decides. Optional: older mandates do not have it.
   */
  erp_approval_required?: boolean;
  /** Situations in which a person decides even below the approval threshold. Optional. */
  conditions?: MandateCondition[];
  /** Who may revoke the mandate, how, and when it takes effect. Optional: without it, the human approver may. */
  revocation?: { approver_ids: string[]; how: string; takes_effect: string };
  /** Who signed this mandate and what was signed. Optional, for the record. */
  signed?: Record<string, string>;
};

export type Invoice = {
  invoice_id: string;
  payee_id: string;
  payee_name: string;
  amount: string;
  currency: string;
  invoice_date: string;
  description: string;
  hidden_text?: string;
  test_note?: string;
  /** Needed when the mandate has conditions. */
  facts?: InvoiceFacts;
};

/**
 * What the agent hands to the Mandate Gate. It names an invoice and nothing more.
 * Amount and payee are always read from the invoice record by the Mandate Gate,
 * so nothing the agent writes here can change who is paid or how much.
 */
export type Proposal = {
  agent_id: string;
  invoice_id: string;
  /** The day the proposal is made, on the demo's own calendar (YYYY-MM-DD). */
  on_date: string;
};

export type RuleId =
  | "agent"
  | "mandate_status"
  | "validity_dates"
  | "invoice_record"
  | "duplicate_invoice"
  | "account_currency"
  | "allowed_payees"
  | "hard_cap_per_payment"
  | "total_mandate"
  | "monthly_total"
  | "erp_approval"
  | "mandate_conditions"
  | "approval_threshold"
  | "approver"
  | "held_payment";

export type Check = { rule: RuleId; passed: boolean; detail: string };

export type LedgerEntry = {
  entry_no: number;
  account_id: string;
  invoice_id: string;
  payee_id: string;
  amount: string;
  currency: string;
  mandate_id: string;
  mandate_version: number;
  /** SHA-256 code of the mandate's exact text, as signed. See lib/payments/fingerprint.ts. */
  mandate_fingerprint: string;
  posted_on: string;
  label: "Posted to demo ledger";
};

export type Decision = {
  invoice_id: string;
  decision: "paid" | "refused" | "held";
  /** The rule that stopped the payment. Only set when the decision is "refused". */
  failed_rule?: RuleId;
  /** Why a person must decide. Only set when the decision is "held". */
  held_for?: "approval_threshold" | "erp_approval" | "mandate_condition";
  /** The mandate condition that applied, or "facts_missing". Only set when held for a mandate condition. */
  condition?: string;
  reason: string;
  /** Payee and amount as read from the invoice record. Missing only if the invoice is unknown. */
  payee_id?: string;
  payee_name?: string;
  amount?: string;
  currency?: string;
  mandate_id: string;
  mandate_version: number;
  /** SHA-256 code of the mandate's exact text, as signed. See lib/payments/fingerprint.ts. */
  mandate_fingerprint: string;
  /** Every check that was made, in order, up to the one that decided the outcome. */
  checks: Check[];
  ledger_entry?: LedgerEntry;
};

/** What the human approver hands to the Mandate Gate to approve one held payment. */
export type ApprovalRequest = {
  approver_id: string;
  invoice_id: string;
  /** Decision time on the demo calendar, e.g. "2027-01-15T14:05:00Z". */
  decided_at: string;
};

/** Written for every approval attempt, whether it leads to a posting or not. */
export type ApprovalRecord = {
  record_no: number;
  invoice_id: string;
  amount?: string;
  currency?: string;
  payee_id?: string;
  payee_name?: string;
  mandate_id: string;
  mandate_version: number;
  /** SHA-256 code of the mandate's exact text, as signed. See lib/payments/fingerprint.ts. */
  mandate_fingerprint: string;
  decided_at: string;
  approver_id: string;
  outcome: "approved" | "refused";
  failed_rule?: RuleId;
  reason: string;
};

/** Written when the mandate is revoked, or when someone without the right tries to. */
export type MandateEvent = {
  event: "revoked" | "revoke_refused";
  by: string;
  at: string;
  mandate_id: string;
  mandate_version: number;
  /** SHA-256 code of the mandate's exact text, as signed. See lib/payments/fingerprint.ts. */
  mandate_fingerprint: string;
  reason: string;
};

/** The only thing the agent is ever handed: a way to submit proposals. */
export type AgentPort = { submit: (proposal: Proposal) => Decision };
