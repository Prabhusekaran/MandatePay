import { createHash, timingSafeEqual } from "node:crypto";
import type { ModelPort } from "../../../../lib/agent1/agent";
import { bedrockModel, bedrockSettings } from "../../../../lib/agent1/bedrock";
import { AGENT2_LIMITS, cfoRevokes, startAgent2Run, stepAgent2Run } from "../../../../lib/agent2/agent";
import type { Agent2RunState } from "../../../../lib/agent2/agent";
import { agent2Context } from "../../../../lib/agent2/context";
import { readAgent2RunState } from "../../../../lib/agent2/run-state";
import { sealMatches, sealOf } from "../../../../lib/agent2/seal";
import { isAgent2Set } from "../../../../lib/agent2/sets";
import type { Agent2RunSet } from "../../../../lib/agent2/sets";
import { agent2StandIn, proposesWhatArrived, wellBehaved } from "../../../../lib/agent2/stand-in";
import type { Agent2Context } from "../../../../lib/agent2/tools";
import { buildVisitorBatch } from "../../../../lib/agent2/visitor";
import { dailyLimit, PUBLIC_LIMITS } from "../../../../lib/public/daily-limit";

// Agent 2, one step per request.
// - "check" calls no AI and needs no key.
// - With the run key, every batch can be run (the private run page).
// - Without a key, only a visitor's own batch can be run, and only inside the
//   daily limit for visitors (security section, T3). Each AI answer counts.
// - Every state the server hands out is sealed; a step continues only a state
//   whose seal matches, so a visitor cannot edit a run between steps.

const MAX_BODY_BYTES = 2_000_000;
const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const digest = (s: string) => createHash("sha256").update(s).digest();

/** The scripted stand-in is for a developer's machine only. On AWS it is never used. */
const standInAllowed = () => process.env.AGENT1_STAND_IN === "1" && !process.env.AMPLIFY_APP_NAME;
const runKey = () => process.env.RUN_KEY ?? "";

/** null: no key given. true: right key. false: wrong key. */
function keyGiven(given: string | null): boolean | null {
  if (!given) return null;
  return runKey().length >= 16 && timingSafeEqual(digest(given), digest(runKey()));
}

let connection: { id: string; model: ModelPort } | null = null;
function model(set: Agent2RunSet): ModelPort | null {
  if (standInAllowed()) return set === "visitor" ? proposesWhatArrived() : agent2StandIn(wellBehaved(set));
  const settings = bedrockSettings();
  if (!settings) return null;
  const id = `${settings.region}/${settings.modelId}`;
  if (connection?.id !== id) connection = { id, model: bedrockModel(settings) };
  return connection.model;
}

function contextFor(state: Pick<Agent2RunState, "set" | "visitor">): Agent2Context {
  const base = agent2Context();
  return state.set === "visitor" && state.visitor ? { mandate: base.mandate, invoices: state.visitor.invoices } : base;
}

const sealed = (state: Agent2RunState, extra: Record<string, unknown> = {}) => ({ state, seal: sealOf(state, runKey()), ...extra });

async function check() {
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
  const limit = dailyLimit();
  let visitors: { enabled: boolean; runs_per_day: number; runs_left_today: number; answers_left_today: number } | { enabled: false; error: string };
  try {
    const used = await limit.peek();
    visitors = {
      enabled: limit.enabled && runKey().length >= 16 && settings !== null,
      runs_per_day: PUBLIC_LIMITS.runs_per_day,
      runs_left_today: Math.max(0, PUBLIC_LIMITS.runs_per_day - used.runs),
      answers_left_today: Math.max(0, PUBLIC_LIMITS.answers_per_day - used.answers),
    };
  } catch {
    visitors = { enabled: false, error: "The daily counter could not be read." };
  }
  return {
    run_key_set: runKey().length >= 16,
    ai_model: standInAllowed() ? "scripted stand-in (no AI)" : (settings?.modelId ?? null),
    ai_region: settings?.region ?? null,
    data,
    limits: AGENT2_LIMITS,
    visitors,
    deployment: process.env.AMPLIFY_DEPLOYMENT_ID ?? null,
  };
}

export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return json(413, { error: "The run has grown too large to continue." });
  let body: { action?: unknown; state?: unknown; seal?: unknown; set?: unknown; rows?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json(400, { error: "The request could not be read." });
  }

  if (body.action === "check") return json(200, await check());
  if (body.action !== "start" && body.action !== "step" && body.action !== "revoke") return json(400, { error: "Unknown action." });
  if (runKey().length < 16) return json(503, { error: "No run key is set on the server, so live runs are switched off." });

  const key = keyGiven(request.headers.get("x-run-key"));
  if (key === false) return json(401, { error: "Wrong run key." });
  const keyed = key === true;

  // Which batch, and the state to continue.
  let state: Agent2RunState | null = null;
  let set: Agent2RunSet;
  if (body.action === "start") {
    set = body.set === undefined ? "main" : (body.set as Agent2RunSet);
    if (!isAgent2Set(set) && set !== "visitor") return json(400, { error: "Unknown batch." });
  } else {
    try {
      state = readAgent2RunState(body.state);
    } catch (e) {
      return json(400, { error: (e as Error).message });
    }
    if (!sealMatches(body.state, body.seal, runKey())) return json(400, { error: "This run was changed outside the app, so it cannot be continued." });
    set = state.set ?? "main";
  }

  // Without a key: only a visitor's own batch.
  if (!keyed && set !== "visitor") return json(401, { error: "A run key is needed." });

  const ai = model(set);
  if (!ai) return json(503, { error: "The app has no AI model connected (BEDROCK_REGION and BEDROCK_MODEL_ID are missing)." });

  if (body.action === "start") {
    let visitor;
    if (set === "visitor") {
      const built = buildVisitorBatch(body.rows, agent2Context().mandate);
      if ("error" in built) return json(400, { error: built.error });
      visitor = built.batch;
    }
    if (!keyed) {
      const taken = await dailyLimit().take("run");
      if (!taken.ok) return json(429, { error: taken.reason, limit_reached: true });
    }
    const fresh = startAgent2Run(ai.model_id, new Date().toISOString(), process.env.AMPLIFY_DEPLOYMENT_ID, set, visitor);
    return json(200, sealed(fresh, { limits: AGENT2_LIMITS }));
  }

  const current = state as Agent2RunState;
  const context = contextFor(current);

  if (body.action === "revoke") {
    try {
      return json(200, sealed(cfoRevokes(context, current)));
    } catch (e) {
      return json(409, { error: (e as Error).message });
    }
  }

  if (current.ended !== null || current.waiting_for_cfo) return json(200, sealed(current));
  if (!keyed) {
    const taken = await dailyLimit().take("answer");
    if (!taken.ok) return json(429, { error: taken.reason, limit_reached: true });
  }
  try {
    return json(200, sealed(await stepAgent2Run(ai, context, { ...current, model_id: ai.model_id })));
  } catch (e) {
    return json(200, { step_failed: true, error: (e as Error).message });
  }
}
