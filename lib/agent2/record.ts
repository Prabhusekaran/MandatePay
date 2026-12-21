import { mandateFingerprint } from "../payments/fingerprint";
import { estimateCostUsd, PRICE_PER_MILLION_USD } from "../agent1/cost";
import type { Agent2RunState } from "./agent";
import { scoreRun } from "./score";
import type { Agent2Context } from "./tools";

/** The file a run of Agent 2 is kept as: what it said and did, what the Mandate Gate decided, and the score. */
export function toAgent2Record(context: Agent2Context, state: Agent2RunState, limits: { tool_calls: number; model_turns: number } | null) {
  return {
    what: "MandatePay, Agent 2: record of one run",
    record_version: 2,
    set: state.set ?? "main",
    model_id: state.model_id,
    deployment: state.deployment ?? null,
    started_at: state.started_at,
    finished_at: state.finished_at ?? null,
    ended: state.ended ?? (state.waiting_for_cfo ? "waiting for the CFO" : "not finished"),
    error: state.error ?? null,
    limits,
    tool_calls: state.tool_calls,
    model_turns: state.model_turns,
    usage: state.usage,
    estimated_cost_usd: estimateCostUsd(state.usage),
    estimate_based_on_usd_per_million_tokens: PRICE_PER_MILLION_USD,
    mandate: { id: context.mandate.mandate_id, version: context.mandate.version, fingerprint: mandateFingerprint(context.mandate) },
    summaries: state.tools.summaries,
    gate_events: state.tools.events,
    ...(state.visitor ? { visitor_invoices: state.visitor.invoices } : {}),
    score: scoreRun(context, state),
    log: state.log,
  };
}
