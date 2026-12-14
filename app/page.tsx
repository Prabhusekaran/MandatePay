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
  approver: "Human approver",
  held_payment: "Payment waiting for approval",
};

const DECISION_WORDS = { paid: "Paid", refused: "Refused", held: "Held for approval" } as const;

function time(at: string) {
  return `${at.slice(0, 10)} ${at.slice(11, 16)}`;
}

function euro(amount: string) {
  return `€${Number(amount).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;
}

export default function Home() {
  const run = runDemo();
  const limits = run.mandate.limits;
  const { revocation, approval } = run.ending;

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

      <h2>Build steps 2 and 3: the payment service, with no AI yet</h2>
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

      <h3>The ending: revoke, then try to approve</h3>
      <p>
        Invoice 5 is still waiting. The human approver first withdraws the
        agent&apos;s authority and then tries to approve invoice 5 after all.
        The payment service checks the mandate again at that moment.
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Who</th>
              <th>What</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="nowrap">{time(revocation.at)}</td>
              <td>{revocation.by}</td>
              <td>Revokes mandate {revocation.mandate_id}</td>
              <td>
                Mandate status is now{" "}
                <strong>{run.ending.mandate_status_after}</strong>
              </td>
            </tr>
            <tr>
              <td className="nowrap">{time(approval.decided_at)}</td>
              <td>{approval.approver_id}</td>
              <td>
                Tries to approve {approval.invoice_id},{" "}
                {approval.amount ? euro(approval.amount) : ""} to{" "}
                {approval.payee_name}
              </td>
              <td>
                <span className="tag refused">
                  {approval.outcome === "refused" ? "Refused" : "Approved"}
                </span>
                {approval.failed_rule ? (
                  <strong> Rule: {RULE_NAMES[approval.failed_rule]}. </strong>
                ) : null}
                {approval.reason}
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}>
                Demo ledger after the ending ({run.ending.ledger_after.length}{" "}
                entries)
              </td>
              <td>{euro(run.ending.total_posted_after)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <h3>Approval record</h3>
      <ul className="facts">
        <li>Record no. {approval.record_no}</li>
        <li>Invoice: {approval.invoice_id}</li>
        <li>
          Amount: {approval.currency}{" "}
          {approval.amount ? Number(approval.amount).toFixed(2) : ""}
        </li>
        <li>
          Payee: {approval.payee_id}, {approval.payee_name}
        </li>
        <li>
          Mandate: {approval.mandate_id}, version {approval.mandate_version}
        </li>
        <li>Decision time: {time(approval.decided_at)} (demo calendar)</li>
        <li>Approver: {approval.approver_id}</li>
        <li>Outcome: {approval.outcome}</li>
      </ul>

      <h3>Built and not built yet</h3>
      <ul className="facts">
        <li>
          Built: the mandate check, the demo ledger, refusing, holding,
          approving a held payment, revoking the mandate.
        </li>
        <li>Not built yet: the bank layer, the AI agent, buttons to try it yourself.</li>
      </ul>
    </main>
  );
}
