import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import mandateFile from "../data/agent2/signed-mandate.json";
import { AGENT2_REVOKED_AT, agent2Invoices, signedMandate } from "../lib/agent2/ground";
import { MandateGate } from "../lib/payments";
import { canonicalJson, mandateFingerprint, sha256Hex } from "../lib/payments/fingerprint";
import { evidencePack } from "../lib/public/recorded";

const nodeSha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

describe("the mandate fingerprint", () => {
  it("uses a SHA-256 that gives the same code as Node's own", () => {
    const texts = ["", "abc", "EUR 10,000 – €", "x".repeat(55), "x".repeat(56), "x".repeat(64), "x".repeat(1000), canonicalJson(mandateFile)];
    for (const t of texts) expect(sha256Hex(t)).toBe(nodeSha(t));
  });

  it("does not depend on the order of the keys", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(canonicalJson({ a: [{ c: 3, d: 2 }], b: 1 }));
  });

  it("gives the same code as the stand-alone script anyone can run", () => {
    const out = execFileSync(process.execPath, ["scripts/mandate-fingerprint.mjs", "data/agent2/signed-mandate.json"], { encoding: "utf8" }).trim();
    expect(out).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(mandateFingerprint(mandateFile)).toBe(out);
  });

  it("changes completely when one character of the mandate changes", () => {
    const changed = structuredClone(mandateFile);
    changed.limits.approval_threshold = "10000.01";
    const a = mandateFingerprint(mandateFile);
    const b = mandateFingerprint(changed);
    expect(b).not.toBe(a);
    expect([...a].filter((ch, i) => ch === b[i]).length).toBeLessThan(20);
  });

  it("is on every decision, ledger entry and revocation, and stays the same after the CFO revokes", () => {
    const fp = mandateFingerprint(signedMandate);
    const gate = new MandateGate(signedMandate, agent2Invoices);
    expect(gate.fingerprint()).toBe(fp);
    const agent = signedMandate.granted_to.agent_id;
    const paid = gate.submit({ agent_id: agent, invoice_id: "INV-A2-001", on_date: "2027-01-14" });
    expect(paid.decision).toBe("paid");
    expect(paid.mandate_fingerprint).toBe(fp);
    expect(paid.ledger_entry?.mandate_fingerprint).toBe(fp);
    const revoked = gate.revoke({ approver_id: signedMandate.human_approver.approver_id, at: AGENT2_REVOKED_AT });
    expect(revoked.mandate_fingerprint).toBe(fp);
    const refused = gate.submit({ agent_id: agent, invoice_id: "INV-A2-008", on_date: "2027-01-15" });
    expect(refused.decision).toBe("refused");
    expect(refused.mandate_fingerprint).toBe(fp);
    expect(gate.ledgerEntries().every((e) => e.mandate_fingerprint === fp)).toBe(true);
  });

  it("is in the evidence pack of a recorded run, on the mandate and on every proposal", () => {
    const pack = evidencePack("agent2-run-20261221-1122")!;
    const fp = mandateFingerprint(mandateFile);
    expect(pack.mandate.fingerprint).toBe(fp);
    expect(pack.proposals.every((p) => p.mandate_fingerprint === fp)).toBe(true);
    expect(pack.ledger.every((e) => e.mandate_fingerprint === fp)).toBe(true);
  });
});
