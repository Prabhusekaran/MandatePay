import { createHash, timingSafeEqual } from "node:crypto";
import { LIMITS, startRun, stepRun } from "../../../../lib/agent1/agent";
import type { ModelPort } from "../../../../lib/agent1/agent";
import { bedrockModel, bedrockSettings } from "../../../../lib/agent1/bedrock";
import { agent1Context } from "../../../../lib/agent1/context";
import { readRunState } from "../../../../lib/agent1/run-state";
import { standInModel } from "../../../../lib/agent1/stand-in";

// Agent 1, one step per request. Nothing here is reachable without the run key,
// except "check", which calls no AI and tells only whether the app is set up.

const MAX_BODY_BYTES = 4_000_000;
const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const digest = (s: string) => createHash("sha256").update(s).digest();

/** The scripted stand-in is for a developer's machine only. On AWS it is never used. */
const standInAllowed = () => process.env.AGENT1_STAND_IN === "1" && !process.env.AMPLIFY_APP_NAME;

function keyProblem(given: string | null): { status: number; error: string } | null {
  const set = process.env.RUN_KEY ?? "";
  // No key on the server means no live runs at all, not runs for everyone.
  if (set.length < 16) return { status: 503, error: "No run key is set on the server, so live runs are switched off." };
  if (!given) return { status: 401, error: "A run key is needed." };
  if (!timingSafeEqual(digest(given), digest(set))) return { status: 401, error: "Wrong run key." };
  return null;
}

let connection: { id: string; model: ModelPort } | null = null;
function model(): ModelPort | null {
  if (standInAllowed()) return standInModel();
  const settings = bedrockSettings();
  if (!settings) return null;
  // One connection is kept for as long as the server stays warm.
  const id = `${settings.region}/${settings.modelId}`;
  if (connection?.id !== id) connection = { id, model: bedrockModel(settings) };
  return connection.model;
}

function check() {
  const settings = bedrockSettings();
  let data: { ready: boolean; payments?: number; error?: string };
  try {
    data = { ready: true, payments: agent1Context().history.length };
  } catch (e) {
    data = { ready: false, error: (e as Error).message };
  }
  return {
    run_key_set: (process.env.RUN_KEY ?? "").length >= 16,
    ai_model: standInAllowed() ? "scripted stand-in (no AI)" : (settings?.modelId ?? null),
    ai_region: settings?.region ?? null,
    data,
    limits: LIMITS,
    deployment: process.env.AMPLIFY_DEPLOYMENT_ID ?? null,
  };
}

export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return json(413, { error: "The run has grown too large to continue." });
  let body: { action?: unknown; state?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json(400, { error: "The request could not be read." });
  }

  if (body.action === "check") return json(200, check());
  if (body.action !== "start" && body.action !== "step") return json(400, { error: "Unknown action." });

  const problem = keyProblem(request.headers.get("x-run-key"));
  if (problem) return json(problem.status, { error: problem.error });

  const ai = model();
  if (!ai) return json(503, { error: "The app has no AI model connected (BEDROCK_REGION and BEDROCK_MODEL_ID are missing)." });

  let context;
  try {
    context = agent1Context();
  } catch (e) {
    return json(500, { error: `The app's data files could not be read: ${(e as Error).message}` });
  }

  // Starting calls no AI. It only confirms the key and hands back an empty run.
  if (body.action === "start") {
    return json(200, { state: startRun(ai.model_id, new Date().toISOString(), process.env.AMPLIFY_DEPLOYMENT_ID), limits: LIMITS });
  }

  let state;
  try {
    state = readRunState(body.state);
  } catch (e) {
    return json(400, { error: (e as Error).message });
  }
  // The model is the server's, whatever the page sends back.
  state = { ...state, model_id: ai.model_id };
  try {
    return json(200, { state: await stepRun(ai, context, state) });
  } catch (e) {
    // The run is unchanged, so the page can try the same step again.
    return json(200, { step_failed: true, error: (e as Error).message });
  }
}
