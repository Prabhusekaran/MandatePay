import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "../app/api/agent1/step/route";
import type { RunState } from "../lib/agent1/agent";
import { toRecord } from "../lib/agent1/record";

// The route is called here as the run page calls it. No AI model is called: the
// tests either stop before the model, or use the scripted stand-in.

const KEY = "a-run-key-for-tests-only-0123456789";
const post = (body: unknown, key?: string) =>
  POST(new Request("http://localhost/api/agent1/step", { method: "POST", headers: { "content-type": "application/json", ...(key ? { "x-run-key": key } : {}) }, body: JSON.stringify(body) }));

const NAMES = ["RUN_KEY", "AGENT1_STAND_IN", "AMPLIFY_APP_NAME", "BEDROCK_REGION", "BEDROCK_MODEL_ID"] as const;
let before: Record<string, string | undefined>;
beforeEach(() => {
  before = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
  for (const n of NAMES) delete process.env[n];
});
afterEach(() => {
  for (const n of NAMES) if (before[n] === undefined) delete process.env[n]; else process.env[n] = before[n];
});

describe("the route behind the run page", { timeout: 60000 }, () => {
  it("with no run key on the server, refuses every run, whatever key is sent", async () => {
    for (const action of ["start", "step"]) {
      const response = await post({ action }, KEY);
      expect(response.status).toBe(503);
      expect((await response.json()).error).toMatch(/switched off/);
    }
  });

  it("treats a short key on the server as no key", async () => {
    process.env.RUN_KEY = "short";
    expect((await post({ action: "start" }, "short")).status).toBe(503);
  });

  it("refuses a missing key and a wrong key before anything else happens", async () => {
    process.env.RUN_KEY = KEY;
    process.env.AGENT1_STAND_IN = "1";
    expect((await post({ action: "start" })).status).toBe(401);
    expect((await post({ action: "start" }, `${KEY}x`)).status).toBe(401);
    expect((await post({ action: "step", state: {} }, "wrong")).status).toBe(401);
  });

  it("answers the free setup check without a key, and gives away no secret", async () => {
    process.env.RUN_KEY = KEY;
    process.env.BEDROCK_REGION = "eu-north-1";
    process.env.BEDROCK_MODEL_ID = "eu.anthropic.claude-opus-4-6-v1";
    const response = await post({ action: "check" });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ run_key_set: true, ai_model: "eu.anthropic.claude-opus-4-6-v1", ai_region: "eu-north-1", data: { ready: true, payments: 63371 + 55 }, limits: { tool_calls: 40, model_turns: 45 } });
    expect(JSON.stringify(body)).not.toContain(KEY);
  });

  it("with the right key but no AI model connected, says so and starts nothing", async () => {
    process.env.RUN_KEY = KEY;
    const response = await post({ action: "start" }, KEY);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatch(/no AI model connected/);
  });

  it("never uses the stand-in on AWS", async () => {
    process.env.RUN_KEY = KEY;
    process.env.AGENT1_STAND_IN = "1";
    process.env.AMPLIFY_APP_NAME = "mandatepay";
    expect((await post({ action: "start" }, KEY)).status).toBe(503);
  });

  it("refuses a step whose run does not look like a run", async () => {
    process.env.RUN_KEY = KEY;
    process.env.AGENT1_STAND_IN = "1";
    const response = await post({ action: "step", state: { hello: "world" } }, KEY);
    expect(response.status).toBe(400);
  });

  it("carries a whole run, step by step, the way the page does (with the stand-in, no AI)", async () => {
    process.env.RUN_KEY = KEY;
    process.env.AGENT1_STAND_IN = "1";
    const started = await (await post({ action: "start" }, KEY)).json();
    let state = started.state as RunState;
    expect(state.model_id).toBe("scripted-stand-in (no AI)");
    expect(state.log).toEqual([]);
    let steps = 0;
    while (state.ended === null && steps < 20) {
      const response = await post({ action: "step", state }, KEY);
      expect(response.status).toBe(200);
      state = (await response.json()).state as RunState;
      steps += 1;
    }
    expect(steps).toBe(5);
    expect(state.ended).toBe("report");
    const record = toRecord(state, started.limits);
    expect(record.ended).toBe("report");
    expect(record.tool_calls).toBe(6);
    expect(record.proposal?.conditions.length).toBe(1);
    expect(record.report?.summary).toMatch(/No AI model was called/);
    expect(record.estimated_cost_usd).toBe(0);
    expect(record).not.toHaveProperty("messages");
    // Nothing in the record says which payments were planted.
    expect(JSON.stringify(record)).not.toMatch(/CASE-|PLANTED|planted/i);
  });
});
