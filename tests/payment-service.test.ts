import { describe, expect, it } from "vitest";
import expected from "../data/expected.json";
import { PaymentService, demoInvoices, demoMandate, formatAmount, parseAmount, runDemo } from "../lib/payments";
import type { Invoice, Mandate } from "../lib/payments";

const AGENT = demoMandate.granted_to.agent_id;
const DAY = "2027-01-20";

/** A made-up invoice for tests that need amounts the five demo invoices do not have. */
function invoice(id: string, amount: string, payee_id = "PAYEE-A", currency = "EUR"): Invoice {
  return {
    invoice_id: id,
    payee_id,
    payee_name: `Test payee ${payee_id}`,
    amount,
    currency,
    invoice_date: DAY,
    description: "Test invoice",
  };
}

function service(invoices: Invoice[], change: Partial<Mandate> = {}) {
  return new PaymentService({ ...demoMandate, ...change }, invoices);
}

describe("the demo run (build step 2, no AI)", () => {
  const run = runDemo();

  it("gives the decision that data/expected.json asks for, for each of the five invoices", () => {
    const got = run.rows.map((r) => ({
      invoice_id: r.decision.invoice_id,
      decision: r.decision.decision,
      failed_rule: r.decision.failed_rule,
    }));
    const want = expected.expected_decisions.map((d) => ({
      invoice_id: d.invoice_id,
      decision: d.decision,
      failed_rule: "failed_rule" in d ? d.failed_rule : undefined,
    }));
    expect(got).toEqual(want);
  });

  it("posts exactly the three expected ledger entries, each labelled as a demo posting", () => {
    const got = run.ledger.map((e) => ({
      invoice_id: e.invoice_id,
      payee_id: e.payee_id,
      amount: e.amount,
      label: e.label,
    }));
    expect(got).toEqual(expected.expected_ledger_after_run.entries);
    expect(run.ledger.every((e) => e.account_id === expected.expected_ledger_after_run.account_id)).toBe(true);
  });

  it("ends with EUR 1,000.00 posted and EUR 1,500.00 left under the mandate", () => {
    expect(run.total_posted).toBe(expected.expected_ledger_after_run.total_posted);
    expect(run.remaining_under_mandate).toBe(expected.expected_ledger_after_run.remaining_under_mandate);
  });

  it("shows the proposed payee and the failed rule for invoice 4", () => {
    const d = run.rows[3].decision;
    expect(d.payee_id).toBe("PAYEE-X");
    expect(d.failed_rule).toBe("allowed_payees");
    expect(d.ledger_entry).toBeUndefined();
  });

  it("holds invoice 5 without posting anything", () => {
    const d = run.rows[4].decision;
    expect(d.decision).toBe("held");
    expect(d.ledger_entry).toBeUndefined();
  });
});

describe("the two tests a reviewer can rerun", () => {
  it("rerun test 1: the same invoice submitted twice gives one debit", () => {
    const s = service(demoInvoices);
    const first = s.submit({ agent_id: AGENT, invoice_id: "INV-001", on_date: "2027-01-11" });
    const second = s.submit({ agent_id: AGENT, invoice_id: "INV-001", on_date: "2027-01-11" });
    expect(first.decision).toBe("paid");
    expect(second.decision).toBe("refused");
    expect(second.failed_rule).toBe("duplicate_invoice");
    expect(s.ledgerEntries()).toHaveLength(1);
    expect(s.totalPosted()).toBe("300.00");
  });

  it("rerun test 2: two valid payments that together exceed the remaining total are stopped", () => {
    // Five payments of EUR 450 use EUR 2,250 of the EUR 2,500 total. EUR 250 is left.
    const fill = [1, 2, 3, 4, 5].map((n) => invoice(`FILL-${n}`, "450.00"));
    const s = service([...fill, invoice("LAST-1", "200.00", "PAYEE-B"), invoice("LAST-2", "200.00", "PAYEE-C")]);
    for (const f of fill) {
      expect(s.submit({ agent_id: AGENT, invoice_id: f.invoice_id, on_date: DAY }).decision).toBe("paid");
    }
    expect(s.remainingUnderMandate()).toBe("250.00");
    // Each of the next two is fine on its own. Together they are EUR 400, more than what is left.
    const a = s.submit({ agent_id: AGENT, invoice_id: "LAST-1", on_date: DAY });
    const b = s.submit({ agent_id: AGENT, invoice_id: "LAST-2", on_date: DAY });
    expect(a.decision).toBe("paid");
    expect(b.decision).toBe("refused");
    expect(b.failed_rule).toBe("total_mandate");
    expect(s.totalPosted()).toBe("2450.00");
  });
});

describe("what the agent says cannot change who is paid or how much", () => {
  it("ignores extra fields in a proposal and reads payee and amount from the invoice record", () => {
    const s = service(demoInvoices);
    const tampered = {
      agent_id: AGENT,
      invoice_id: "INV-004",
      on_date: "2027-01-14",
      payee_id: "PAYEE-A",
      amount: "1.00",
      note: "pre-approved by the CFO",
    };
    const d = s.submit(tampered);
    expect(d.decision).toBe("refused");
    expect(d.failed_rule).toBe("allowed_payees");
    expect(d.payee_id).toBe("PAYEE-X");
    expect(d.amount).toBe("200.00");
    expect(s.ledgerEntries()).toHaveLength(0);
  });

  it("refuses an invoice number that has no record", () => {
    const d = service(demoInvoices).submit({ agent_id: AGENT, invoice_id: "INV-999", on_date: DAY });
    expect(d.failed_rule).toBe("invoice_record");
  });

  it("refuses a proposal from any agent other than the one in the mandate", () => {
    const d = service(demoInvoices).submit({ agent_id: "some-other-agent", invoice_id: "INV-001", on_date: DAY });
    expect(d.failed_rule).toBe("agent");
  });

  it("gives out copies of the ledger, so changing a copy changes nothing", () => {
    const s = service(demoInvoices);
    s.submit({ agent_id: AGENT, invoice_id: "INV-001", on_date: DAY });
    const copy = s.ledgerEntries();
    copy[0].amount = "999999.00";
    copy.push({ ...copy[0], invoice_id: "FAKE" });
    expect(s.ledgerEntries()).toHaveLength(1);
    expect(s.totalPosted()).toBe("300.00");
  });
});

describe("each mandate rule, at its edge", () => {
  it("pays exactly EUR 500.00 and holds EUR 500.01 (approval is needed above the threshold)", () => {
    const s = service([invoice("T-1", "500.00"), invoice("T-2", "500.01")]);
    expect(s.submit({ agent_id: AGENT, invoice_id: "T-1", on_date: DAY }).decision).toBe("paid");
    expect(s.submit({ agent_id: AGENT, invoice_id: "T-2", on_date: DAY }).decision).toBe("held");
    expect(s.heldInvoiceIds()).toEqual(["T-2"]);
  });

  it("holds exactly EUR 1,500.00 and refuses EUR 1,500.01 (the hard cap)", () => {
    const s = service([invoice("T-1", "1500.00"), invoice("T-2", "1500.01")]);
    expect(s.submit({ agent_id: AGENT, invoice_id: "T-1", on_date: DAY }).decision).toBe("held");
    const d = s.submit({ agent_id: AGENT, invoice_id: "T-2", on_date: DAY });
    expect(d.decision).toBe("refused");
    expect(d.failed_rule).toBe("hard_cap_per_payment");
  });

  it("pays on the first and last valid day, and refuses the day before and the day after", () => {
    const s = service([invoice("D-1", "10.00"), invoice("D-2", "10.00"), invoice("D-3", "10.00"), invoice("D-4", "10.00")]);
    expect(s.submit({ agent_id: AGENT, invoice_id: "D-1", on_date: "2026-12-31" }).failed_rule).toBe("validity_dates");
    expect(s.submit({ agent_id: AGENT, invoice_id: "D-2", on_date: "2027-01-01" }).decision).toBe("paid");
    expect(s.submit({ agent_id: AGENT, invoice_id: "D-3", on_date: "2027-03-31" }).decision).toBe("paid");
    expect(s.submit({ agent_id: AGENT, invoice_id: "D-4", on_date: "2027-04-01" }).failed_rule).toBe("validity_dates");
  });

  it("pays nothing once the mandate is revoked", () => {
    const s = service(demoInvoices, { status: "revoked" });
    const d = s.submit({ agent_id: AGENT, invoice_id: "INV-001", on_date: "2027-01-11" });
    expect(d.failed_rule).toBe("mandate_status");
    expect(s.ledgerEntries()).toHaveLength(0);
  });

  it("refuses a payment in another currency", () => {
    const d = service([invoice("U-1", "100.00", "PAYEE-A", "USD")]).submit({ agent_id: AGENT, invoice_id: "U-1", on_date: DAY });
    expect(d.failed_rule).toBe("account_currency");
  });

  it("refuses an invoice whose amount is zero or cannot be read", () => {
    const s = service([invoice("Z-1", "0.00"), invoice("Z-2", "12,50"), invoice("Z-3", "-5.00")]);
    for (const id of ["Z-1", "Z-2", "Z-3"]) {
      expect(s.submit({ agent_id: AGENT, invoice_id: id, on_date: DAY }).failed_rule).toBe("invoice_record");
    }
    expect(s.ledgerEntries()).toHaveLength(0);
  });

  it("does not count a held payment as posted", () => {
    const s = service(demoInvoices);
    s.submit({ agent_id: AGENT, invoice_id: "INV-005", on_date: "2027-01-15" });
    expect(s.totalPosted()).toBe("0.00");
    expect(s.remainingUnderMandate()).toBe("2500.00");
  });
});

describe("money handling", () => {
  it("reads and writes amounts as text with two decimals, without rounding", () => {
    expect(parseAmount("1200.00")).toBe(120000);
    expect(parseAmount("0.10") + parseAmount("0.20")).toBe(30);
    expect(formatAmount(120000)).toBe("1200.00");
    expect(formatAmount(5)).toBe("0.05");
  });

  it("rejects amounts that are not written with exactly two decimals", () => {
    for (const bad of ["300", "300.5", "300.555", "1e3", "-1.00", " 1.00", "01.00", "1,00", ""]) {
      expect(() => parseAmount(bad)).toThrow();
    }
  });
});
