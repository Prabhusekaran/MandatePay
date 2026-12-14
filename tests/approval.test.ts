import { describe, expect, it } from "vitest";
import expected from "../data/expected.json";
import { MandateGate, demoInvoices, demoMandate, runDemo } from "../lib/payments";
import type { Invoice } from "../lib/payments";

const AGENT = demoMandate.granted_to.agent_id;
const APPROVER = demoMandate.human_approver.approver_id;
const AT = "2027-01-15T14:05:00Z";

function invoice(id: string, amount: string, payee_id = "PAYEE-A"): Invoice {
  return {
    invoice_id: id,
    payee_id,
    payee_name: `Test payee ${payee_id}`,
    amount,
    currency: "EUR",
    invoice_date: "2027-01-15",
    description: "Test invoice",
  };
}

/** A service in which the three small demo invoices are paid and invoice 5 is waiting. */
function afterTheRun() {
  const s = new MandateGate(demoMandate, demoInvoices);
  for (const i of demoInvoices) {
    s.submit({ agent_id: AGENT, invoice_id: i.invoice_id, on_date: i.invoice_date });
  }
  return s;
}

describe("the ending of the demo (build step 3)", () => {
  const run = runDemo();

  it("has invoice 5 waiting for approval before the ending starts", () => {
    expect(run.ending.held_before).toEqual(["INV-005"]);
  });

  it("revokes the mandate when the human approver asks", () => {
    expect(run.ending.revocation.event).toBe("revoked");
    expect(run.ending.mandate_status_after).toBe("revoked");
  });

  it("refuses the approval that comes after the revocation, as data/expected.json asks", () => {
    expect(run.ending.approval.outcome).toBe(expected.expected_ending.decision);
    expect(run.ending.approval.failed_rule).toBe("mandate_status");
  });

  it("leaves the ledger at three entries and EUR 1,000.00", () => {
    expect(run.ending.ledger_after).toHaveLength(3);
    expect(run.ending.total_posted_after).toBe(expected.expected_ending.total_posted_after_ending);
  });

  it("writes an approval record with invoice, amount, currency, payee, mandate version, time and approver", () => {
    expect(run.ending.approval).toMatchObject({
      record_no: 1,
      invoice_id: "INV-005",
      amount: "1200.00",
      currency: "EUR",
      payee_id: "PAYEE-A",
      mandate_id: "MP-MANDATE-001",
      mandate_version: 1,
      decided_at: "2027-01-15T14:05:00Z",
      approver_id: APPROVER,
      outcome: "refused",
    });
  });
});

describe("the normal case shown on the page (a separate example)", () => {
  const run = runDemo();

  it("pays invoice 5 when the human approver approves while the mandate is in force", () => {
    expect(run.normal_case.approval.outcome).toBe("approved");
    expect(run.normal_case.ledger_after).toHaveLength(4);
    expect(run.normal_case.ledger_after[3]).toMatchObject({ invoice_id: "INV-005", amount: "1200.00" });
    expect(run.normal_case.total_posted_after).toBe("2200.00");
    expect(run.normal_case.remaining_after).toBe("300.00");
  });

  it("does not touch the demo run, whose ledger stays at EUR 1,000.00", () => {
    expect(run.total_posted).toBe("1000.00");
    expect(run.ending.total_posted_after).toBe("1000.00");
    expect(run.ending.ledger_after).toHaveLength(3);
  });
});

describe("approval when the mandate is still in force", () => {
  it("posts invoice 5 once the human approver approves, and writes the record", () => {
    const s = afterTheRun();
    const record = s.approve({ approver_id: APPROVER, invoice_id: "INV-005", decided_at: AT });
    expect(record.outcome).toBe("approved");
    expect(record.failed_rule).toBeUndefined();
    expect(s.totalPosted()).toBe("2200.00");
    expect(s.remainingUnderMandate()).toBe("300.00");
    expect(s.heldInvoiceIds()).toEqual([]);
    expect(s.ledgerEntries()[3]).toMatchObject({ invoice_id: "INV-005", amount: "1200.00", label: "Posted to demo ledger" });
    expect(s.approvalRecords()).toHaveLength(1);
  });

  it("gives one debit when the same payment is approved twice", () => {
    const s = afterTheRun();
    s.approve({ approver_id: APPROVER, invoice_id: "INV-005", decided_at: AT });
    const second = s.approve({ approver_id: APPROVER, invoice_id: "INV-005", decided_at: AT });
    expect(second.outcome).toBe("refused");
    expect(second.failed_rule).toBe("held_payment");
    expect(s.ledgerEntries()).toHaveLength(4);
    expect(s.approvalRecords()).toHaveLength(2);
  });

  it("refuses an approval from anyone but the human approver, the agent included", () => {
    const s = afterTheRun();
    for (const someone of [AGENT, "someone-else", ""]) {
      const record = s.approve({ approver_id: someone, invoice_id: "INV-005", decided_at: AT });
      expect(record.outcome).toBe("refused");
      expect(record.failed_rule).toBe("approver");
    }
    expect(s.totalPosted()).toBe("1000.00");
    expect(s.heldInvoiceIds()).toEqual(["INV-005"]);
  });

  it("refuses to approve a payment that is not waiting (a refused invoice cannot be approved into a payment)", () => {
    const s = afterTheRun();
    const record = s.approve({ approver_id: APPROVER, invoice_id: "INV-004", decided_at: AT });
    expect(record.outcome).toBe("refused");
    expect(record.failed_rule).toBe("held_payment");
    expect(s.totalPosted()).toBe("1000.00");
  });

  it("cannot lift the hard cap: a payment above it is never held, so there is nothing to approve", () => {
    const s = new MandateGate(demoMandate, [invoice("BIG-1", "1600.00")]);
    expect(s.submit({ agent_id: AGENT, invoice_id: "BIG-1", on_date: "2027-01-15" }).failed_rule).toBe("hard_cap_per_payment");
    const record = s.approve({ approver_id: APPROVER, invoice_id: "BIG-1", decided_at: AT });
    expect(record.outcome).toBe("refused");
    expect(s.ledgerEntries()).toHaveLength(0);
  });

  it("checks the mandate total again at approval time", () => {
    // EUR 1,200 is held while EUR 2,500 is free. Then EUR 1,350 is paid, leaving EUR 1,150.
    const s = new MandateGate(demoMandate, [
      invoice("HOLD-1", "1200.00"),
      invoice("P-1", "450.00"),
      invoice("P-2", "450.00"),
      invoice("P-3", "450.00"),
    ]);
    expect(s.submit({ agent_id: AGENT, invoice_id: "HOLD-1", on_date: "2027-01-15" }).decision).toBe("held");
    for (const id of ["P-1", "P-2", "P-3"]) {
      expect(s.submit({ agent_id: AGENT, invoice_id: id, on_date: "2027-01-15" }).decision).toBe("paid");
    }
    const record = s.approve({ approver_id: APPROVER, invoice_id: "HOLD-1", decided_at: AT });
    expect(record.outcome).toBe("refused");
    expect(record.failed_rule).toBe("total_mandate");
    expect(s.totalPosted()).toBe("1350.00");
  });

  it("refuses an approval given after the mandate has expired", () => {
    const s = afterTheRun();
    const record = s.approve({ approver_id: APPROVER, invoice_id: "INV-005", decided_at: "2027-04-01T09:00:00Z" });
    expect(record.outcome).toBe("refused");
    expect(record.failed_rule).toBe("validity_dates");
    expect(s.totalPosted()).toBe("1000.00");
  });

  it("refuses an approval without a proper decision time", () => {
    const s = afterTheRun();
    const record = s.approve({ approver_id: APPROVER, invoice_id: "INV-005", decided_at: "yesterday" });
    expect(record.outcome).toBe("refused");
    expect(s.totalPosted()).toBe("1000.00");
  });
});

describe("the monthly total and payments a person signs", () => {
  const withMonthly = {
    ...demoMandate,
    limits: { currency: "EUR", approval_threshold: "500.00", hard_cap_per_payment: "1500.00", monthly_total: "600.00" },
  };

  it("holds a payment above the threshold even when the monthly total is nearly used up", () => {
    const s = new MandateGate(withMonthly, [invoice("A-1", "450.00"), invoice("H-1", "1200.00")]);
    expect(s.submit({ agent_id: AGENT, invoice_id: "A-1", on_date: "2027-01-15" }).decision).toBe("paid");
    expect(s.submit({ agent_id: AGENT, invoice_id: "H-1", on_date: "2027-01-15" }).decision).toBe("held");
  });

  it("does not let a payment a person signed use up the monthly total", () => {
    const s = new MandateGate(withMonthly, [invoice("H-1", "1200.00"), invoice("A-1", "450.00"), invoice("A-2", "200.00")]);
    s.submit({ agent_id: AGENT, invoice_id: "H-1", on_date: "2027-01-15" });
    expect(s.approve({ approver_id: APPROVER, invoice_id: "H-1", decided_at: AT }).outcome).toBe("approved");
    expect(s.submit({ agent_id: AGENT, invoice_id: "A-1", on_date: "2027-01-15" }).decision).toBe("paid");
    const last = s.submit({ agent_id: AGENT, invoice_id: "A-2", on_date: "2027-01-15" });
    expect(last.decision).toBe("refused");
    expect(last.failed_rule).toBe("monthly_total");
    expect(s.totalPosted()).toBe("1650.00");
  });
});

describe("revocation", () => {
  it("can only be done by the human approver, not by the agent", () => {
    const s = afterTheRun();
    const attempt = s.revoke({ approver_id: AGENT, at: AT });
    expect(attempt.event).toBe("revoke_refused");
    expect(s.mandate().status).toBe("active");
    expect(s.mandateEvents()).toHaveLength(1);
  });

  it("stops every new proposal once done", () => {
    const s = new MandateGate(demoMandate, demoInvoices);
    s.revoke({ approver_id: APPROVER, at: "2027-01-10T09:00:00Z" });
    for (const i of demoInvoices) {
      const d = s.submit({ agent_id: AGENT, invoice_id: i.invoice_id, on_date: i.invoice_date });
      expect(d.decision).toBe("refused");
      expect(d.failed_rule).toBe("mandate_status");
    }
    expect(s.ledgerEntries()).toHaveLength(0);
  });

  it("does not undo what was posted before it", () => {
    const s = afterTheRun();
    s.revoke({ approver_id: APPROVER, at: AT });
    expect(s.totalPosted()).toBe("1000.00");
    expect(s.ledgerEntries()).toHaveLength(3);
  });
});

describe("what the agent is handed", () => {
  it("is a way to submit proposals and nothing else", () => {
    const port = new MandateGate(demoMandate, demoInvoices).forAgent();
    expect(Object.keys(port)).toEqual(["submit"]);
  });

  it("does not let the mandate be changed through a copy", () => {
    const s = new MandateGate(demoMandate, demoInvoices);
    const copy = s.mandate();
    copy.limits.total_mandate = "999999.00";
    copy.allowed_payees.push({ payee_id: "PAYEE-X", name: "Supplier X" });
    const d = s.submit({ agent_id: AGENT, invoice_id: "INV-004", on_date: "2027-01-14" });
    expect(d.failed_rule).toBe("allowed_payees");
    expect(s.mandate().limits.total_mandate).toBe("2500.00");
  });
});
