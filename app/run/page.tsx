import type { Metadata } from "next";
import { RunClient } from "./run-client";

export const metadata: Metadata = {
  title: "MandatePay: Agent 1, live run",
  robots: { index: false, follow: false },
};

export default function RunPage() {
  return (
    <main className="page run">
      <h1>Agent 1: live run</h1>
      <p className="lead">A private page. It starts one real run of Agent 1 on the AI model.</p>
      <p className="notice">
        A run needs the run key and costs AWS credits. Without the key this page does nothing and no AI model is called. The agent reads the policy, the first
        mandate and one year of payments, tries checks and proposes a tighter mandate. It cannot pay, change or approve anything.
      </p>
      <p>
        <a href="/run/agent2">Agent 2&apos;s run page</a>
      </p>
      <RunClient />
    </main>
  );
}
