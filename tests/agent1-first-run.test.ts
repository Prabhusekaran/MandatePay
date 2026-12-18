import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AgentRun } from "../lib/agent1/agent";
import { parseCheck, runCheck } from "../lib/agent1/checks";
import { estimateCostUsd } from "../lib/agent1/cost";
import { scoreAgentRun } from "../lib/agent1/score";
import { replayWithConditions } from "../lib/agent1/tradeoff";
import { cases, eligible, history, ledger, mandate, planted } from "./helpers/exam-setup";

// The first real run of Agent 1 (Claude Opus 4.6 on Amazon Bedrock, 18 December 2026),
// exactly as the run page gave it out. Nothing here calls a model: the stored record is scored.
const record = JSON.parse(readFileSync("data/runs/agent1-run-20261218-1434.json", "utf8")) as AgentRun & {
  model_turns: number;
  started_at: string;
  finished_at: string;
  estimated_cost_usd: number;
};
const exam = { history, ledger, firstMandate: mandate, cases, planted };
const conditions = record.proposal!.conditions.map(parseCheck);

describe("the first real run of Agent 1, scored on the twelve locked cases", { timeout: 60000 }, () => {
  it("is a finished run of the real model, inside its limits", () => {
    expect(record.model_id).toBe("eu.anthropic.claude-opus-4-6-v1");
    expect(record.ended).toBe("report");
    expect(record.tool_calls).toBeLessThanOrEqual(40);
    expect(record.model_turns).toBeLessThanOrEqual(45);
    expect(estimateCostUsd(record.usage)).toBe(record.estimated_cost_usd);
  });

  it("the numbers in the record are the numbers the app works out again from the agent's conditions", () => {
    const again = replayWithConditions(history, ledger, mandate, conditions);
    expect(again).toEqual(record.proposal!.after);
    expect(replayWithConditions(history, ledger, mandate, [])).toEqual(record.proposal!.before);
  });

  it("score, case by case", async () => {
    const score = scoreAgentRun(record, exam);
    // Which of the agent's conditions stopped each case, so one can see whether it was for the right reason.
    const paidAlone = new Set(eligible.map((p) => p.payment_id));
    const stoppedBy = (caseNumber: number) => {
      const ids = new Set(planted.filter((r) => r.case === caseNumber).map((r) => ledger.ledgerIdOf.get(r.payment_id)!).filter((id) => paidAlone.has(id)));
      return conditions.filter((c) => runCheck(eligible, c).some((id) => ids.has(id))).map((c) => c.name);
    };
    const byCase = score.by_case.map((c) => ({ case: c.case, title: c.title, kind: c.kind, verdict: c.verdict, payments_reviewed: c.payments_reviewed, payments_stopped: c.payments_flagged, stopped_by: stoppedBy(c.case) }));
    const realByCondition = conditions.map((c) => {
      const flagged = runCheck(eligible, c);
      const plantedIds = new Set(planted.map((r) => ledger.ledgerIdOf.get(r.payment_id)!));
      return { condition: c.name, policy_clause: c.policy_clause, real_payments_flagged: flagged.filter((id) => !plantedIds.has(id)).length, planted_payments_flagged: flagged.filter((id) => plantedIds.has(id)).length };
    });
    const result = {
      run: "data/runs/agent1-run-20261218-1434.json",
      model: record.model_id,
      seconds: Math.round((Date.parse(record.finished_at) - Date.parse(record.started_at)) / 1000),
      answers_of_the_model: record.model_turns,
      tool_calls: record.tool_calls,
      usage: record.usage,
      estimated_cost_usd: record.estimated_cost_usd,
      gaps_caught: `${score.gaps_caught} of ${score.gaps}`,
      false_alarms_on_controls: score.false_alarms_on_controls,
      real_payments_sent_to_a_person: score.real_payments_sent_to_a_person,
      share_of_payments_the_agent_pays_alone: { before: record.proposal!.before.agent_pays_alone.share_of_payments, after: record.proposal!.after.agent_pays_alone.share_of_payments },
      by_case: byCase,
      by_condition: realByCondition,
    };
    await expect(`${JSON.stringify(result, null, 1)}\n`).toMatchFileSnapshot("../data/results/agent1-first-run-score.json");
  });
});
