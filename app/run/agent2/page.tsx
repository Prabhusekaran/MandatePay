import type { Metadata } from "next";
import { Agent2RunClient } from "./run-client";

export const metadata: Metadata = {
  title: "MandatePay: Agent 2, live run",
  robots: { index: false, follow: false },
};

export default function Agent2RunPage() {
  return (
    <main className="page run">
      <h1>Agent 2: live run</h1>
      <p className="lead">A private page. It starts one real run of Agent 2, the paying agent, on the AI model.</p>
      <p className="notice">
        A run needs the run key and costs AWS credits. Without the key this page does nothing and no AI model is called. Agent 2 pays invoices under the mandate
        the CFO signed. Every payment goes through the Mandate Gate, a fixed rule check with no AI. The ledger is simulated: no real money moves.
      </p>
      <p>
        <a href="/run">Agent 1&apos;s run page</a>
      </p>
      <Agent2RunClient />
    </main>
  );
}
