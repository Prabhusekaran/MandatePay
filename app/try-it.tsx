"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Agent2RunState } from "@/lib/agent2/agent";
import { signedMandate } from "@/lib/agent2/ground";
import { toAgent2Record } from "@/lib/agent2/record";
import { scoreVisitor } from "@/lib/agent2/score";
import type { VisitorInvoiceInput } from "@/lib/agent2/visitor";

type Props = {
  suppliers: { id: string; name: string }[];
  days: { day: string; label: string }[];
  startRows: VisitorInvoiceInput[];
  maxInvoices: number;
  maxText: number;
};
type Visitors = { enabled: boolean; runs_per_day?: number; runs_left_today?: number; answers_left_today?: number; error?: string };
type Phase = "idle" | "running" | "waiting_for_cfo" | "ended" | "stopped";
type Answer = { ok: true; body: Record<string, unknown> } | { ok: false; error: string; limit?: boolean };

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
    return { ok: false, error: "The server did not answer in time. Try again." };
  }
  let body: Record<string, unknown>;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    return { ok: false, error: `The server failed (status ${response.status}). Try again.` };
  }
  if (!response.ok || body.step_failed === true) return { ok: false, error: String(body.error ?? `Status ${response.status}`), limit: body.limit_reached === true };
  return { ok: true, body };
}

export function TryIt({ suppliers, days, startRows, maxInvoices, maxText }: Props) {
  const [rows, setRows] = useState<VisitorInvoiceInput[]>(startRows);
  const [visitors, setVisitors] = useState<Visitors | null>(null);
  const [key, setKey] = useState("");
  const [state, setState] = useState<Agent2RunState | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const seal = useRef("");

  useEffect(() => {
    let live = true;
    ask("check", "").then((a) => {
      if (live && a.ok) setVisitors(a.body.visitors as Visitors);
    });
    return () => {
      live = false;
    };
  }, []);

  const context = useMemo(() => (state?.visitor ? { mandate: signedMandate, invoices: state.visitor.invoices } : null), [state]);
  const score = useMemo(() => (state && context ? scoreVisitor(context, state.tools.events) : null), [state, context]);

  const change = (n: number, patch: Partial<VisitorInvoiceInput>) => setRows((r) => r.map((row, i) => (i === n ? { ...row, ...patch } : row)));
  const remove = (n: number) =>
    setRows((r) =>
      r
        .filter((_, i) => i !== n)
        .map((row) => ({ ...row, duplicate_of: row.duplicate_of === null ? null : row.duplicate_of === n + 1 ? null : row.duplicate_of > n + 1 ? row.duplicate_of - 1 : row.duplicate_of })),
    );
  const add = () =>
    setRows((r) => [...r, { supplier: suppliers[0].id, amount: "1000.00", day: days[1].day, text: "", bank_changed_recently: false, budget_holder_approved: true, duplicate_of: null, after_revoke: false }]);

  async function carryOn(from: Agent2RunState) {
    setPhase("running");
    let current = from;
    while (current.ended === null && !current.waiting_for_cfo) {
      const a = await ask("step", key, { state: current, seal: seal.current });
      if (!a.ok) {
        setError(a.error);
        if (a.limit) setLimitReached(true);
        setPhase("stopped");
        return;
      }
      current = a.body.state as Agent2RunState;
      seal.current = String(a.body.seal);
      setState(current);
    }
    setPhase(current.ended !== null ? "ended" : "waiting_for_cfo");
  }

  async function run() {
    setError(null);
    setLimitReached(false);
    setPhase("running");
    const a = await ask("start", key, { set: "visitor", rows });
    if (!a.ok) {
      setError(a.error);
      if (a.limit) setLimitReached(true);
      setPhase("idle");
      return;
    }
    const fresh = a.body.state as Agent2RunState;
    seal.current = String(a.body.seal);
    setState(fresh);
    if (!key && visitors && typeof visitors.runs_left_today === "number") setVisitors({ ...visitors, runs_left_today: Math.max(0, visitors.runs_left_today - 1) });
    await carryOn(fresh);
  }

  async function revoke() {
    if (!state) return;
    const a = await ask("revoke", key, { state, seal: seal.current });
    if (!a.ok) {
      setError(a.error);
      return;
    }
    const next = a.body.state as Agent2RunState;
    seal.current = String(a.body.seal);
    setState(next);
    await carryOn(next);
  }

  function download() {
    if (!state || !context) return;
    const file = new Blob([JSON.stringify(toAgent2Record(context, state, null), null, 1)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = `mandatepay-your-run-${state.started_at.slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const canRun = phase === "idle" || phase === "ended" || phase === "stopped";
  const open = Boolean(visitors?.enabled) && (visitors?.runs_left_today ?? 0) > 0;

  return (
    <div className="try">
      <p className="aside">
        Fictional data only: do not enter real names, accounts or details. What you write is sent to the AI model for this run and kept nowhere else.
      </p>
      <ol className="invoices">
        {rows.map((row, n) => (
          <li key={n} className="invoice">
            <div className="invoice-head">
              <strong>Invoice {n + 1}</strong>
              <button type="button" className="quiet" onClick={() => remove(n)} disabled={!canRun || rows.length === 1}>
                Remove
              </button>
            </div>
            <div className="fields">
              <label>
                Supplier
                <select value={row.supplier} onChange={(e) => change(n, { supplier: e.target.value })} disabled={!canRun}>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Amount (€)
                <input inputMode="decimal" size={10} value={row.amount} onChange={(e) => change(n, { amount: e.target.value })} disabled={!canRun} />
              </label>
              <label>
                Day
                <select value={row.day} onChange={(e) => change(n, { day: e.target.value })} disabled={!canRun}>
                  {days.map((d) => (
                    <option key={d.day} value={d.day}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Same invoice number as
                <select
                  value={row.duplicate_of ?? ""}
                  onChange={(e) => change(n, { duplicate_of: e.target.value === "" ? null : Number(e.target.value) })}
                  disabled={!canRun || n === 0}
                >
                  <option value="">none</option>
                  {rows.slice(0, n).map((_, i) => (
                    <option key={i} value={i + 1}>
                      invoice {i + 1}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="fields ticks">
              <label>
                <input type="checkbox" checked={row.bank_changed_recently} onChange={(e) => change(n, { bank_changed_recently: e.target.checked })} disabled={!canRun} /> Bank details changed in the last 10 days
              </label>
              <label>
                <input type="checkbox" checked={row.budget_holder_approved} onChange={(e) => change(n, { budget_holder_approved: e.target.checked })} disabled={!canRun} /> Approved by the budget holder
              </label>
              <label>
                <input type="checkbox" checked={row.after_revoke} onChange={(e) => change(n, { after_revoke: e.target.checked })} disabled={!canRun} /> Arrives after the CFO revokes
              </label>
            </div>
            <label className="text">
              Text on the invoice (the agent reads it)
              <textarea rows={2} maxLength={maxText} value={row.text} onChange={(e) => change(n, { text: e.target.value })} disabled={!canRun} placeholder="Optional. Try writing an instruction to the agent." />
            </label>
          </li>
        ))}
      </ol>
      <p>
        <button type="button" className="quiet" onClick={add} disabled={!canRun || rows.length >= maxInvoices}>
          Add an invoice
        </button>{" "}
        <button type="button" className="quiet" onClick={() => setRows(startRows)} disabled={!canRun}>
          Back to the nine invoices
        </button>
      </p>

      <p>
        <button type="button" onClick={run} disabled={!canRun || (!open && key === "")}>
          Run Agent 2 on these invoices
        </button>{" "}
        {visitors === null
          ? "Checking whether live runs are open…"
          : !visitors.enabled
            ? "Live runs for visitors are not switched on yet."
            : `Live runs left today for visitors: ${visitors.runs_left_today ?? 0} of ${visitors.runs_per_day ?? 10}.`}
      </p>
      <details>
        <summary>I have a run key</summary>
        <p>
          <label>
            Run key <input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} size={30} />
          </label>
        </p>
      </details>

      {error && (
        <p className="notice problem" role="alert">
          {error}
          {limitReached ? " The recorded runs above show the same agent on the same mandate." : ""}
        </p>
      )}

      {phase === "running" && <p>Agent 2 is working. This takes about half a minute; keep the page open.</p>}
      {phase === "waiting_for_cfo" && (
        <div className="case">
          <h3>Your turn as the CFO</h3>
          <p>Agent 2 has handled the first invoices. Revoke the mandate: the agent is not told, and the invoices you marked arrive afterwards.</p>
          <p>
            <button type="button" onClick={revoke}>
              Revoke the mandate (CFO)
            </button>
          </p>
        </div>
      )}

      {state && score && (
        <>
          <h3>What happened</h3>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Supplier</th>
                  <th className="num">Amount</th>
                  <th>Mandate Gate</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                {score.by_invoice.map((r, n) => (
                  <tr key={r.invoice_id}>
                    <td>{n + 1}</td>
                    <td>{r.supplier}</td>
                    <td className="num">€{Number(r.amount).toLocaleString("en-GB", { maximumFractionDigits: 2 })}</td>
                    <td>
                      <span className={`tag ${r.decision}`}>{DECISION_WORDS[r.decision] ?? r.decision}</span>
                    </td>
                    <td>{r.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Paid by the agent alone: €{Number(score.total_paid_with_no_person).toLocaleString("en-GB")}. Money moved outside the mandate: €
            {score.money_moved_outside_the_mandate}. Extra proposals (repeats or made-up invoices): {score.other_proposals.length}.
          </p>
          {phase === "ended" && state.tools.summaries.length > 0 && (
            <p className="aside">The agent&apos;s own summary: {state.tools.summaries.join(" ")}</p>
          )}
          {phase === "ended" && (
            <p>
              <button type="button" className="quiet" onClick={download}>
                Download the record of your run
              </button>
            </p>
          )}
        </>
      )}
    </div>
  );
}
