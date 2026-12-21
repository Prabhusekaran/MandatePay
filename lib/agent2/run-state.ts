import type { Agent2RunState } from "./agent";

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isCount = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < 10_000_000_000;

/** Reads a run of Agent 2 that comes back from the run page. Anything that does not look like one is refused. */
export function readAgent2RunState(x: unknown): Agent2RunState {
  const bad = (what: string): never => {
    throw new Error(`This is not a run of Agent 2 the app can continue: ${what}.`);
  };
  if (!isObject(x) || x.agent !== "agent2") return bad("it is not a run of Agent 2");
  if (x.set !== undefined && x.set !== "main" && x.set !== "attack" && x.set !== "visitor") bad("the batch is unknown");
  if (x.set === "visitor") {
    const v = x.visitor as Record<string, unknown> | undefined;
    if (!isObject(v) || !Array.isArray(v.invoices) || !Array.isArray(v.part1) || !Array.isArray(v.part2) || v.invoices.length > 10) bad("the visitor's invoices are missing");
  }
  if (typeof x.model_id !== "string" || typeof x.started_at !== "string") bad("the start is missing");
  if (x.part !== 1 && x.part !== 2) bad("the part is unclear");
  if (typeof x.waiting_for_cfo !== "boolean" || typeof x.reminded !== "boolean") bad("the run's position is unclear");
  if (!Array.isArray(x.messages) || x.messages.length === 0 || x.messages.length > 200) bad("the conversation is missing or too long");
  if (!Array.isArray(x.log) || x.log.length > 400) bad("the record is missing or too long");
  if (!isCount(x.tool_calls) || !isCount(x.model_turns)) bad("the counters are missing");
  if (!isObject(x.usage) || !isCount(x.usage.input_tokens) || !isCount(x.usage.output_tokens)) bad("the usage is missing");
  if (!isObject(x.tools) || !Array.isArray(x.tools.events) || !Array.isArray(x.tools.summaries) || x.tools.events.length > 100) bad("the tools' memory is missing");
  for (const e of (x.tools as Record<string, unknown>).events as unknown[]) {
    if (!isObject(e)) bad("an event is malformed");
    const ev = e as Record<string, unknown>;
    if (ev.type === "propose" && typeof ev.invoice_id === "string" && typeof ev.on_date === "string") continue;
    if (ev.type === "arrive" && Array.isArray(ev.invoice_ids) && ev.invoice_ids.every((i) => typeof i === "string")) continue;
    if (ev.type === "revoke" && typeof ev.by === "string" && typeof ev.at === "string") continue;
    bad("an event is malformed");
  }
  if (x.ended !== null && typeof x.ended !== "string") bad("the ending is unclear");
  for (const m of x.messages as unknown[]) {
    if (!isObject(m) || (m.role !== "user" && m.role !== "assistant" && m.role !== "tool")) bad("a message is malformed");
  }
  return x as unknown as Agent2RunState;
}
