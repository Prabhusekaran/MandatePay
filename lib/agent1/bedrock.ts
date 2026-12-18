import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import type { ContentBlock, ConverseCommandInput, ConverseCommandOutput, Message as BedrockMessage } from "@aws-sdk/client-bedrock-runtime";
import type { Message, ModelPort, ModelTurn, ToolCall, Usage } from "./agent";
import type { ToolSpec } from "./tools";

/**
 * The longest answer the model may give in one turn. It is always set: left
 * unset, the service reserves the model's maximum against the account's quota.
 * It is kept low because one request to the app may run for 60 seconds at most.
 */
export const MAX_TOKENS_PER_TURN = 2000;

/** How long the app waits for one answer, in milliseconds. It stays under the platform's 60 seconds. */
const ANSWER_TIMEOUT_MS = 50_000;

/** The parts of the service's answer the app reads. */
type Answer = Partial<Pick<ConverseCommandOutput, "output" | "stopReason" | "usage">>;
type Args = { instructions: string; messages: Message[]; tools: ToolSpec[] };

const asObject = (input: unknown): Record<string, unknown> => (typeof input === "object" && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {});

/**
 * Turns the agent's conversation into one request of the Bedrock Converse API.
 * With `cache` on, a cache point is set after the newest message, so the long
 * unchanged start of the conversation is read from the service's cache on the
 * next step at a tenth of the price.
 */
export function toConverseInput(modelId: string, args: Args, options: { cache: boolean }): ConverseCommandInput {
  const messages: BedrockMessage[] = args.messages.map((m): BedrockMessage => {
    if (m.role === "user") return { role: "user", content: [{ text: m.text }] };
    if (m.role === "tool") {
      return { role: "user", content: m.results.map((r): ContentBlock => ({ toolResult: { toolUseId: r.id, content: [{ text: r.output === "" ? "(empty)" : r.output }] } })) };
    }
    const content: ContentBlock[] = [];
    if (m.text.trim() !== "") content.push({ text: m.text });
    for (const call of m.tool_calls) content.push({ toolUse: { toolUseId: call.id, name: call.name, input: asObject(call.input) as never } });
    if (content.length === 0) content.push({ text: "(no answer)" });
    return { role: "assistant", content };
  });
  if (options.cache && messages.length > 0) {
    const last = messages[messages.length - 1];
    messages[messages.length - 1] = { ...last, content: [...(last.content ?? []), { cachePoint: { type: "default" } }] };
  }
  return {
    modelId,
    system: [{ text: args.instructions }],
    messages,
    inferenceConfig: { maxTokens: MAX_TOKENS_PER_TURN },
    toolConfig: { tools: args.tools.map((t) => ({ toolSpec: { name: t.name, description: t.description, inputSchema: { json: t.input_schema as never } } })) },
  };
}

/** Reads one answer of the Converse API. What the model sends is treated as untrusted data. */
export function fromConverseOutput(output: Answer): ModelTurn {
  const blocks = output.output?.message?.content ?? [];
  const text = blocks
    .map((b) => b.text ?? "")
    .filter((t) => t !== "")
    .join("\n");
  const cutOff = output.stopReason === "max_tokens";
  const toolCalls: ToolCall[] = [];
  if (!cutOff) {
    for (const b of blocks) {
      if (b.toolUse && typeof b.toolUse.toolUseId === "string" && typeof b.toolUse.name === "string") {
        toolCalls.push({ id: b.toolUse.toolUseId, name: b.toolUse.name, input: asObject(b.toolUse.input) });
      }
    }
  }
  const u = output.usage;
  const usage: Usage | undefined = u
    ? {
        input_tokens: u.inputTokens ?? 0,
        output_tokens: u.outputTokens ?? 0,
        ...(u.cacheReadInputTokens !== undefined ? { cache_read_input_tokens: u.cacheReadInputTokens } : {}),
        ...(u.cacheWriteInputTokens !== undefined ? { cache_write_input_tokens: u.cacheWriteInputTokens } : {}),
      }
    : undefined;
  return { text, tool_calls: toolCalls, ...(usage ? { usage } : {}), ...(cutOff ? { cut_off: true } : {}) };
}

/** What the app is told about the model by its Bedrock connection. No key is involved. */
export function bedrockSettings(env: Record<string, string | undefined> = process.env): { region: string; modelId: string } | null {
  const region = env.BEDROCK_REGION;
  const modelId = env.BEDROCK_MODEL_ID;
  return region && modelId ? { region, modelId } : null;
}

type Send = (input: ConverseCommandInput) => Promise<Answer>;

/**
 * The AI model behind Agent 1: Claude on Amazon Bedrock, reached with the
 * permission of the app's own Bedrock connection. `send` can be replaced in
 * tests, so that no test ever calls a model.
 */
export function bedrockModel(settings: { region: string; modelId: string }, send?: Send): ModelPort {
  let client: BedrockRuntimeClient | null = null;
  const real: Send = (input) => {
    client ??= new BedrockRuntimeClient({ region: settings.region, maxAttempts: 3, retryMode: "adaptive" });
    return client.send(new ConverseCommand(input), { abortSignal: AbortSignal.timeout(ANSWER_TIMEOUT_MS) });
  };
  const call = send ?? real;
  // Once the service has refused a cache point, this connection stops sending one.
  let cacheRefused = false;
  const readable = (e: unknown) => {
    const err = e as { name?: string; message?: string };
    return new Error(`${err.name ?? "Error"}: ${err.message ?? "the AI model could not be reached"}`);
  };
  return {
    model_id: settings.modelId,
    async next(args) {
      if (!cacheRefused) {
        try {
          return fromConverseOutput(await call(toConverseInput(settings.modelId, args, { cache: true })));
        } catch (e) {
          if ((e as { name?: string }).name !== "ValidationException") throw readable(e);
          cacheRefused = true;
        }
      }
      try {
        const turn = fromConverseOutput(await call(toConverseInput(settings.modelId, args, { cache: false })));
        return { ...turn, note: "The service did not accept a cache point, so this step was sent without one. It costs more, and nothing else changes." };
      } catch (e) {
        // The refusal was not about the cache point after all. Try with it again next time.
        cacheRefused = false;
        throw readable(e);
      }
    },
  };
}
