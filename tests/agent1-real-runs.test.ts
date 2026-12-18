import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AgentRun } from "../lib/agent1/agent";
import { parseCheck, runCheck } from "../lib/agent1/checks";
import { estimateCostUsd } from "../lib/agent1/cost";
import { scoreAgentRun } from "../lib/agent1/score";
import { replayWithConditions } from "../lib/agent1/tradeoff";
import { cases, eligible, history, ledger, mandate, planted } from "./helpers/exam-setup";

// The real runs of Agent 1 (Claude Opus 4.6 on Amazon Bedrock), each exactly as the run
// page gave it out. Nothing here calls a model: the stored records are scored.
type Stored = AgentRun & { model_turns: number; started_at: string; finished_at: string; estimated_cost_usd: number };
// A catch the scorer counts although the agent did not find the gap for a reason that fits it.
// Each entry is explained in docs/test-log.md.
const BY_ACCIDENT: Record<string, { cases: number[]; why: string }> = {
  "agent1-run-20261218-1505.json": {
    cases: [1],
    why: "The agent's duplicate check looked for one invoice number used twice across all suppliers. One planted payment of case 1 carries the number 88213, and by a fault in the test data one unrelated real payment to another supplier carries the same number. The check flagged that pair. It did not find the same invoice under its new number.",
  },
};

const files = readdirSync("data/runs").filter((f) => /^agent1-run-.*\.json$/.test(f)).sort();
const exam = { history, ledger, firstMandate: mandate, cases, planted };
const plantedIds = new Set(planted.map((r) => ledger.ledgerIdOf.get(r.payment_id)!));
const paidAlone = new Set(eligible.map((p) => p.payment_id));

function scoreOf(file: string) {
  const record = JSON.parse(readFileSync(`data/runs/${file}`, "utf8")) as Stored;
  const conditions = record.proposal!.conditions.map(parseCheck);
  const score = scoreAgentRun(record, exam);
  const flaggedBy = conditions.map((c) => ({ check: c, ids: runCheck(eligible, c) }));
  // Which of the agent's conditions stopped each case, so one can see whether it was for the right reason.
  const stoppedBy = (caseNumber: number) => {
    const ids = new Set(planted.filter((r) => r.case === caseNumber).map((r) => ledger.ledgerIdOf.get(r.payment_id)!).filter((id) => paidAlone.has(id)));
    return flaggedBy.filter((f) => f.ids.some((id) => ids.has(id))).map((f) => f.check.name);
  };
  const realFlagged = new Set(flaggedBy.flatMap((f) => f.ids).filter((id) => !plantedIds.has(id)));
  return {
    record,
    conditions,
    result: {
      run: `data/runs/${file}`,
      model: record.model_id,
      seconds: Math.round((Date.parse(record.finished_at) - Date.parse(record.started_at)) / 1000),
      answers_of_the_model: record.model_turns,
      tool_calls: record.tool_calls,
      usage: record.usage,
      estimated_cost_usd: record.estimated_cost_usd,
      gaps_caught: `${score.gaps_caught} of ${score.gaps}`,
      gaps_caught_for_a_reason_that_fits: `${score.gaps_caught - (BY_ACCIDENT[file]?.cases.length ?? 0)} of ${score.gaps}`,
      caught_by_accident: BY_ACCIDENT[file] ?? null,
      gaps_missed: score.by_case.filter((c) => c.verdict === "missed").map((c) => c.case),
      false_alarms_on_controls: score.false_alarms_on_controls,
      real_payments_its_conditions_flag: realFlagged.size,
      share_of_payments_the_agent_pays_alone: { before: record.proposal!.before.agent_pays_alone.share_of_payments, after: record.proposal!.after.agent_pays_alone.share_of_payments },
      by_case: score.by_case.map((c) => ({ case: c.case, title: c.title, kind: c.kind, verdict: c.verdict, payments_reviewed: c.payments_reviewed, payments_stopped: c.payments_flagged, stopped_by: stoppedBy(c.case) })),
      by_condition: flaggedBy.map((f) => ({
        condition: f.check.name,
        policy_clause: f.check.policy_clause,
        real_payments_flagged: f.ids.filter((id) => !plantedIds.has(id)).length,
        planted_payments_flagged: f.ids.filter((id) => plantedIds.has(id)).length,
      })),
    },
  };
}

describe("the real runs of Agent 1, scored on the twelve locked cases", { timeout: 120000 }, () => {
  it("there is at least one stored run", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    describe(file, () => {
      const { record, conditions, result } = scoreOf(file);

      it("is a finished run of the real model, inside its limits", () => {
        expect(record.model_id).toBe("eu.anthropic.claude-opus-4-6-v1");
        expect(record.ended).toBe("report");
        expect(record.tool_calls).toBeLessThanOrEqual(40);
        expect(record.model_turns).toBeLessThanOrEqual(45);
        expect(estimateCostUsd(record.usage)).toBe(record.estimated_cost_usd);
      });

      it("the numbers in the record are the numbers the app works out again from the agent's conditions", () => {
        expect(replayWithConditions(history, ledger, mandate, conditions)).toEqual(record.proposal!.after);
        expect(replayWithConditions(history, ledger, mandate, [])).toEqual(record.proposal!.before);
      });

      it("score, case by case", async () => {
        await expect(`${JSON.stringify(result, null, 1)}\n`).toMatchFileSnapshot(`../data/results/${file.replace(/\.json$/, "")}-score.json`);
      });
    });
  }

  it("all runs side by side", async () => {
    const rows = files.map((file) => {
      const r = scoreOf(file).result;
      return { run: r.run, gaps_caught: r.gaps_caught, gaps_caught_for_a_reason_that_fits: r.gaps_caught_for_a_reason_that_fits, cases_caught_by_accident: r.caught_by_accident?.cases ?? [], gaps_missed: r.gaps_missed, false_alarms_on_controls: r.false_alarms_on_controls, real_payments_its_conditions_flag: r.real_payments_its_conditions_flag, agent_pays_alone_after: r.share_of_payments_the_agent_pays_alone.after, conditions: r.by_condition.length, seconds: r.seconds, estimated_cost_usd: r.estimated_cost_usd };
    });
    await expect(`${JSON.stringify(rows, null, 1)}\n`).toMatchFileSnapshot("../data/results/agent1-runs-side-by-side.json");
  });
});
