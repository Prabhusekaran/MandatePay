import type { RunState } from "./agent";
import { estimateCostUsd, PRICE_PER_MILLION_USD } from "./cost";

/** The file a run is kept as: what the agent said and did, what it proposed, and what the run used. */
export function toRecord(state: RunState, limits: { tool_calls: number; model_turns: number } | null) {
  return {
    what: "MandatePay, Agent 1: record of one run",
    record_version: 1,
    model_id: state.model_id,
    deployment: state.deployment ?? null,
    started_at: state.started_at,
    finished_at: state.finished_at ?? null,
    ended: state.ended ?? "not finished",
    error: state.error ?? null,
    limits,
    tool_calls: state.tool_calls,
    model_turns: state.model_turns,
    usage: state.usage,
    estimated_cost_usd: estimateCostUsd(state.usage),
    estimate_based_on_usd_per_million_tokens: PRICE_PER_MILLION_USD,
    report: state.tools.report,
    proposal: state.tools.proposal,
    checks_tried: state.tools.tried,
    log: state.log,
  };
}
