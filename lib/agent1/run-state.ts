import type { RunState } from "./agent";

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isCount = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < 10_000_000_000;

/**
 * Reads a run that comes back from the run page. The page only carries the run
 * between steps, so anything that does not look like a run is refused.
 */
export function readRunState(x: unknown): RunState {
  const bad = (what: string): never => {
    throw new Error(`This is not a run the app can continue: ${what}.`);
  };
  if (!isObject(x)) return bad("it is not an object");
  if (typeof x.model_id !== "string" || typeof x.started_at !== "string") bad("the start is missing");
  if (!Array.isArray(x.messages) || x.messages.length === 0 || x.messages.length > 200) bad("the conversation is missing or too long");
  if (!Array.isArray(x.log) || x.log.length > 600) bad("the record is missing or too long");
  if (!isCount(x.tool_calls) || !isCount(x.model_turns) || typeof x.reminded !== "boolean") bad("the counters are missing");
  if (!isObject(x.usage) || !isCount(x.usage.input_tokens) || !isCount(x.usage.output_tokens)) bad("the usage is missing");
  if (!isObject(x.tools) || !isObject(x.tools.tried)) bad("the tools' memory is missing");
  if (x.ended !== null && typeof x.ended !== "string") bad("the ending is unclear");
  for (const m of x.messages as unknown[]) {
    if (!isObject(m) || (m.role !== "user" && m.role !== "assistant" && m.role !== "tool")) bad("a message is malformed");
  }
  return x as unknown as RunState;
}
