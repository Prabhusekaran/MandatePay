import { AGENT1_INSTRUCTIONS } from "./instructions";
import { createTools, emptyToolState } from "./tools";
import type { Proposal, Report, ToolContext, ToolSpec, ToolState } from "./tools";

export type ToolCall = { id: string; name: string; input: unknown };
export type Usage = {
  input_tokens: number;
  output_tokens: number;
  /** Tokens read from, and written to, the service's short-lived cache. Only present when the model reports them. */
  cache_read_input_tokens?: number;
  cache_write_input_tokens?: number;
};

export type Message =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; tool_calls: ToolCall[] }
  | { role: "tool"; results: { id: string; name: string; output: string }[] };

/** One answer from the AI model: what it says, and which tools it wants to use. */
export type ModelTurn = {
  text: string;
  tool_calls: ToolCall[];
  usage?: Usage;
  /** True when the answer hit the length limit. Its tool calls may be incomplete and are not run. */
  cut_off?: boolean;
  /** Something about this call worth keeping in the record. */
  note?: string;
};

/** The only way the agent reaches an AI model. In tests a scripted stand-in takes its place. */
export type ModelPort = {
  model_id: string;
  next(args: { instructions: string; messages: Message[]; tools: ToolSpec[] }): Promise<ModelTurn>;
};

export type LogStep =
  | { step: number; kind: "model_says"; text: string }
  | { step: number; kind: "tool_call"; tool: string; input: unknown; output: string }
  | { step: number; kind: "note"; text: string };

type LogEntry = LogStep extends infer Step ? (Step extends unknown ? Omit<Step, "step"> : never) : never;

export type Ended = "report" | "step_limit" | "stopped_without_report" | "model_error";

export type AgentRun = {
  model_id: string;
  ended: Ended;
  error?: string;
  report: Report | null;
  proposal: Proposal | null;
  tool_calls: number;
  usage: Usage;
  /** Everything the agent said and did, in order. This is the record of its reasoning. */
  log: LogStep[];
};

/**
 * A run in progress. It holds everything the next step needs, as plain data,
 * so a run can be carried one step at a time: one step is one answer of the
 * AI model plus the tools that answer asked for.
 */
export type RunState = {
  model_id: string;
  started_at: string;
  finished_at?: string;
  /** Which deployment of the app made the run, when the app knows it. */
  deployment?: string;
  messages: Message[];
  log: LogStep[];
  usage: Usage;
  tool_calls: number;
  model_turns: number;
  reminded: boolean;
  tools: ToolState;
  ended: Ended | null;
  error?: string;
};

export const LIMITS = { tool_calls: 40, model_turns: 45 } as const;

const TASK = "Test the first mandate against the payment policy and one year of payments. Propose a tighter mandate, show what it costs, and finish with submit_report.";
const CUT_OFF = "Your last answer was cut off at the length limit, so nothing in it was run. Use one tool per turn and keep what you say short.";

/** A new run, before its first step. No AI model is called here. */
export function startRun(modelId: string, now: string = new Date().toISOString(), deployment?: string): RunState {
  return {
    model_id: modelId,
    started_at: now,
    ...(deployment ? { deployment } : {}),
    messages: [{ role: "user", text: TASK }],
    log: [],
    usage: { input_tokens: 0, output_tokens: 0 },
    tool_calls: 0,
    model_turns: 0,
    reminded: false,
    tools: emptyToolState(),
    ended: null,
  };
}

function addUsage(total: Usage, more: Usage | undefined): Usage {
  if (!more) return total;
  const sum: Usage = { input_tokens: total.input_tokens + more.input_tokens, output_tokens: total.output_tokens + more.output_tokens };
  for (const key of ["cache_read_input_tokens", "cache_write_input_tokens"] as const) {
    if (total[key] !== undefined || more[key] !== undefined) sum[key] = (total[key] ?? 0) + (more[key] ?? 0);
  }
  return sum;
}

/**
 * Takes a run one step further: one answer of the AI model, then the tools it asked for.
 * The state given in is not changed. If the AI model fails, the error is thrown
 * and the run stays where it was, so the same step can be tried again.
 */
export async function stepRun(model: ModelPort, context: ToolContext, state: RunState, now: () => string = () => new Date().toISOString()): Promise<RunState> {
  if (state.ended !== null) return state;
  const end = (s: RunState, ended: Ended): RunState => ({ ...s, ended, finished_at: now() });
  if (state.model_turns >= LIMITS.model_turns) return end(state, "step_limit");

  const tools = createTools(context, state.tools);
  const turn = await model.next({ instructions: AGENT1_INSTRUCTIONS, messages: state.messages, tools: tools.specs });

  const messages = [...state.messages];
  const log = [...state.log];
  const record = (entry: LogEntry) => log.push({ step: log.length + 1, ...entry });
  let toolCalls = state.tool_calls;
  let reminded = state.reminded;
  const next = (): RunState => ({
    ...state,
    messages,
    log,
    usage: addUsage(state.usage, turn.usage),
    tool_calls: toolCalls,
    model_turns: state.model_turns + 1,
    reminded,
    tools: tools.state(),
  });
  const orLimit = (s: RunState): RunState => (s.model_turns >= LIMITS.model_turns ? end(s, "step_limit") : s);

  if (turn.note) record({ kind: "note", text: turn.note });
  if (turn.text.trim() !== "") record({ kind: "model_says", text: turn.text });

  if (turn.cut_off) {
    record({ kind: "note", text: "The answer was cut off at the length limit. Nothing in it was run." });
    messages.push({ role: "assistant", text: turn.text.trim() === "" ? "(cut off)" : turn.text, tool_calls: [] });
    messages.push({ role: "user", text: CUT_OFF });
    return orLimit(next());
  }

  messages.push({ role: "assistant", text: turn.text, tool_calls: turn.tool_calls });

  if (turn.tool_calls.length === 0) {
    if (reminded) return end(next(), "stopped_without_report");
    reminded = true;
    messages.push({ role: "user", text: "Use submit_report to finish, or go on with a tool." });
    return orLimit(next());
  }

  const results: { id: string; name: string; output: string }[] = [];
  for (const call of turn.tool_calls) {
    // Past the limit only submit_report still works, so the agent can always finish.
    const overLimit = toolCalls >= LIMITS.tool_calls && call.name !== "submit_report";
    const output = overLimit ? `You have used all ${LIMITS.tool_calls} tool calls. Finish with submit_report.` : tools.call(call.name, call.input);
    if (!overLimit) toolCalls += 1;
    record({ kind: "tool_call", tool: call.name, input: call.input, output });
    results.push({ id: call.id, name: call.name, output });
  }
  messages.push({ role: "tool", results });
  if (tools.report() !== null) return end(next(), "report");
  return orLimit(next());
}

/** What a run comes to, finished or not. */
export function toAgentRun(state: RunState): AgentRun {
  return {
    model_id: state.model_id,
    ended: state.ended ?? "stopped_without_report",
    ...(state.error ? { error: state.error } : {}),
    report: state.tools.report,
    proposal: state.tools.proposal,
    tool_calls: state.tool_calls,
    usage: state.usage,
    log: state.log,
  };
}

/** Runs Agent 1 from start to finish. It reads, tries checks and proposes. It cannot pay or change anything. */
export async function runAgent1(model: ModelPort, context: ToolContext): Promise<AgentRun> {
  let state = startRun(model.model_id);
  while (state.ended === null) {
    try {
      state = await stepRun(model, context, state);
    } catch (e) {
      state = { ...state, ended: "model_error", error: (e as Error).message };
    }
  }
  return toAgentRun(state);
}
