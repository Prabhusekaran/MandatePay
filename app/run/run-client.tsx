"use client";

import { useEffect, useRef, useState } from "react";
import type { LogStep, RunState } from "@/lib/agent1/agent";
import { estimateCostUsd } from "@/lib/agent1/cost";
import { toRecord } from "@/lib/agent1/record";

type Setup = {
  run_key_set: boolean;
  ai_model: string | null;
  ai_region: string | null;
  data: { ready: boolean; payments?: number; error?: string };
  limits: { tool_calls: number; model_turns: number };
  deployment: string | null;
};
type Limits = Setup["limits"];
type Phase = "idle" | "running" | "paused" | "ended";
type Answer = { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

const ENDINGS: Record<string, string> = {
  report: "The agent finished and handed in its report.",
  step_limit: "The run was stopped at the step limit before the agent handed in a report.",
  stopped_without_report: "The agent stopped without handing in a report.",
  model_error: "The run ended because the AI model failed.",
};

async function ask(action: string, key: string, payload: Record<string, unknown> = {}): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch("/api/agent1/step", {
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
  const input = entry.input as { check?: { name?: string }; fact?: string } | null;
  const about = input?.check?.name ?? input?.fact ?? "";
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

export function RunClient() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [key, setKey] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [state, setState] = useState<RunState | null>(null);
  const [limits, setLimits] = useState<Limits | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const stop = useRef(false);

  // Leaving the page loses a run that has not been downloaded, so the browser asks first.
  const unsaved = state !== null && !saved;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  async function checkSetup() {
    setBusy(true);
    setError(null);
    const answer = await ask("check", "");
    setBusy(false);
    if (answer.ok) setSetup(answer.body as unknown as Setup);
    else setError(answer.error);
  }

  async function carryOn(from: RunState) {
    stop.current = false;
    setPhase("running");
    setError(null);
    let current = from;
    while (current.ended === null) {
      if (stop.current) {
        setPhase("paused");
        return;
      }
      const answer = await ask("step", key, { state: current });
      if (!answer.ok) {
        setError(answer.error);
        setPhase("paused");
        return;
      }
      current = answer.body.state as RunState;
      setState(current);
      setSaved(false);
    }
    setPhase("ended");
  }

  async function start() {
    setBusy(true);
    setError(null);
    const answer = await ask("start", key);
    setBusy(false);
    if (!answer.ok) {
      setError(answer.error);
      return;
    }
    const fresh = answer.body.state as RunState;
    setLimits(answer.body.limits as Limits);
    setState(fresh);
    setSaved(false);
    await carryOn(fresh);
  }

  function download() {
    if (!state) return;
    const file = new Blob([JSON.stringify(toRecord(state, limits), null, 1)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = `agent1-run-${state.started_at.slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}.json`;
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
  const report = state?.tools.report ?? null;
  const proposal = state?.tools.proposal ?? null;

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
          <li>The year of payments: {setup.data.ready ? `ready, ${count(setup.data.payments ?? 0)} payments` : `not readable: ${setup.data.error}`}</li>
          <li>
            Limits per run: {setup.limits.tool_calls} tool calls, {setup.limits.model_turns} answers of the model
          </li>
        </ul>
      )}

      <h2>2. Start a run</h2>
      {phase === "idle" && (
        <>
          <p>
            <label>
              Run key{" "}
              <input type="password" value={key} onChange={(event) => setKey(event.target.value)} autoComplete="off" spellCheck={false} size={36} />
            </label>
          </p>
          <p>
            <label>
              <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} /> I know that this run is paid from the AWS credits
              (about 35 US cents, measured on three runs on 18 December 2026).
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
      {error && (
        <p className="notice problem" role="alert">
          {error}
        </p>
      )}

      {state && (
        <>
          <h2>3. The run</h2>
          <ul className="facts">
            <li>AI model: {state.model_id}</li>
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
              {report && (
                <>
                  <p className="what">{report.summary}</p>
                  {report.findings.length > 0 && (
                    <ul className="facts">
                      {report.findings.map((finding, i) => (
                        <li key={i}>
                          <strong>{finding.check_name}</strong>
                          {finding.policy_clause === null ? " (the policy is silent)" : ` (clause ${finding.policy_clause})`}: {finding.why}
                        </li>
                      ))}
                    </ul>
                  )}
                  {report.could_not_test.length > 0 && (
                    <>
                      <p className="aside">What the agent says it could not test</p>
                      <ul className="facts">
                        {report.could_not_test.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}
              {proposal && (
                <p>
                  Proposed mandate: the agent pays alone up to EUR {proposal.agent_pays_alone_up_to}, with {proposal.conditions.length} conditions. The agent
                  would pay {count(proposal.after.agent_pays_alone.payments)} payments alone ({proposal.after.agent_pays_alone.share_of_payments}% of all
                  payments), against {count(proposal.before.agent_pays_alone.payments)} ({proposal.before.agent_pays_alone.share_of_payments}%) under the first
                  mandate. Tested against one year of payments.
                </p>
              )}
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
