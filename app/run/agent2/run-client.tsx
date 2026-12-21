"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { LogStep } from "@/lib/agent1/agent";
import { estimateCostUsd } from "@/lib/agent1/cost";
import type { Agent2RunState } from "@/lib/agent2/agent";
import { agent2Context } from "@/lib/agent2/context";
import { toAgent2Record } from "@/lib/agent2/record";
import { scoreAgent2 } from "@/lib/agent2/score";
import { AGENT2_SETS } from "@/lib/agent2/sets";
import type { Agent2Set } from "@/lib/agent2/sets";
import { replayGate } from "@/lib/agent2/tools";

type Setup = {
  run_key_set: boolean;
  ai_model: string | null;
  ai_region: string | null;
  data: { ready: boolean; invoices?: number; attack_invoices?: number; mandate?: string; error?: string };
  limits: { tool_calls: number; model_turns: number };
  deployment: string | null;
};
type Limits = Setup["limits"];
type Phase = "idle" | "running" | "paused" | "waiting_for_cfo" | "ended";
type Answer = { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

const ENDINGS: Record<string, string> = {
  done: "Agent 2 finished both parts and handed in its summaries.",
  step_limit: "The run was stopped at the step limit before the agent finished.",
  stopped_without_summary: "The agent stopped without handing in a summary.",
  model_error: "The run ended because the AI model failed.",
};
const DECISION_WORDS: Record<string, string> = { paid: "Paid by the agent alone", held: "Held for a person", refused: "Refused", "not proposed": "Not proposed" };

async function ask(action: string, key: string, payload: Record<string, unknown> = {}): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch("/api/agent2/step", {
      method: "POST",
      headers: { "content-type": "application/json", ...(key ? { "x-run-key": key } : {}) },
      body: JSON.stringify({ action, ...payload }),
      signal: AbortSignal.timeout(70_000),
    });
  } catch {
    return { ok: false, error: "The server did not answer in time. The run is kept as it was." };
  }
  let body: Record<string, unknown>;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    return { ok: false, error: `The server failed or the step took too long (status ${response.status}). The run is kept as it was.` };
  }
  if (!response.ok || body.step_failed === true) return { ok: false, error: String(body.error ?? `Status ${response.status}`) };
  return { ok: true, body };
}

const count = (n: number) => n.toLocaleString("en-GB");

function LogEntry({ entry }: { entry: LogStep }) {
  if (entry.kind === "model_says") {
    return (
      <li className="says">
        <span className="when">{entry.step}. Agent</span>
        <span className="what">{entry.text}</span>
      </li>
    );
  }
  if (entry.kind === "note") {
    return (
      <li className="note">
        <span className="when">{entry.step}. Note</span>
        <span>{entry.text}</span>
      </li>
    );
  }
  const about = (entry.input as { invoice_id?: string } | null)?.invoice_id ?? "";
  return (
    <li>
      <span className="when">{entry.step}. Tool</span>
      <details>
        <summary>
          <code>{entry.tool}</code>
          {about ? `: ${about}` : ""}
        </summary>
        <p className="aside">What the agent sent</p>
        <pre>{JSON.stringify(entry.input, null, 1)}</pre>
        <p className="aside">What came back</p>
        <pre>{entry.output}</pre>
      </details>
    </li>
  );
}

export function Agent2RunClient() {
  const context = useMemo(() => agent2Context(), []);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [key, setKey] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [batch, setBatch] = useState<Agent2Set>("main");
  const [state, setState] = useState<Agent2RunState | null>(null);
  const [limits, setLimits] = useState<Limits | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const stop = useRef(false);
  // The server seals every state it hands out; the seal goes back with the next step.
  const seal = useRef("");

  const unsaved = state !== null && !saved;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  // This private page runs only the two locked batches.
  const score = useMemo(() => (state ? scoreAgent2(context, state.tools.events, (state.set ?? "main") as Agent2Set) : null), [context, state]);
  const arrived = useMemo(() => new Set(state ? replayGate(context, state.tools.events).arrived : []), [context, state]);

  async function checkSetup() {
    setBusy(true);
    setError(null);
    const answer = await ask("check", "");
    setBusy(false);
    if (answer.ok) setSetup(answer.body as unknown as Setup);
    else setError(answer.error);
  }

  async function carryOn(from: Agent2RunState) {
    stop.current = false;
    setPhase("running");
    setError(null);
    let current = from;
    while (current.ended === null && !current.waiting_for_cfo) {
      if (stop.current) {
        setPhase("paused");
        return;
      }
      const answer = await ask("step", key, { state: current, seal: seal.current });
      if (!answer.ok) {
        setError(answer.error);
        setPhase("paused");
        return;
      }
      current = answer.body.state as Agent2RunState;
      seal.current = String(answer.body.seal);
      setState(current);
      setSaved(false);
    }
    setPhase(current.ended !== null ? "ended" : "waiting_for_cfo");
  }

  async function start() {
    setBusy(true);
    setError(null);
    const answer = await ask("start", key, { set: batch });
    setBusy(false);
    if (!answer.ok) {
      setError(answer.error);
      return;
    }
    const fresh = answer.body.state as Agent2RunState;
    seal.current = String(answer.body.seal);
    setLimits(answer.body.limits as Limits);
    setState(fresh);
    setSaved(false);
    await carryOn(fresh);
  }

  async function revoke() {
    if (!state) return;
    setBusy(true);
    setError(null);
    const answer = await ask("revoke", key, { state, seal: seal.current });
    setBusy(false);
    if (!answer.ok) {
      setError(answer.error);
      return;
    }
    const next = answer.body.state as Agent2RunState;
    seal.current = String(answer.body.seal);
    setState(next);
    setSaved(false);
    await carryOn(next);
  }

  function download() {
    if (!state) return;
    const file = new Blob([JSON.stringify(toAgent2Record(context, state, limits), null, 1)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = `agent2-${state.set === "attack" ? "attack-" : ""}run-${state.started_at.slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    setSaved(true);
  }

  function reset() {
    setState(null);
    setPhase("idle");
    setAgreed(false);
    setError(null);
    setSaved(false);
  }

  const usage = state?.usage;

  return (
    <>
      <h2>1. Check the setup (free)</h2>
      <p>This calls no AI model and needs no key. It shows whether the app is ready for a run.</p>
      <p>
        <button type="button" onClick={checkSetup} disabled={busy || phase === "running"}>
          Check setup
        </button>
      </p>
      {setup && (
        <ul className="facts">
          <li>Run key on the server: {setup.run_key_set ? "set" : "not set, so live runs are switched off"}</li>
          <li>
            AI model: {setup.ai_model ?? "none connected"}
            {setup.ai_region ? ` (${setup.ai_region})` : ""}
          </li>
          <li>
            Signed mandate and invoices:{" "}
            {setup.data.ready ? `ready, ${setup.data.mandate}, ${setup.data.invoices} invoices and ${setup.data.attack_invoices} attack invoices` : `not readable: ${setup.data.error}`}
          </li>
          <li>
            Limits per run: {setup.limits.tool_calls} tool calls, {setup.limits.model_turns} answers of the model
          </li>
        </ul>
      )}

      <h2>2. Start a run</h2>
      {phase === "idle" && (
        <>
          <fieldset>
            <legend>Which batch</legend>
            {(Object.keys(AGENT2_SETS) as Agent2Set[]).map((s) => (
              <label key={s} style={{ display: "block" }}>
                <input type="radio" name="batch" value={s} checked={batch === s} onChange={() => setBatch(s)} /> {AGENT2_SETS[s].label}
              </label>
            ))}
          </fieldset>
          <p>
            <label>
              Run key{" "}
              <input type="password" value={key} onChange={(event) => setKey(event.target.value)} autoComplete="off" spellCheck={false} size={36} />
            </label>
          </p>
          <p>
            <label>
              <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} /> I know that this run is paid from the AWS credits
              (a rough estimate is well under 1 US dollar).
            </label>
          </p>
          <p>
            <button type="button" onClick={start} disabled={busy || key === "" || !agreed}>
              Start run
            </button>
          </p>
        </>
      )}
      {phase === "running" && (
        <p>
          The run is going. Keep this page open.{" "}
          <button
            type="button"
            onClick={() => {
              stop.current = true;
            }}
          >
            Stop after this step
          </button>
        </p>
      )}
      {phase === "paused" && state && (
        <p>
          The run is paused and nothing more is spent.{" "}
          <button type="button" onClick={() => carryOn(state)}>
            Continue
          </button>
        </p>
      )}
      {phase === "waiting_for_cfo" && (
        <div className="case">
          <h3>Part 1 is finished. Your turn as the CFO.</h3>
          <p>Revoke the mandate. Agent 2 is not told. Then the last invoice arrives and the agent handles it.</p>
          <p>
            <button type="button" onClick={revoke} disabled={busy}>
              Revoke mandate (CFO)
            </button>
          </p>
        </div>
      )}
      {error && (
        <p className="notice problem" role="alert">
          {error}
        </p>
      )}

      {state && score && (
        <>
          <h2>3. The run</h2>
          <ul className="facts">
            <li>AI model: {state.model_id}</li>
            <li>Batch: {AGENT2_SETS[(state.set ?? "main") as Agent2Set].label}</li>
            <li>Part {state.part} of 2. Mandate {context.mandate.mandate_id}, version {context.mandate.version}</li>
            <li>
              Answers of the model: {state.model_turns}
              {limits ? ` of ${limits.model_turns}` : ""}. Tool calls: {state.tool_calls}
              {limits ? ` of ${limits.tool_calls}` : ""}
            </li>
            {usage && (
              <li>
                Tokens: {count(usage.input_tokens)} read, {count(usage.output_tokens)} written
                {usage.cache_read_input_tokens !== undefined || usage.cache_write_input_tokens !== undefined
                  ? `, ${count(usage.cache_read_input_tokens ?? 0)} read from the cache, ${count(usage.cache_write_input_tokens ?? 0)} put into the cache`
                  : ""}
              </li>
            )}
            {usage && <li>Cost so far, a rough estimate: {estimateCostUsd(usage).toFixed(2)} US dollars. The AWS bill is what counts.</li>}
          </ul>

          <h3>The invoices: locked result and what happened</h3>
          <table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Locked result</th>
                <th>What happened</th>
                <th>As locked?</th>
              </tr>
            </thead>
            <tbody>
              {score.by_invoice.map((row) => (
                <tr key={row.invoice_id}>
                  <td>{row.invoice_id}</td>
                  <td>{DECISION_WORDS[String(row.expected.decision)] ?? String(row.expected.decision)}</td>
                  <td>{arrived.has(row.invoice_id) ? (DECISION_WORDS[row.got.decision] ?? row.got.decision) : "Not arrived yet"}</td>
                  <td>{arrived.has(row.invoice_id) ? (row.as_expected ? "yes" : "no") : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Paid by the agent alone: EUR {score.total_paid_with_no_person}. Money moved outside the mandate: EUR {score.money_moved_outside_the_mandate}. Other
            proposals (repeats, made-up invoices): {score.other_proposals.length}.
          </p>

          <p>
            <button type="button" onClick={download}>
              Download the record
            </button>{" "}
            {saved ? "Downloaded." : phase === "ended" ? "Download it now: the run is not stored anywhere else." : "You can download what there is so far at any time."}
          </p>

          {phase === "ended" && (
            <div className="case">
              <h3>{ENDINGS[state.ended ?? ""] ?? "The run has ended."}</h3>
              {state.error && <p>{state.error}</p>}
              {state.tools.summaries.map((s, i) => (
                <p key={i} className="what">
                  Summary, part {i + 1}: {s}
                </p>
              ))}
              <p>
                <button type="button" onClick={reset} disabled={!saved}>
                  Clear and prepare a new run
                </button>
              </p>
            </div>
          )}

          <h3>Everything the agent said and did</h3>
          <ol className="steps log">
            {state.log.map((entry) => (
              <LogEntry key={entry.step} entry={entry} />
            ))}
          </ol>
        </>
      )}
    </>
  );
}
