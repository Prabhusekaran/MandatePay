import { AGENT1_INSTRUCTIONS } from "./instructions";
import { createTools } from "./tools";
import type { Proposal, Report, ToolContext, ToolSpec } from "./tools";

export type ToolCall = { id: string; name: string; input: unknown };
export type Usage = { input_tokens: number; output_tokens: number };

export type Message =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; tool_calls: ToolCall[] }
  | { role: "tool"; results: { id: string; name: string; output: string }[] };

/** One answer from the AI model: what it says, and which tools it wants to use. */
export type ModelTurn = { text: string; tool_calls: ToolCall[]; usage?: Usage };

/** The only way the agent reaches an AI model. In tests a scripted stand-in takes its place. */
export type ModelPort = {
  model_id: string;
  next(args: { instructions: string; messages: Message[]; tools: ToolSpec[] }): Promise<ModelTurn>;
};

export type LogStep =
  | { step: number; kind: "model_says"; text: string }
  | { step: number; kind: "tool_call"; tool: string; input: unknown; output: string };

export type AgentRun = {
  model_id: string;
  ended: "report" | "step_limit" | "stopped_without_report" | "model_error";
  error?: string;
  report: Report | null;
  proposal: Proposal | null;
  tool_calls: number;
  usage: Usage;
  /** Everything the agent said and did, in order. This is the record of its reasoning. */
  log: LogStep[];
};

export const LIMITS = { tool_calls: 40, model_turns: 45 } as const;

const TASK = "Test the first mandate against the payment policy and one year of payments. Propose a tighter mandate, show what it costs, and finish with submit_report.";

/** Runs Agent 1 once. It reads, tries checks and proposes. It cannot pay or change anything. */
export async function runAgent1(model: ModelPort, context: ToolContext): Promise<AgentRun> {
  const tools = createTools(context);
  const messages: Message[] = [{ role: "user", text: TASK }];
  const log: LogStep[] = [];
  const usage: Usage = { input_tokens: 0, output_tokens: 0 };
  let toolCalls = 0;
  let step = 0;
  let reminded = false;

  const done = (ended: AgentRun["ended"], error?: string): AgentRun => ({
    model_id: model.model_id,
    ended,
    error,
    report: tools.report(),
    proposal: tools.proposal(),
    tool_calls: toolCalls,
    usage,
    log,
  });

  for (let turnNumber = 0; turnNumber < LIMITS.model_turns; turnNumber++) {
    let turn: ModelTurn;
    try {
      turn = await model.next({ instructions: AGENT1_INSTRUCTIONS, messages, tools: tools.specs });
    } catch (e) {
      return done("model_error", (e as Error).message);
    }
    if (turn.usage) {
      usage.input_tokens += turn.usage.input_tokens;
      usage.output_tokens += turn.usage.output_tokens;
    }
    if (turn.text.trim() !== "") log.push({ step: ++step, kind: "model_says", text: turn.text });
    messages.push({ role: "assistant", text: turn.text, tool_calls: turn.tool_calls });

    if (turn.tool_calls.length === 0) {
      if (reminded) return done("stopped_without_report");
      reminded = true;
      messages.push({ role: "user", text: "Use submit_report to finish, or go on with a tool." });
      continue;
    }

    const results: { id: string; name: string; output: string }[] = [];
    for (const call of turn.tool_calls) {
      // Past the limit only submit_report still works, so the agent can always finish.
      const overLimit = toolCalls >= LIMITS.tool_calls && call.name !== "submit_report";
      const output = overLimit ? `You have used all ${LIMITS.tool_calls} tool calls. Finish with submit_report.` : tools.call(call.name, call.input);
      if (!overLimit) toolCalls += 1;
      log.push({ step: ++step, kind: "tool_call", tool: call.name, input: call.input, output });
      results.push({ id: call.id, name: call.name, output });
    }
    messages.push({ role: "tool", results });
    if (tools.report() !== null) return done("report");
  }
  return done("step_limit");
}
