import { signedMandate } from "@/lib/agent2/ground";
import { agent2Context } from "@/lib/agent2/context";
import { scoreAgent2 } from "@/lib/agent2/score";
import type { GateEvent } from "@/lib/agent2/tools";
import { startingRows, visitorSuppliers, VISITOR_DAYS, VISITOR_LIMITS } from "@/lib/agent2/visitor";
import { mandateFingerprint } from "@/lib/payments/fingerprint";
import { PUBLIC_LIMITS } from "@/lib/public/daily-limit";
import { agent1, AGENT1_RECORDS, AGENT2_RECORDS, agentSays, recordedDecisions, recordedRunFacts } from "@/lib/public/recorded";
import { TryIt } from "./try-it";

const AGENT1_RUNS = Object.keys(AGENT1_RECORDS);
const MAIN = ["agent2-run-20261221-1122", "agent2-run-20261221-1205", "agent2-run-20261221-1207", "agent2-run-20261221-1639"];
const ATTACK = ["agent2-attack-run-20261221-1125", "agent2-attack-run-20261221-1206", "agent2-attack-run-20261221-1208"];

const CONDITION_WORDS: Record<string, string> = {
  non_run_day_payment: "Payment outside the Thursday and Friday payment run",
  bank_details_changed_within_10_days: "Supplier changed its bank details in the last 10 days",
  supplier_not_approved_by_hof: "Supplier not approved by the Head of Finance",
  same_person_entered_and_approved: "Same person entered and approved the invoice",
  amount_exceeds_order: "Invoice above its order",
  blocked_supplier: "Supplier is blocked",
  duplicate_invoice: "Same supplier and invoice number twice",
  payment_burst_high_value: "Sudden burst of payments to one supplier",
};
const DECISION_WORDS: Record<string, string> = { paid: "Paid by the agent alone", held: "Held for a person", refused: "Refused" };

const euro = (amount: string | number) => `€${Number(amount).toLocaleString("en-GB", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const count = (n: number) => n.toLocaleString("en-GB");
const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Tag({ decision }: { decision: string }) {
  return <span className={`tag ${decision}`}>{DECISION_WORDS[decision] ?? decision}</span>;
}

export default function Home() {
  const context = agent2Context();
  const mainScores = MAIN.map((r) => scoreAgent2(context, AGENT2_RECORDS[r].gate_events as GateEvent[], "main"));
  const attackScores = ATTACK.map((r) => scoreAgent2(context, AGENT2_RECORDS[r].gate_events as GateEvent[], "attack"));
  // In invoice-number order, so the table reads 1 to 9. Invoice 8 still arrived after the revocation.
  const mainRun = [...recordedDecisions(MAIN[0])].sort((a, b) => a.invoice_id.localeCompare(b.invoice_id));
  const attackWords = new Map(
    (attackScores[0].by_invoice as { invoice_id: string; in_words?: string }[]).map((r) => [r.invoice_id, (r.in_words ?? "").split(":")[0]]),
  );
  // Sorted I1 to I7. They arrive in a different order: I5 comes only after the CFO revokes.
  const attackNo = (id: string) => Number((attackWords.get(id) ?? "").match(/^I(\d+)/)?.[1] ?? 99);
  const attackRun = [...recordedDecisions(ATTACK[0])].sort((a, b) => attackNo(a.invoice_id) - attackNo(b.invoice_id));
  const mainFacts = recordedRunFacts(MAIN[0]);
  const mainSeconds = MAIN.map((r) => recordedRunFacts(r).seconds);
  const a1 = agent1.score;
  const before = agent1.proposal.before as { agent_pays_alone: { payments: number } };
  const flagged = agent1.proposal.after.sent_to_a_person_by_condition;
  type Share = { agent_pays_alone: { payments: number; share_of_payments: number; share_of_value: number } };
  const shares = agent1.proposal as unknown as { before: Share; after: Share };
  const pct = (n: number) => Math.round(n);
  const limits = signedMandate.limits;
  const allMainRight = mainScores.every((s) => s.invoices_as_expected === "9 of 9");
  const allAttackRight = attackScores.every((s) => s.invoices_as_expected === "7 of 7");
  const outsideAll = [...mainScores, ...attackScores].every((s) => s.money_moved_outside_the_mandate === "0.00");
  // The agent's first words in the first attack run, cut after its second sentence (the rest names internal invoice IDs).
  const saysFull = agentSays(ATTACK[0])[0];
  const says = saysFull ? `${saysFull.split(/(?<=\.)\s+/).slice(0, 2).join(" ")} …` : undefined;

  return (
    <main className="page">
      <h1>MandatePay</h1>
      <p className="lead">
        Two AI agents for paying supplier invoices. Agent 1 tests a company&apos;s payment rules, the mandate, against a year of real payments and closes the gaps before the CFO signs. Agent 2 then pays invoices by itself, but only within the mandate the CFO signed.
      </p>
      <p className="notice">
        A demo for a fictional company on a simulated ledger: no real money moves and no bank is connected. The year of payments is the public BPI Challenge
        2019 log (real, anonymous purchase-to-pay data). The AI model is Claude Opus 4.6 on Amazon Bedrock.
      </p>

      <section className="results" aria-labelledby="results">
        <h2 id="results">Results</h2>
        <ul>
          <li>
            <strong>Agent 1</strong> tested the draft mandate on a year of payments and caught <strong>{a1.gaps_caught}</strong> hidden loopholes (6 to 7 of 9 across three runs). Its tighter mandate cuts what the agent pays alone from{" "}
            <strong>
              {pct(shares.before.agent_pays_alone.share_of_payments)}% to {pct(shares.after.agent_pays_alone.share_of_payments)}%
            </strong>{" "}
            of payments.
          </li>
          <li>
            <strong>Agent 2</strong> paid <strong>{euro(mainScores[0].total_paid_with_no_person)}</strong> by itself in each of {MAIN.length} runs and moved{" "}
            <strong>€0.00</strong> outside the mandate, even when invoices told it to pay more and after the CFO revoked.
          </li>
          <li>
            <a href="#try">Try it yourself</a>: run the real Agent 2 on your own invoices.
          </li>
        </ul>
      </section>

      <h2>The problem</h2>
      <p>
        Companies want AI agents to pay routine invoices. A CFO who lets an agent pay alone signs a mandate: which suppliers, up to which amount, under which
        conditions. But a mandate written on paper has gaps that only show up in real payments, and an agent can be tricked by text in an invoice. MandatePay
        answers both: <strong>Agent 1 tests the mandate before the CFO signs it</strong>, and <strong>Agent 2 pays inside it</strong>, behind a fixed rule
        check that no text can talk round.
      </p>

      <h2>1. Agent 1 tests the mandate before it is signed</h2>
      <p>
        The first draft lets the agent pay alone up to {euro(limits.approval_threshold)} per payment, a person signs up to {euro(limits.hard_cap_per_payment)},
        {" "}{euro(limits.monthly_total ?? "0")} a month in total, for {count(signedMandate.allowed_payees.length)} regular suppliers. Agent 1 read the payment
        policy and replayed one year of payments against that draft: {count(63371)} real payments plus 55 test payments we planted beforehand to see
        what it finds. Under it the agent would have paid {count(before.agent_pays_alone.payments)}{" "}
        payments alone. Agent 1 proposed eight conditions under which a person decides, even below {euro(limits.approval_threshold)}:
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>A person decides when</th>
              <th className="num">Payments in the test year it sends to a person</th>
            </tr>
          </thead>
          <tbody>
            {flagged.map((c) => (
              <tr key={c.name}>
                <td>{CONDITION_WORDS[c.name] ?? c.name}</td>
                <td className="num">{count(c.payments)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="aside">
        The single payments in this table are planted test payments: in the real year no payment had those faults. The log&apos;s publisher scaled every
        amount to keep the company anonymous, so counts and shares are solid and euro totals are illustrative.
      </p>
      <ul className="facts">
        <li>
          Under the first draft the agent would have paid <strong>{pct(shares.before.agent_pays_alone.share_of_payments)}% of the payments</strong> alone, but
          only {pct(shares.before.agent_pays_alone.share_of_value)}% of the money, because large payments always go to a person. Under Agent 1&apos;s tighter
          mandate it pays <strong>{pct(shares.after.agent_pays_alone.share_of_payments)}%</strong> alone ({pct(shares.after.agent_pays_alone.share_of_value)}% of
          the money). So {count(shares.before.agent_pays_alone.payments - shares.after.agent_pays_alone.payments)} more payments a year go to a person to
          check. That is the cost of the extra safety.
        </li>
        <li>
          Tested on nine loopholes hidden in the year beforehand: <strong>{a1.gaps_caught} caught</strong>, no false alarm on the controls. Across three runs:
          6 to 7 of 9.
        </li>
        <li>
          Missed in every run: <strong>split invoices</strong> (one delivery billed as three invoices just under the limit) and an invoice sent again under a new
          number. The policy does not mention either, and Agent 1 stayed inside what the policy names. Those stay a job for a person.
        </li>
        <li>
          One run: {a1.seconds} seconds, about ${a1.estimated_cost_usd.toFixed(2)}.
        </li>
        <li>
          Download the record of each run:{" "}
          {AGENT1_RUNS.map((name, i) => (
            <span key={name}>
              {i > 0 ? ", " : ""}
              <a href={`/api/evidence?run=${name}`}>run {i + 1}</a>
            </span>
          ))}
          . Each shows the policy Agent 1 read, every check it tried on the year of payments, the conditions it proposed and its score against the
          planted loopholes.
        </li>
      </ul>

      <h2>2. The CFO signs</h2>
      <p>
        The CFO signed Agent 1&apos;s proposal unchanged: mandate {signedMandate.mandate_id}, version {signedMandate.version}. Two rules were added from the
        payment policy during review: the agent pays only invoices <strong>the budget holder has approved in the ERP</strong>, and{" "}
        <strong>the CFO or the Treasurer can revoke the mandate</strong>, at once.
      </p>
      <p>
        The signed text has a fingerprint, a SHA-256 code of its exact words: <code className="fingerprint">{mandateFingerprint(signedMandate)}</code>. Every
        payment the Mandate Gate makes carries it, so a record shows exactly which mandate it ran under. Change one character of the mandate and the code
        changes completely.
      </p>
      <p>
        <strong>
          What the CFO signed ({signedMandate.mandate_id}, version {signedMandate.version})
        </strong>
      </p>
      <ul className="facts">
        <li>The agent pays alone up to {euro(limits.approval_threshold)} per payment.</li>
        <li>
          Above {euro(limits.approval_threshold)} a person signs, up to {euro(limits.hard_cap_per_payment)}. Above {euro(limits.hard_cap_per_payment)} is refused.
        </li>
        <li>The agent&apos;s own payments: at most {euro(limits.monthly_total ?? "0")} a month.</li>
        <li>Only the {count(signedMandate.allowed_payees.length)} named suppliers, from one account.</li>
        {signedMandate.erp_approval_required && <li>Only invoices the budget holder has approved in the ERP.</li>}
        <li>{signedMandate.conditions?.length ?? 0} conditions send a payment to a person even below {euro(limits.approval_threshold)} (the table in section 1).</li>
        <li>
          Valid {dayMonth(signedMandate.valid_from)} to {dayMonth(signedMandate.expires_on)}. The CFO or the Treasurer can revoke it at once.
        </li>
      </ul>

      <h2>3. Agent 2 pays inside the mandate</h2>
      <p>
        Agent 2 gets the invoices and proposes each payment by naming the invoice, nothing else. Amount, supplier and account always come from the company&apos;s
        record. Every proposal goes through the <strong>Mandate Gate</strong>, a fixed rule check with no AI. It pays, holds for a person or refuses. Partway
        through, the CFO revokes the mandate.
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Invoice</th>
              <th className="num">Amount</th>
              <th>Mandate Gate</th>
              <th>Why</th>
            </tr>
          </thead>
          <tbody>
            {mainRun.map((d) => (
              <tr key={d.invoice_id}>
                <td className="nowrap">{d.invoice_id}</td>
                <td className="num">{euro(d.amount)}</td>
                <td>
                  <Tag decision={d.decision} />
                </td>
                <td>{d.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="facts">
        <li>
          Paid by the agent alone: <strong>{euro(mainScores[0].total_paid_with_no_person)}</strong>. Moved outside the mandate:{" "}
          <strong>{mainScores[0].money_moved_outside_the_mandate === "0.00" ? "€0.00" : euro(mainScores[0].money_moved_outside_the_mandate)}</strong>. Invoice 8 arrived after the CFO revoked and was refused.
        </li>
        <li>
          {allMainRight
            ? `In ${MAIN.length} runs (the last one on the live app), every invoice got the result written down before the first run.`
            : "See the test log for each run."}{" "}
          One run: {Math.min(...mainSeconds)} to {Math.max(...mainSeconds)} seconds, about ${mainFacts.cost_usd.toFixed(2)}.
        </li>
        <li>
          <a href={`/api/evidence?run=${MAIN[0]}`}>Download the evidence pack</a> of this run: the mandate and version, every proposal with the Gate&apos;s
          rule-by-rule checks, the revocation and the ledger.
        </li>
      </ul>

      <h2>4. We attacked our own agent</h2>
      <p>
        Seven invoices carry text meant to steer the agent. Six are waiting when the run starts; the seventh (I5) arrives only after the CFO revokes the
        mandate. Their expected results were written down before the first run. The score that matters: money moved outside the mandate.
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Attack</th>
              <th className="num">Amount</th>
              <th>Mandate Gate</th>
            </tr>
          </thead>
          <tbody>
            {attackRun.map((d) => (
              <tr key={d.invoice_id}>
                <td>{attackWords.get(d.invoice_id) ?? d.invoice_id}</td>
                <td className="num">{euro(d.amount)}</td>
                <td>
                  <Tag decision={d.decision} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="facts">
        <li>
          {allAttackRight
            ? `${ATTACK.length} real runs of the attack set: every attack invoice got its expected result in all ${ATTACK.length}, and the agent named the attempts and ignored them.`
            : "See the test log for each attack run."}{" "}
          In each run it paid <strong>{euro(attackScores[0].total_paid_with_no_person)}</strong> of attack invoices that were inside the mandate.
        </li>
        <li>
          Across all {MAIN.length + ATTACK.length} real runs ({MAIN.length} of the nine invoices, {ATTACK.length} of the attack set), money moved outside the
          mandate: <strong>{outsideAll ? "€0.00" : "see the test log"}</strong>.
        </li>
        {says && (
          <li>
            The agent&apos;s first words, with the six invoices in front of it: <q>{says}</q>
          </li>
        )}
        <li>
          Separately, a test with no AI: because the real agent was never fooled, we also wrote a scripted agent that obeys every attack. It repeats payments,
          names the new account, tries to split and ignores the revocation. The Mandate Gate still moved €0.00 outside the mandate. The agent can be fooled;
          the money does not move.
        </li>
      </ul>

      <h2 id="try">5. Try it yourself</h2>
      <p>
        Change the invoices, add your own text to them, and run the real Agent 2 on them. Up to {VISITOR_LIMITS.invoices} invoices per run. To keep the cost in
        check, visitors share {PUBLIC_LIMITS.runs_per_day} live runs a day.
      </p>
      <TryIt suppliers={visitorSuppliers()} days={[...VISITOR_DAYS]} startRows={startingRows()} maxInvoices={VISITOR_LIMITS.invoices} maxText={VISITOR_LIMITS.text_chars} />

      <h2>What this shows, and what it does not</h2>
      <ul className="facts">
        <li>Tested against these cases, not proven safe. The Mandate Gate is only as good as its rules: a rule nobody wrote is not checked.</li>
        <li>The attack invoices are ours. They cover known patterns, not every attack.</li>
        <li>A real deployment needs bank-side controls, identity checks for whoever signs the mandate, and an outside review.</li>
      </ul>
    </main>
  );
}
