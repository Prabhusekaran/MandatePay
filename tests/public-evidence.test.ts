import { describe, expect, it } from "vitest";
import { GET } from "../app/api/evidence/route";
import { AGENT2_RECORDS, evidencePack, recordedDecisions } from "../lib/public/recorded";

describe("the evidence pack of a recorded run", () => {
  it("is a download with the mandate, every proposal with its checks, the revocation and the ledger", async () => {
    const res = await GET(new Request("http://localhost/api/evidence?run=agent2-run-20261221-1122"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/attachment; filename="evidence-pack-agent2-run-20261221-1122.json"/);
    const pack = await res.json();
    expect(pack.mandate).toMatchObject({ id: "MP-MANDATE-002", version: 1, status_at_end: "revoked" });
    expect(pack.proposals).toHaveLength(9);
    expect(pack.proposals.every((p: { checks: unknown[] }) => p.checks.length > 0)).toBe(true);
    expect(pack.mandate_events.map((e: { event: string }) => e.event)).toEqual(["revoked"]);
    expect(pack.total_paid_by_the_agent_alone).toBe("17500.00");
  });

  it("only exists for the stored runs", async () => {
    for (const run of ["", "../package.json", "agent2-run-x", "constructor"]) {
      expect((await GET(new Request(`http://localhost/api/evidence?run=${encodeURIComponent(run)}`))).status).toBe(404);
    }
  });

  it("works out every stored run's decisions again from its events", () => {
    for (const name of Object.keys(AGENT2_RECORDS)) {
      expect(recordedDecisions(name).length).toBeGreaterThanOrEqual(7);
      expect(evidencePack(name)?.ledger.length).toBeGreaterThan(0);
    }
  });
});

describe("Agent 1's recorded runs as downloads", () => {
  it("serves each of the three runs unchanged, with its score", async () => {
    const { GET } = await import("../app/api/evidence/route");
    const { AGENT1_RECORDS } = await import("../lib/public/recorded");
    expect(Object.keys(AGENT1_RECORDS)).toHaveLength(3);
    for (const [name, r] of Object.entries(AGENT1_RECORDS)) {
      const res = await GET(new Request(`http://x/api/evidence?run=${name}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-disposition")).toContain(`agent1-record-${name}.json`);
      const body = await res.json();
      expect(body.run_record).toEqual(r.run);
      expect(body.score).toEqual(r.score);
    }
  });
});
