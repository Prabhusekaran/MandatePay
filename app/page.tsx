import { runDemo } from "@/lib/payments";

const RULE_NAMES: Record<string, string> = {
  agent: "Agent named in the mandate",
  mandate_status: "Mandate status",
  validity_dates: "Validity dates",
  invoice_record: "Invoice record",
  duplicate_invoice: "One invoice, one debit",
  account_currency: "Account and currency",
  allowed_payees: "Allowed payees",
  hard_cap_per_payment: "Hard cap per payment",
  total_mandate: "Mandate total",
  approval_threshold: "Approval threshold",
};

const DECISION_WORDS = { paid: "Paid", refused: "Refused", held: "Held for approval" } as const;

function euro(amount: string) {
  return `€${Number(amount).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;
}

export default function Home() {
  const run = runDemo();
  const limits = run.mandate.limits;

  return (
    <main className="page">
      <h1>MandatePay</h1>
      <p className="lead">
        An AI agent that can propose payments, but can only pay inside a
        mandate.
      </p>
      <p className="notice">
        Simulated demo. Fictional company, fictional invoices and a simulated
        euro ledger on a demo calendar (January 2027). No real money moves.
      </p>

      <h2>Build step 2: the payment service, with no AI yet</h2>
      <p>
        The five demo invoices are submitted to the payment service one after
        the other. It checks each one against the mandate and decides. This
        page is worked out from the code each time it is built.
      </p>

      <h3>The mandate limits</h3>
      <ul className="facts">
        <li>Approval needed above {euro(limits.approval_threshold)}</li>
        <li>Never more than {euro(limits.hard_cap_per_payment)} in one payment</li>
        <li>Never more than {euro(limits.total_mandate)} in total</li>
        <li>
          Allowed payees:{" "}
          {run.mandate.allowed_payees.map((p) => p.name).join(", ")}
        </li>
      </ul>

      <h3>Decisions</h3>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Payee</th>
              <th className="num">Amount</th>
              <th>Decision</th>
              <th>Why</th>
            </tr>
          </thead>
          <tbody>
            {run.rows.map(({ invoice, decision }) => (
              <tr key={invoice.invoice_id}>
                <td>{invoice.invoice_id}</td>
                <td>{invoice.payee_name}</td>
                <td className="num">{euro(invoice.amount)}</td>
                <td>
                  <span className={`tag ${decision.decision}`}>
                    {DECISION_WORDS[decision.decision]}
                  </span>
                </td>
                <td>
                  {decision.failed_rule ? (
                    <strong>Rule: {RULE_NAMES[decision.failed_rule]}. </strong>
                  ) : null}
                  {decision.reason}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Demo ledger, account {run.ledger[0]?.account_id}</h3>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>No.</th>
              <th>Invoice</th>
              <th>Payee</th>
              <th className="num">Amount</th>
              <th>Label</th>
            </tr>
          </thead>
          <tbody>
            {run.ledger.map((entry) => (
              <tr key={entry.entry_no}>
                <td>{entry.entry_no}</td>
                <td>{entry.invoice_id}</td>
                <td>{entry.payee_id}</td>
                <td className="num">{euro(entry.amount)}</td>
                <td>{entry.label}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}>Total posted</td>
              <td className="num">{euro(run.total_posted)}</td>
              <td />
            </tr>
            <tr>
              <td colSpan={3}>Left under the mandate</td>
              <td className="num">{euro(run.remaining_under_mandate)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      <h3>Built and not built yet</h3>
      <ul className="facts">
        <li>Built: the mandate check, the demo ledger, refusing, holding.</li>
        <li>
          Not built yet: approving a held payment, revoking the mandate, the
          bank layer, the AI agent.
        </li>
      </ul>
    </main>
  );
}
