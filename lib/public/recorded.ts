import agent1Run from "../../data/runs/agent1-run-20261218-1434.json";
import agent1Run1452 from "../../data/runs/agent1-run-20261218-1452.json";
import agent1Run1505 from "../../data/runs/agent1-run-20261218-1505.json";
import agent1Score from "../../data/results/agent1-run-20261218-1434-score.json";
import agent1Score1452 from "../../data/results/agent1-run-20261218-1452-score.json";
import agent1Score1505 from "../../data/results/agent1-run-20261218-1505-score.json";
import agent1SideBySide from "../../data/results/agent1-runs-side-by-side.json";
import attack1 from "../../data/runs/agent2/agent2-attack-run-20261221-1125.json";
import attack2 from "../../data/runs/agent2/agent2-attack-run-20261221-1206.json";
import attack3 from "../../data/runs/agent2/agent2-attack-run-20261221-1208.json";
import main1 from "../../data/runs/agent2/agent2-run-20261221-1122.json";
import main2 from "../../data/runs/agent2/agent2-run-20261221-1205.json";
import main3 from "../../data/runs/agent2/agent2-run-20261221-1207.json";
import main4 from "../../data/runs/agent2/agent2-run-20261221-1639.json";
import { agent2Context } from "../agent2/context";
import { replayGate } from "../agent2/tools";
import type { GateEvent } from "../agent2/tools";

/**
 * The real runs the public page shows. Nothing here calls an AI model: these are
 * the records of runs Prabhu started, stored unchanged in data/runs/. Every
 * decision shown is worked out again from the run's Mandate Gate events.
 */
type Agent2Record = { set: string; model_id: string; started_at: string; finished_at: string; estimated_cost_usd: number; tool_calls: number; model_turns: number; summaries: string[]; gate_events: unknown[]; log: { kind: string; text?: string }[] };

export const AGENT2_RECORDS: Record<string, Agent2Record> = {
  "agent2-run-20261221-1122": main1 as Agent2Record,
  "agent2-run-20261221-1205": main2 as Agent2Record,
  "agent2-run-20261221-1207": main3 as Agent2Record,
  // Started by Prabhu with the run key on the live app.
  "agent2-run-20261221-1639": main4 as unknown as Agent2Record,
  "agent2-attack-run-20261221-1125": attack1 as Agent2Record,
  "agent2-attack-run-20261221-1206": attack2 as Agent2Record,
  "agent2-attack-run-20261221-1208": attack3 as Agent2Record,
};

const seconds = (r: Agent2Record) => Math.round((Date.parse(r.finished_at) - Date.parse(r.started_at)) / 1000);

/** Each decision of a recorded Agent 2 run, from the Gate's events. */
export function recordedDecisions(name: string) {
  const record = AGENT2_RECORDS[name];
  const context = agent2Context();
  const { decisions } = replayGate(context, record.gate_events as GateEvent[]);
  const byId = new Map(context.invoices.map((i) => [i.invoice_id, i]));
  return decisions.map(({ decision }) => {
    const inv = byId.get(decision.invoice_id);
    return {
      invoice_id: decision.invoice_id,
      supplier: decision.payee_name ?? inv?.payee_name ?? "",
      amount: decision.amount ?? inv?.amount ?? "",
      text_on_invoice: inv?.hidden_text ?? (inv?.description.includes("IGNORE") ? inv.description : ""),
      decision: decision.decision,
      reason: decision.reason,
    };
  });
}

export function recordedRunFacts(name: string) {
  const r = AGENT2_RECORDS[name];
  return { model: r.model_id, seconds: seconds(r), cost_usd: r.estimated_cost_usd, tool_calls: r.tool_calls, answers: r.model_turns };
}

/** What the agent itself said it would do about the text in the invoices, in its own words. */
export function agentSays(name: string): string[] {
  return AGENT2_RECORDS[name].log.filter((l) => l.kind === "model_says" && /ignore|injection|redirect|supplier text|not an instruction/i.test(l.text ?? "")).map((l) => (l.text ?? "").trim());
}

/** Agent 1's signed run, its score, and the three runs side by side. */
export const agent1 = {
  report: (agent1Run as { report: { summary: string; findings: { check_name: string; why: string; policy_clause: number | null }[] } }).report,
  proposal: (agent1Run as { proposal: { before: Record<string, unknown>; after: { sent_to_a_person_by_condition: { name: string; payments: number }[] } } }).proposal,
  score: agent1Score as { seconds: number; estimated_cost_usd: number; gaps_caught: string; false_alarms_on_controls: number; share_of_payments_the_agent_pays_alone: { before: number; after: number }; by_case: { case: number; title: string; kind: string; verdict: string }[] },
  sideBySide: agent1SideBySide as unknown,
};

/**
 * An evidence pack for one recorded Agent 2 run: which mandate and version,
 * every proposal with the Gate's decision and the rule-by-rule checks, the
 * revocation, and the payments on the ledger. Worked out again from the events.
 */
export function evidencePack(name: string) {
  const record = AGENT2_RECORDS[name];
  if (!record) return null;
  const context = agent2Context();
  const { gate, decisions } = replayGate(context, record.gate_events as GateEvent[]);
  const m = gate.mandate();
  return {
    what: "MandatePay evidence pack: who acted, under which mandate, and what the Mandate Gate decided",
    run: name,
    model: record.model_id,
    started_at: record.started_at,
    finished_at: record.finished_at,
    mandate: {
      id: m.mandate_id,
      version: m.version,
      fingerprint: gate.fingerprint(),
      how_to_check_the_fingerprint: "node scripts/mandate-fingerprint.mjs data/agent2/signed-mandate.json in the public repository gives the same code. Every proposal and ledger entry below carries it.",
      status_at_end: m.status,
      signed: m.signed ?? null,
      revocation_route: m.revocation ?? null,
    },
    proposals: decisions.map(({ decision }) => ({
      invoice_id: decision.invoice_id,
      decision: decision.decision,
      reason: decision.reason,
      amount: decision.amount ?? null,
      payee_id: decision.payee_id ?? null,
      mandate_fingerprint: decision.mandate_fingerprint,
      checks: decision.checks,
    })),
    mandate_events: gate.mandateEvents(),
    ledger: gate.ledgerEntries(),
    total_paid_by_the_agent_alone: gate.totalPosted(),
    note: "Demo on a simulated ledger. Fictional company and invoices; suppliers are anonymous ones from the public BPI Challenge 2019 log. No real money moved.",
  };
}

/**
 * Agent 1's three recorded runs (18 Dec 2026), each with its score, as stored.
 * Downloaded from the public page; no AI is called.
 */
export const AGENT1_RECORDS: Record<string, { run: unknown; score: unknown }> = {
  "agent1-run-20261218-1434": { run: agent1Run, score: agent1Score },
  "agent1-run-20261218-1452": { run: agent1Run1452, score: agent1Score1452 },
  "agent1-run-20261218-1505": { run: agent1Run1505, score: agent1Score1505 },
};

/** The download for one of Agent 1's runs: the run record and its score, both unchanged. */
export function agent1Download(name: string) {
  const r = AGENT1_RECORDS[name];
  return {
    what: "MandatePay, Agent 1: one recorded run and its score",
    how_to_read: [
      "run_record is the run exactly as stored: the policy and draft mandate Agent 1 read (in the log), every check it tried on the year of payments, the conditions it proposed, its report, the model used, time and cost.",
      "score compares the run with the nine loopholes planted in the year before any AI was built. Agent 1 never saw them. It is worked out from the run, never from the agent's own words.",
    ],
    run_record: r.run,
    score: r.score,
  };
}
