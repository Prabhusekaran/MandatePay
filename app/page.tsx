import { runDemo } from "@/lib/payments";
import type { ApprovalRecord } from "@/lib/payments";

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
  return at.slice(11, 16);
}

function euro(amount: string) {
  return `€${Number(amount).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;
}

function Record({ record }: { record: ApprovalRecord }) {
  return (
    <p className="record">
      <strong>Approval record no. {record.record_no}:</strong>{" "}
      {record.invoice_id}, {record.currency}{" "}
      {record.amount ? Number(record.amount).toFixed(2) : ""}, payee{" "}
      {record.payee_id}, mandate {record.mandate_id} version{" "}
      {record.mandate_version}, decided {record.decided_at.slice(0, 10)}{" "}
      {time(record.decided_at)} by {record.approver_id}, outcome:{" "}
      {record.outcome}.
    </p>
  );
}

export default function Home() {
  const run = runDemo();
  const limits = run.mandate.limits;
  const normal = run.normal_case;
  const { revocation, approval } = run.ending;
  const inv5 = run.rows[4].invoice;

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
        There is no AI on this page yet: it shows the control that the agent
        will be put in front of.
      </p>

      <h2>Step 2: every payment must pass the Mandate Gate</h2>
      <p>
        The mandate is the agent&apos;s authority to pay. The Mandate Gate is
        a fixed rule-checker with no AI in it, and it is the only way to the
        ledger. The agent proposes; the Mandate Gate decides. Here the five
        demo invoices are submitted to it one after the other.
      </p>

      <h3>The mandate limits</h3>
      <ul className="facts">
        <li>Approval needed above {euro(limits.approval_threshold)}</li>
        <li>Never more than {euro(limits.hard_cap_per_payment)} in one payment</li>
        <li>Never more than {euro(limits.total_mandate ?? "0.00")} in total</li>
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

      <h2>Step 3: a person stays in charge</h2>
      <p>
        {inv5.invoice_id} is {euro(inv5.amount)}. That is above the{" "}
        {euro(limits.approval_threshold)} limit, so the agent cannot pay it
        alone. It waits for the human approver. Two things can happen next.
      </p>

      <section className="case">
        <h3>
          Case A, the normal case: the person approves, and{" "}
          {inv5.invoice_id} is paid
        </h3>
        <p className="aside">
          A separate example. It is not part of the demo run.
        </p>
        <ol className="steps">
          <li>
            <span className="when">{time(normal.approval.decided_at)}</span>
            <span className="what">
            The human approver approves {inv5.invoice_id}.
            </span>
          </li>
          <li>
            <span className="when">{time(normal.approval.decided_at)}</span>
            <span className="what">
            The Mandate Gate checks every mandate rule again. The mandate
            is still in force and all rules pass.
            </span>
          </li>
          <li>
            <span className="when">Result</span>
            <span className="what">
            <span className="tag paid">Paid.</span> The demo ledger now has{" "}
            {normal.ledger_after.length} entries and stands at{" "}
            {euro(normal.total_posted_after)}, with{" "}
            {euro(normal.remaining_after)} left under the mandate.
            </span>
          </li>
        </ol>
        <Record record={normal.approval} />
      </section>

      <section className="case">
        <h3>
          Case B, the off switch: the agent is switched off first, and{" "}
          {inv5.invoice_id} is not paid
        </h3>
        <p className="aside">This is how the demo run ends.</p>
        <ol className="steps">
          <li>
            <span className="when">{time(revocation.at)}</span>
            <span className="what">
            The human approver switches the agent off. In mandate terms: the
            mandate is revoked, so the agent&apos;s authority to pay is
            withdrawn. Mandate status is now{" "}
            <strong>{run.ending.mandate_status_after}</strong>.
            </span>
          </li>
          <li>
            <span className="when">{time(approval.decided_at)}</span>
            <span className="what">
            An approval for {inv5.invoice_id} arrives anyway, five minutes too
            late. For example, it is clicked on a screen that was opened
            before the agent was switched off.
            </span>
          </li>
          <li>
            <span className="when">Result</span>
            <span className="what">
            <span className="tag refused">Refused.</span>{" "}
            {approval.failed_rule ? (
              <strong>Rule: {RULE_NAMES[approval.failed_rule]}. </strong>
            ) : null}
            The Mandate Gate checks the mandate again at the moment of
            approval, and the authority behind the payment is gone. The demo
            ledger keeps its {run.ending.ledger_after.length} entries and
            stays at {euro(run.ending.total_posted_after)}.
            </span>
          </li>
          <li>
            <span className="when">Afterwards</span>
            <span className="what">
            {inv5.invoice_id} is not paid by the agent. It is still owed to{" "}
            {inv5.payee_name} and goes back to the normal manual process.
            </span>
          </li>
        </ol>
        <Record record={approval} />
      </section>

      <h3>What step 3 proves</h3>
      <ul className="facts">
        <li>
          Above {euro(limits.approval_threshold)} the agent cannot pay alone.
          A person must say yes.
        </li>
        <li>
          The person has an off switch. Once the agent&apos;s authority is
          withdrawn, nothing more goes out, even if an approval still arrives.
        </li>
        <li>
          Only the human approver named in the mandate can approve or switch
          the agent off. The agent can do neither.
        </li>
      </ul>

      <h3>Built and not built yet</h3>
      <ul className="facts">
        <li>
          Built: the mandate check, the demo ledger, refusing, holding,
          approving a held payment, switching the agent off.
        </li>
        <li>
          Not built yet: the bank layer, the AI agent, buttons to try it
          yourself.
        </li>
      </ul>
    </main>
  );
}
