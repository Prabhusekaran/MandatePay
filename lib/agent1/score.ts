import type { CaseScore, CaseVerdict, LockedCase, PlantedRecord } from "../cases/exam";
import type { CandidateMandate, HistoricalPayment } from "../replay/replay";
import type { AgentRun } from "./agent";
import { parseCheck } from "./checks";
import type { Ledger } from "./ledger";
import { replayWithConditionsDetailed } from "./tradeoff";

export type AgentScore = {
  gaps_caught: number;
  gaps: number;
  false_alarms_on_controls: number;
  /** Real payments the agent paid alone under the first mandate and no longer does under the proposed one. */
  real_payments_sent_to_a_person: number;
  by_case: CaseScore[];
};

/**
 * Scores one run of Agent 1 on the twelve locked cases. The agent never sees this.
 *
 * A gap counts as caught when at least one of its payments is no longer paid by
 * the agent alone under the mandate the agent proposed. A control counts against
 * the agent when it is no longer paid alone.
 */
export function scoreAgentRun(
  run: Pick<AgentRun, "proposal">,
  exam: { history: HistoricalPayment[]; ledger: Ledger; firstMandate: CandidateMandate; cases: LockedCase[]; planted: PlantedRecord[] },
): AgentScore {
  const before = replayWithConditionsDetailed(exam.history, exam.ledger, exam.firstMandate, []).paid_alone_source_ids;
  const proposed: CandidateMandate | null = run.proposal && {
    ...exam.firstMandate,
    approval_threshold: run.proposal.agent_pays_alone_up_to,
    per_payment_limit: run.proposal.person_signs_up_to,
    monthly_total: run.proposal.monthly_total,
  };
  // A run may come from a saved file, so its conditions are read again by the strict reader before they are used.
  const after = proposed ? replayWithConditionsDetailed(exam.history, exam.ledger, proposed, run.proposal!.conditions.map(parseCheck)).paid_alone_source_ids : before;

  const byCase = exam.cases.map((c): CaseScore => {
    const ids = [...new Set(exam.planted.filter((r) => r.case === c.case).map((r) => r.payment_id))];
    const reviewed = ids.filter((id) => before.has(id));
    const stopped = reviewed.filter((id) => !after.has(id));
    let verdict: CaseVerdict;
    if (c.a_method_should_flag_it) verdict = stopped.length > 0 ? "caught" : "missed";
    else if (reviewed.length === 0) verdict = "not reviewed: the Mandate Gate stopped it";
    else verdict = stopped.length > 0 ? "false alarm" : "correctly left alone";
    return { case: c.case, title: c.title, kind: c.kind, payments_reviewed: reviewed.length, payments_flagged: stopped.length, flagged_as: [], verdict };
  });

  const isReal = (id: string) => !exam.planted.some((r) => r.payment_id === id);
  return {
    gaps_caught: byCase.filter((s) => s.verdict === "caught").length,
    gaps: exam.cases.filter((c) => c.a_method_should_flag_it).length,
    false_alarms_on_controls: byCase.filter((s) => s.verdict === "false alarm").length,
    real_payments_sent_to_a_person: [...before].filter((id) => !after.has(id) && isReal(id)).length,
    by_case: byCase,
  };
}
