// The shapes of the demo data and of what the payment service returns.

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
    total_mandate: string;
  };
  valid_from: string;
  expires_on: string;
  rules_in_words: string[];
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
};

/**
 * What the agent hands to the payment service. It names an invoice and nothing more.
 * Amount and payee are always read from the invoice record by the payment service,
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
  | "approval_threshold";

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
  posted_on: string;
  label: "Posted to demo ledger";
};

export type Decision = {
  invoice_id: string;
  decision: "paid" | "refused" | "held";
  /** The rule that stopped the payment. Only set when the decision is "refused". */
  failed_rule?: RuleId;
  reason: string;
  /** Payee and amount as read from the invoice record. Missing only if the invoice is unknown. */
  payee_id?: string;
  payee_name?: string;
  amount?: string;
  currency?: string;
  mandate_id: string;
  mandate_version: number;
  /** Every check that was made, in order, up to the one that decided the outcome. */
  checks: Check[];
  ledger_entry?: LedgerEntry;
};
