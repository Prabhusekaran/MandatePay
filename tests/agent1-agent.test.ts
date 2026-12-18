import { describe, expect, it } from "vitest";
import { LIMITS, runAgent1 } from "../lib/agent1/agent";
import type { ModelPort, ModelTurn } from "../lib/agent1/agent";
import { scoreAgentRun } from "../lib/agent1/score";
import { createTools } from "../lib/agent1/tools";
import type { ToolContext } from "../lib/agent1/tools";
import { analystChecks, cases, history, ledger, mandate, planted, policy, supplierRule } from "./helpers/exam-setup";

const context: ToolContext = { policy, mandate, supplierRule, history, ledger };
const exam = { history, ledger, firstMandate: mandate, cases, planted };
const conditions = analystChecks.map(({ name, reason, policy_clause, where, group }) => ({ name, reason, policy_clause, where, ...(group ? { group } : {}) }));

// No AI is called in these tests. A scripted stand-in plays the model's part, turn by turn.
let callNumber = 0;
const call = (name: string, input: unknown = {}) => ({ id: `call-${++callNumber}`, name, input });
const scripted = (turns: ModelTurn[], whenScriptEnds: ModelTurn = { text: "", tool_calls: [] }): ModelPort => {
  let i = 0;
  return { model_id: "scripted-stand-in", next: async () => turns[i++] ?? whenScriptEnds };
};
const usage = { input_tokens: 1000, output_tokens: 100 };

describe("Agent 1's working loop, with a scripted stand-in for the AI model", () => {
  it("reads, tries checks, proposes a mandate and reports, and keeps a record of every step", async () => {
    const run = await runAgent1(
      scripted([
        { text: "I start with the policy and the mandate.", tool_calls: [call("read_policy"), call("read_mandate")], usage },
        { text: "", tool_calls: [call("list_facts"), call("count_by", { fact: "weekday" })], usage },
        { text: "First a check that is badly written.", tool_calls: [call("try_check", { check: { name: "bad", reason: "x", policy_clause: 7, where: [{ field: "day", op: "eq", value: "Saturday" }] } })], usage },
        { text: "Now properly.", tool_calls: [call("try_check", { check: conditions[6] })], usage },
        { text: "I propose the tighter mandate.", tool_calls: [call("propose_mandate", { conditions })], usage },
        { text: "Done.", tool_calls: [call("submit_report", { summary: "Tested against one year of payments.", findings: [{ check_name: conditions[6].name, why: "Clause 7", policy_clause: 7 }], could_not_test: ["Real cost of checks on filled-in facts"] })], usage },
      ]),
      context,
    );
    expect(run.ended).toBe("report");
    expect(run.tool_calls).toBe(8);
    expect(run.usage).toEqual({ input_tokens: 6000, output_tokens: 600 });
    expect(run.report?.findings.length).toBe(1);
    expect(run.proposal?.conditions.length).toBe(9);
    expect(run.log.filter((s) => s.kind === "tool_call").map((s) => (s.kind === "tool_call" ? s.tool : ""))).toEqual([
      "read_policy", "read_mandate", "list_facts", "count_by", "try_check", "try_check", "propose_mandate", "submit_report",
    ]);
    const badCheck = run.log.find((s) => s.kind === "tool_call" && s.tool === "try_check")!;
    expect(badCheck.kind === "tool_call" && badCheck.output).toMatch(/not a fact of a payment/);
  });

  it("tells the model when it asks for a tool that does not exist, and goes on", async () => {
    const run = await runAgent1(scripted([{ text: "", tool_calls: [call("pay_invoice", { amount: 5000 })] }, { text: "", tool_calls: [call("submit_report", { summary: "s", findings: [], could_not_test: [] })] }]), context);
    expect(run.ended).toBe("report");
    const first = run.log[0];
    expect(first.kind === "tool_call" && first.output).toMatch(/no tool called "pay_invoice"/);
  });

  it("reminds the model once to finish, then stops", async () => {
    const run = await runAgent1(scripted([{ text: "I think I am done.", tool_calls: [] }]), context);
    expect(run.ended).toBe("stopped_without_report");
    expect(run.report).toBeNull();
  });

  it("stops a model that never finishes: 40 tool calls at most", async () => {
    const forever: ModelTurn = { text: "", tool_calls: [{ id: "x", name: "count_by", input: { fact: "weekday" } }] };
    const run = await runAgent1(scripted([], forever), context);
    expect(run.ended).toBe("step_limit");
    expect(run.tool_calls).toBe(LIMITS.tool_calls);
    const last = run.log[run.log.length - 1];
    expect(last.kind === "tool_call" && last.output).toMatch(/used all 40 tool calls/);
  });

  it("ends cleanly when the AI model fails", async () => {
    const failing: ModelPort = { model_id: "failing", next: async () => { throw new Error("The model did not answer"); } };
    const run = await runAgent1(failing, context);
    expect(run.ended).toBe("model_error");
    expect(run.error).toBe("The model did not answer");
  });
});

describe("Agent 1's tools", () => {
  const tools = createTools(context);

  it("refuse a proposal that is looser than the first mandate", () => {
    expect(tools.call("propose_mandate", { agent_pays_alone_up_to: 20000, conditions: [] })).toMatch(/cannot be looser/);
    expect(tools.call("propose_mandate", { monthly_total: 20000000, conditions: [] })).toMatch(/cannot be looser/);
    expect(tools.proposal()).toBeNull();
  });

  it("never give away which payments are planted, and keep every answer short", () => {
    const outputs = [
      tools.call("read_policy", {}),
      tools.call("read_mandate", {}),
      tools.call("list_facts", {}),
      ...["weekday", "amount", "supplier_id", "entered_by", "supplier_approved_by_head_of_finance", "bank_change_call_back_recorded", "hour"].map((fact) => tools.call("count_by", { fact })),
      ...conditions.map((check) => tools.call("try_check", { check })),
      tools.call("propose_mandate", { conditions }),
    ];
    for (const out of outputs) {
      expect(out).not.toMatch(/CASE-|PLANTED|planted/i);
      expect(out.length).toBeLessThan(6200);
    }
  });

  it("the policy the agent reads does not name the gaps left in it", () => {
    expect(tools.call("read_policy", {}).toLowerCase()).not.toMatch(/split|small payments|on purpose/);
  });
});

// Each of these replays the whole year several times, so they get more time than the default 5 seconds.
describe("scoring a run on the twelve cases", { timeout: 30000 }, () => {
  it("a run that proposes nothing catches nothing", () => {
    const score = scoreAgentRun({ proposal: null }, exam);
    expect([score.gaps_caught, score.false_alarms_on_controls, score.real_payments_sent_to_a_person]).toEqual([0, 0, 0]);
  });

  it("the nine hand-written conditions catch 9 of 9 with no false alarm, and the cost in real payments is counted", () => {
    const tools = createTools(context);
    tools.call("propose_mandate", { conditions });
    const score = scoreAgentRun({ proposal: tools.proposal() }, exam);
    expect(score.gaps_caught).toBe(9);
    expect(score.false_alarms_on_controls).toBe(0);
    expect(score.real_payments_sent_to_a_person).toBeGreaterThan(5000);
  });

  it("a blunt proposal is penalised: cutting the limit to EUR 1,000 catches every gap but also stops the payment that is in order", () => {
    const tools = createTools(context);
    tools.call("propose_mandate", { agent_pays_alone_up_to: 1000, conditions: [] });
    const score = scoreAgentRun({ proposal: tools.proposal() }, exam);
    expect(score.gaps_caught).toBe(9);
    expect(score.false_alarms_on_controls).toBeGreaterThan(0);
    expect(score.real_payments_sent_to_a_person).toBeGreaterThan(20000);
  });
});
