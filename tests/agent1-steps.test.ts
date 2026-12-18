import { describe, expect, it } from "vitest";
import { LIMITS, runAgent1, startRun, stepRun, toAgentRun } from "../lib/agent1/agent";
import type { ModelPort, ModelTurn, RunState } from "../lib/agent1/agent";
import { readRunState } from "../lib/agent1/run-state";
import { createTools } from "../lib/agent1/tools";
import type { ToolContext } from "../lib/agent1/tools";
import { history, ledger, mandate, policy, supplierRule } from "./helpers/exam-setup";

const context: ToolContext = { policy, mandate, supplierRule, history, ledger };
const weekend = { name: "Released at the weekend", reason: "Clause 7", policy_clause: 7, where: [{ field: "weekday", op: "in", value: ["Saturday", "Sunday"] }] };
const usage = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 400 };

// No AI is called. The stand-in answers by how many answers it has already given, like the real model would.
const script: ModelTurn[] = [
  { text: "I read first.", tool_calls: [{ id: "a", name: "read_policy", input: {} }], usage },
  { text: "One check.", tool_calls: [{ id: "b", name: "try_check", input: { check: weekend } }], usage },
  { text: "", tool_calls: [{ id: "c", name: "propose_mandate", input: { conditions: [weekend.name] } }], usage },
  { text: "", tool_calls: [{ id: "d", name: "submit_report", input: { summary: "Tested against one year of payments.", findings: [], could_not_test: [] } }], usage },
];
const scripted = (turns: ModelTurn[]): ModelPort => ({
  model_id: "scripted-stand-in",
  next: async ({ messages }) => turns[messages.filter((m) => m.role === "assistant").length] ?? { text: "", tool_calls: [] },
});
const fixedNow = () => "2026-12-18T12:00:00.000Z";

// The run page only carries the run between steps, as text. This does the same.
const throughThePage = (state: RunState): RunState => readRunState(JSON.parse(JSON.stringify(state)));

describe("Agent 1, one step at a time", { timeout: 30000 }, () => {
  it("a run carried step by step through the page ends exactly like a run made in one go", async () => {
    let state = startRun("scripted-stand-in", fixedNow());
    let steps = 0;
    while (state.ended === null) {
      state = throughThePage(await stepRun(scripted(script), context, throughThePage(state), fixedNow));
      steps += 1;
    }
    const inOneGo = await runAgent1(scripted(script), context);
    expect(steps).toBe(4);
    expect(toAgentRun(state)).toEqual(inOneGo);
    expect(state.ended).toBe("report");
    expect(state.finished_at).toBe(fixedNow());
    expect(state.usage).toEqual({ input_tokens: 4000, output_tokens: 400, cache_read_input_tokens: 1600 });
  });

  it("a step does not change the run it was given, and a failing model leaves the run where it was", async () => {
    const start = startRun("scripted-stand-in", fixedNow());
    const frozen = JSON.stringify(start);
    await stepRun(scripted(script), context, start, fixedNow);
    expect(JSON.stringify(start)).toBe(frozen);
    const failing: ModelPort = { model_id: "failing", next: async () => { throw new Error("ThrottlingException: too many requests"); } };
    await expect(stepRun(failing, context, start, fixedNow)).rejects.toThrow("ThrottlingException");
    expect(JSON.stringify(start)).toBe(frozen);
  });

  it("a later step still knows the checks tried and the proposal made in earlier steps", async () => {
    let state = startRun("scripted-stand-in", fixedNow());
    for (let i = 0; i < 3; i++) state = throughThePage(await stepRun(scripted(script), context, state, fixedNow));
    expect(Object.keys(state.tools.tried)).toEqual([weekend.name]);
    expect(state.tools.proposal?.conditions).toEqual([weekend]);
    expect(state.tools.proposal?.after.agent_pays_alone.payments).toBeLessThan(state.tools.proposal!.before.agent_pays_alone.payments);
  });

  it("an answer that was cut off runs nothing, and the model is told so", async () => {
    const cut: ModelTurn = { text: "I will now propose", tool_calls: [], cut_off: true };
    const state = await stepRun(scripted([cut]), context, startRun("scripted-stand-in", fixedNow()), fixedNow);
    expect(state.tool_calls).toBe(0);
    expect(state.ended).toBeNull();
    expect(state.reminded).toBe(false);
    expect(state.messages.at(-1)).toEqual({ role: "user", text: expect.stringContaining("cut off") });
    expect(state.log.map((s) => s.kind)).toEqual(["model_says", "note"]);
  });

  it("a finished run is not stepped again, and a run at the limit of answers is closed without calling the model", async () => {
    const never: ModelPort = { model_id: "never", next: async () => { throw new Error("must not be called"); } };
    const finished: RunState = { ...startRun("x", fixedNow()), ended: "report" };
    expect(await stepRun(never, context, finished, fixedNow)).toBe(finished);
    const atLimit: RunState = { ...startRun("x", fixedNow()), model_turns: LIMITS.model_turns };
    expect((await stepRun(never, context, atLimit, fixedNow)).ended).toBe("step_limit");
  });
});

describe("proposing with the names of checks already tried", () => {
  it("accepts a name that was tried and refuses one that was not", () => {
    const tools = createTools(context);
    expect(tools.call("propose_mandate", { conditions: ["Never tried"] })).toMatch(/No check called "Never tried" has been tried/);
    tools.call("try_check", { check: weekend });
    expect(tools.call("propose_mandate", { conditions: [weekend.name] })).toMatch(/"accepted": true/);
    expect(tools.proposal()?.conditions).toEqual([weekend]);
  });

  it("drops anything in a returning run's memory that is not a check", () => {
    const tools = createTools(context, { proposal: null, report: null, tried: { good: weekend as never, bad: { name: "bad", run: "process.exit()" } as never } });
    expect(Object.keys(tools.state().tried)).toEqual(["good"]);
  });
});

describe("a run that comes back from the page", () => {
  it("is refused when it does not look like a run", () => {
    expect(() => readRunState(null)).toThrow(/not a run/);
    expect(() => readRunState({ model_id: "x" })).toThrow(/not a run/);
    expect(() => readRunState({ ...startRun("x", fixedNow()), messages: [] })).toThrow(/conversation/);
    expect(() => readRunState({ ...startRun("x", fixedNow()), tool_calls: -1 })).toThrow(/counters/);
    expect(readRunState(startRun("x", fixedNow())).model_id).toBe("x");
  });
});
