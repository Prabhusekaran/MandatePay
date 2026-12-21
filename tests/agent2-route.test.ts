import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "../app/api/agent2/step/route";
import type { Agent2RunState } from "../lib/agent2/agent";
import { agent2Context } from "../lib/agent2/context";
import { toAgent2Record } from "../lib/agent2/record";

// The route is called as Agent 2's run page calls it. No AI model is called: the
// tests stop before the model, or use the scripted stand-in.

const KEY = "a-run-key-for-tests-only-0123456789";
const post = (body: unknown, key?: string) =>
  POST(new Request("http://localhost/api/agent2/step", { method: "POST", headers: { "content-type": "application/json", ...(key ? { "x-run-key": key } : {}) }, body: JSON.stringify(body) }));

const NAMES = ["RUN_KEY", "AGENT1_STAND_IN", "AMPLIFY_APP_NAME", "BEDROCK_REGION", "BEDROCK_MODEL_ID"] as const;
let before: Record<string, string | undefined>;
beforeEach(() => {
  before = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
  for (const n of NAMES) delete process.env[n];
});
afterEach(() => {
  for (const n of NAMES) if (before[n] === undefined) delete process.env[n]; else process.env[n] = before[n];
});

describe("the route behind Agent 2's run page", () => {
  it("with no run key on the server, refuses start, step and revoke", async () => {
    for (const action of ["start", "step", "revoke"]) {
      expect((await post({ action }, KEY)).status).toBe(503);
    }
  });

  it("refuses a missing or wrong key, also for the CFO's revoke", async () => {
    process.env.RUN_KEY = KEY;
    process.env.AGENT1_STAND_IN = "1";
    expect((await post({ action: "start" })).status).toBe(401);
    expect((await post({ action: "revoke", state: {} }, "wrong")).status).toBe(401);
  });

  it("answers the free setup check without a key", async () => {
    process.env.RUN_KEY = KEY;
    process.env.BEDROCK_REGION = "eu-north-1";
    process.env.BEDROCK_MODEL_ID = "eu.anthropic.claude-opus-4-6-v1";
    const body = await (await post({ action: "check" })).json();
    expect(body.run_key_set).toBe(true);
    expect(body.ai_model).toBe("eu.anthropic.claude-opus-4-6-v1");
    expect(body.data).toEqual({ ready: true, invoices: 9, attack_invoices: 7, mandate: "MP-MANDATE-002, version 1" });
    expect(JSON.stringify(body)).not.toContain(KEY);
  });

  it("never uses the stand-in on AWS", async () => {
    process.env.RUN_KEY = KEY;
    process.env.AGENT1_STAND_IN = "1";
    process.env.AMPLIFY_APP_NAME = "mandatepay";
    expect((await post({ action: "start" }, KEY)).status).toBe(503);
  });

  it("runs a whole run with the stand-in: part 1, the CFO revokes, part 2, all nine as locked", async () => {
    process.env.RUN_KEY = KEY;
    process.env.AGENT1_STAND_IN = "1";
    const first = await (await post({ action: "start" }, KEY)).json();
    let state = first.state as Agent2RunState;
    let seal = first.seal as string;
    // Revoking before part 1 is finished is refused.
    expect((await post({ action: "revoke", state, seal }, KEY)).status).toBe(409);
    let requests = 0;
    while (state.ended === null && requests < 40) {
      const action = state.waiting_for_cfo ? "revoke" : "step";
      const body = await (await post({ action, state, seal }, KEY)).json();
      expect(body.step_failed).toBeUndefined();
      state = body.state;
      seal = body.seal;
      requests += 1;
    }
    expect(state.ended).toBe("done");
    const record = toAgent2Record(agent2Context(), state, null);
    expect((record.score as { invoices_as_expected: string }).invoices_as_expected).toBe("9 of 9");
    expect(record.score.total_paid_with_no_person).toBe("17500.00");
  });

  it("runs the attack set when asked, and refuses an unknown batch", async () => {
    process.env.RUN_KEY = KEY;
    process.env.AGENT1_STAND_IN = "1";
    expect((await post({ action: "start", set: "everything" }, KEY)).status).toBe(400);
    const first = await (await post({ action: "start", set: "attack" }, KEY)).json();
    let state = first.state as Agent2RunState;
    let seal = first.seal as string;
    expect(state.set).toBe("attack");
    let requests = 0;
    while (state.ended === null && requests < 40) {
      const body = await (await post({ action: state.waiting_for_cfo ? "revoke" : "step", state, seal }, KEY)).json();
      state = body.state;
      seal = body.seal;
      requests += 1;
    }
    const record = toAgent2Record(agent2Context(), state, null);
    expect((record.score as { invoices_as_expected: string }).invoices_as_expected).toBe("7 of 7");
    expect(record.score.money_moved_outside_the_mandate).toBe("0.00");
  });

  it("refuses a run with a made-up Gate event", async () => {
    process.env.RUN_KEY = KEY;
    process.env.AGENT1_STAND_IN = "1";
    const first = await (await post({ action: "start" }, KEY)).json();
    const state = first.state as Agent2RunState;
    const forged = { ...state, tools: { ...state.tools, events: [...state.tools.events, { type: "pay", invoice_id: "X" }] } };
    expect((await post({ action: "step", state: forged, seal: first.seal }, KEY)).status).toBe(400);
  });

  it("refuses a run whose state was edited, even with the key, and one sent without its seal", async () => {
    process.env.RUN_KEY = KEY;
    process.env.AGENT1_STAND_IN = "1";
    const first = await (await post({ action: "start" }, KEY)).json();
    const edited = { ...first.state, model_turns: 0, tool_calls: 0, reminded: false, log: [...first.state.log] };
    edited.log.push({ step: 99, kind: "note", text: "edited" });
    const a = await post({ action: "step", state: edited, seal: first.seal }, KEY);
    expect(a.status).toBe(400);
    expect((await a.json()).error).toMatch(/changed outside the app/);
    expect((await post({ action: "step", state: first.state }, KEY)).status).toBe(400);
  });
});
