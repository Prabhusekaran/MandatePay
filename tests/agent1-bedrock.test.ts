import { describe, expect, it } from "vitest";
import type { Message } from "../lib/agent1/agent";
import { bedrockModel, bedrockSettings, fromConverseOutput, MAX_TOKENS_PER_TURN, toConverseInput } from "../lib/agent1/bedrock";
import { estimateCostUsd } from "../lib/agent1/cost";
import { TOOL_SPECS } from "../lib/agent1/tools";

// No test here calls a model. The request and the answer are checked as data, and the sender is replaced.

const conversation: Message[] = [
  { role: "user", text: "Test the mandate." },
  { role: "assistant", text: "I read first.", tool_calls: [{ id: "t1", name: "read_policy", input: {} }] },
  { role: "tool", results: [{ id: "t1", name: "read_policy", output: "The policy." }] },
  { role: "assistant", text: "", tool_calls: [{ id: "t2", name: "count_by", input: { fact: "weekday" } }, { id: "t3", name: "count_by", input: "not an object" }] },
  { role: "tool", results: [{ id: "t2", name: "count_by", output: "{}" }, { id: "t3", name: "count_by", output: "" }] },
];
const args = { instructions: "You are Agent 1.", messages: conversation, tools: TOOL_SPECS };
const MODEL = "eu.anthropic.claude-opus-4-6-v1";

describe("the request sent to Amazon Bedrock", () => {
  const input = toConverseInput(MODEL, args, { cache: false });

  it("always sets the longest answer allowed, names the model and carries the instructions", () => {
    expect(input.inferenceConfig).toEqual({ maxTokens: MAX_TOKENS_PER_TURN });
    expect(MAX_TOKENS_PER_TURN).toBeLessThanOrEqual(2000);
    expect(input.modelId).toBe(MODEL);
    expect(input.system).toEqual([{ text: "You are Agent 1." }]);
  });

  it("offers exactly the agent's seven tools, each with its schema", () => {
    const tools = input.toolConfig!.tools!.map((t) => t.toolSpec!);
    expect(tools.map((t) => t.name)).toEqual(["read_policy", "read_mandate", "list_facts", "count_by", "try_check", "propose_mandate", "submit_report"]);
    for (const t of tools) expect((t.inputSchema!.json as { type: string }).type).toBe("object");
  });

  it("turns the conversation into alternating user and assistant messages, with tool results answering tool calls by id", () => {
    expect(input.messages!.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
    expect(input.messages![1].content).toEqual([{ text: "I read first." }, { toolUse: { toolUseId: "t1", name: "read_policy", input: {} } }]);
    expect(input.messages![2].content).toEqual([{ toolResult: { toolUseId: "t1", content: [{ text: "The policy." }] } }]);
    // An empty text is left out, a tool input that is not an object becomes an empty object, an empty result is never sent empty.
    expect(input.messages![3].content).toEqual([
      { toolUse: { toolUseId: "t2", name: "count_by", input: { fact: "weekday" } } },
      { toolUse: { toolUseId: "t3", name: "count_by", input: {} } },
    ]);
    expect(input.messages![4].content![1]).toEqual({ toolResult: { toolUseId: "t3", content: [{ text: "(empty)" }] } });
  });

  it("with the cache on, adds one cache point, after the newest message only", () => {
    const cached = toConverseInput(MODEL, args, { cache: true });
    const points = cached.messages!.map((m) => m.content!.filter((b) => "cachePoint" in b).length);
    expect(points).toEqual([0, 0, 0, 0, 1]);
    expect(cached.messages![4].content!.at(-1)).toEqual({ cachePoint: { type: "default" } });
    expect(JSON.stringify(input)).not.toContain("cachePoint");
  });
});

describe("the answer read from Amazon Bedrock", () => {
  it("reads what the model says, the tools it asks for and what the call used", () => {
    const turn = fromConverseOutput({
      stopReason: "tool_use",
      output: { message: { role: "assistant", content: [{ text: "One check." }, { toolUse: { toolUseId: "x1", name: "try_check", input: { check: { name: "c" } } } }] } },
      usage: { inputTokens: 1200, outputTokens: 80, totalTokens: 5280, cacheReadInputTokens: 4000, cacheWriteInputTokens: 0 },
    });
    expect(turn).toEqual({
      text: "One check.",
      tool_calls: [{ id: "x1", name: "try_check", input: { check: { name: "c" } } }],
      usage: { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 4000, cache_write_input_tokens: 0 },
    });
  });

  it("runs nothing from an answer that hit the length limit", () => {
    const turn = fromConverseOutput({
      stopReason: "max_tokens",
      output: { message: { role: "assistant", content: [{ text: "I propose" }, { toolUse: { toolUseId: "x2", name: "propose_mandate", input: {} } }] } },
    });
    expect(turn).toEqual({ text: "I propose", tool_calls: [], cut_off: true });
  });

  it("copes with an empty answer", () => {
    expect(fromConverseOutput({})).toEqual({ text: "", tool_calls: [] });
  });
});

describe("the connection", () => {
  const settings = { region: "eu-north-1", modelId: MODEL };
  const answer = { stopReason: "end_turn" as const, output: { message: { role: "assistant" as const, content: [{ text: "ok" }] } } };

  it("is only there when the app's Bedrock connection has given it a region and a model", () => {
    expect(bedrockSettings({})).toBeNull();
    expect(bedrockSettings({ BEDROCK_REGION: "eu-north-1" })).toBeNull();
    expect(bedrockSettings({ BEDROCK_REGION: "eu-north-1", BEDROCK_MODEL_ID: MODEL })).toEqual(settings);
  });

  it("sends a cache point, and goes on without one if the service refuses it", async () => {
    const sent: boolean[] = [];
    const model = bedrockModel(settings, async (input) => {
      const withCache = JSON.stringify(input).includes("cachePoint");
      sent.push(withCache);
      if (withCache) throw Object.assign(new Error("cachePoint is not allowed here"), { name: "ValidationException" });
      return answer;
    });
    const first = await model.next(args);
    expect(first.text).toBe("ok");
    expect(first.note).toMatch(/without one/);
    await model.next(args);
    expect(sent).toEqual([true, false, false]);
  });

  it("passes on any other failure in readable words, so the same step can be tried again", async () => {
    const model = bedrockModel(settings, async () => {
      throw Object.assign(new Error("Too many requests"), { name: "ThrottlingException" });
    });
    await expect(model.next(args)).rejects.toThrow("ThrottlingException: Too many requests");
  });
});

describe("the cost estimate", () => {
  it("adds up what was read, written and cached, in US dollars", () => {
    expect(estimateCostUsd({ input_tokens: 1_000_000, output_tokens: 0 })).toBe(5.5);
    expect(estimateCostUsd({ input_tokens: 0, output_tokens: 100_000, cache_read_input_tokens: 1_000_000, cache_write_input_tokens: 100_000 })).toBe(3.99);
  });
});
