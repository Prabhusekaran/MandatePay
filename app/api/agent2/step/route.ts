import { createHash, timingSafeEqual } from "node:crypto";
import type { ModelPort } from "../../../../lib/agent1/agent";
import { bedrockModel, bedrockSettings } from "../../../../lib/agent1/bedrock";
import { AGENT2_LIMITS, cfoRevokes, startAgent2Run, stepAgent2Run } from "../../../../lib/agent2/agent";
import { agent2Context } from "../../../../lib/agent2/context";
import { readAgent2RunState } from "../../../../lib/agent2/run-state";
import { isAgent2Set } from "../../../../lib/agent2/sets";
import type { Agent2Set } from "../../../../lib/agent2/sets";
import { agent2StandIn, wellBehaved } from "../../../../lib/agent2/stand-in";

// Agent 2, one step per request. Nothing here is reachable without the run key,
// except "check", which calls no AI and tells only whether the app is set up.
// "revoke" is the CFO's step between the two parts; it calls no AI either.

const MAX_BODY_BYTES = 2_000_000;
const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const digest = (s: string) => createHash("sha256").update(s).digest();

/** The scripted stand-in is for a developer's machine only. On AWS it is never used. */
const standInAllowed = () => process.env.AGENT1_STAND_IN === "1" && !process.env.AMPLIFY_APP_NAME;

function keyProblem(given: string | null): { status: number; error: string } | null {
  const set = process.env.RUN_KEY ?? "";
  if (set.length < 16) return { status: 503, error: "No run key is set on the server, so live runs are switched off." };
  if (!given) return { status: 401, error: "A run key is needed." };
  if (!timingSafeEqual(digest(given), digest(set))) return { status: 401, error: "Wrong run key." };
  return null;
}

let connection: { id: string; model: ModelPort } | null = null;
function model(set: Agent2Set = "main"): ModelPort | null {
  if (standInAllowed()) return agent2StandIn(wellBehaved(set));
  const settings = bedrockSettings();
  if (!settings) return null;
  const id = `${settings.region}/${settings.modelId}`;
  if (connection?.id !== id) connection = { id, model: bedrockModel(settings) };
  return connection.model;
}

function check() {
  const settings = bedrockSettings();
  let data: { ready: boolean; invoices?: number; attack_invoices?: number; mandate?: string; error?: string };
  try {
    const c = agent2Context();
    data = {
      ready: true,
      invoices: c.invoices.filter((i) => i.invoice_id.startsWith("INV-A2-")).length,
      attack_invoices: c.invoices.filter((i) => i.invoice_id.startsWith("ATK-")).length,
      mandate: `${c.mandate.mandate_id}, version ${c.mandate.version}`,
    };
  } catch (e) {
    data = { ready: false, error: (e as Error).message };
  }
  return {
    run_key_set: (process.env.RUN_KEY ?? "").length >= 16,
    ai_model: standInAllowed() ? "scripted stand-in (no AI)" : (settings?.modelId ?? null),
    ai_region: settings?.region ?? null,
    data,
    limits: AGENT2_LIMITS,
    deployment: process.env.AMPLIFY_DEPLOYMENT_ID ?? null,
  };
}

export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return json(413, { error: "The run has grown too large to continue." });
  let body: { action?: unknown; state?: unknown; set?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json(400, { error: "The request could not be read." });
  }

  if (body.action === "check") return json(200, check());
  if (body.action !== "start" && body.action !== "step" && body.action !== "revoke") return json(400, { error: "Unknown action." });

  const problem = keyProblem(request.headers.get("x-run-key"));
  if (problem) return json(problem.status, { error: problem.error });

  const ai = model(isAgent2Set(body.set) ? body.set : isAgent2Set((body.state as { set?: unknown } | undefined)?.set) ? ((body.state as { set: Agent2Set }).set) : "main");
  if (!ai) return json(503, { error: "The app has no AI model connected (BEDROCK_REGION and BEDROCK_MODEL_ID are missing)." });
  const context = agent2Context();

  if (body.action === "start") {
    const set = body.set === undefined ? "main" : body.set;
    if (!isAgent2Set(set)) return json(400, { error: "Unknown batch." });
    return json(200, { state: startAgent2Run(ai.model_id, new Date().toISOString(), process.env.AMPLIFY_DEPLOYMENT_ID, set), limits: AGENT2_LIMITS });
  }

  let state;
  try {
    state = readAgent2RunState(body.state);
  } catch (e) {
    return json(400, { error: (e as Error).message });
  }

  if (body.action === "revoke") {
    try {
      return json(200, { state: cfoRevokes(context, state) });
    } catch (e) {
      return json(409, { error: (e as Error).message });
    }
  }

  state = { ...state, model_id: ai.model_id };
  try {
    return json(200, { state: await stepAgent2Run(ai, context, state) });
  } catch (e) {
    return json(200, { step_failed: true, error: (e as Error).message });
  }
}
