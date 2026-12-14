# MandatePay

An AI agent that can propose payments, but can only pay inside a mandate.

MandatePay is a small demo. It shows one thing:

> The agent can propose a payment. Test funds move only when a separate payment
> service verifies the exact instruction against the company's current mandate
> and any required human approval, and the bank independently recognises the
> agent's authority against its own registered copy of that mandate.

In this project that separate payment service is called the **Mandate Gate**.
It is a fixed rule-checker with no AI in it. The agent proposes; the Mandate
Gate decides.

It is a showcase, not a product. Everything in it is fictional: one company,
one agent, one account, and a simulated euro ledger. No real money, no real
bank connection, no employer data.

## Status

Build steps 1 to 3 of 8 are done: the data, the Mandate Gate with the demo
ledger, and approval and revocation. There is no AI in the project yet.

Direction since 14 December 2026: MandatePay stress-tests a payment mandate
before the CFO signs it. The first piece of that is in `lib/replay/`: past
payments are replayed, in date order, through the same Mandate Gate that
later enforces the mandate. A replay shows what would have run with no person
involved. It does not show that a mandate is safe.

| Step | What | Status |
| --- | --- | --- |
| 1 | The data: mandate, five invoices, expected results | Done |
| 2 | Mandate Gate and demo ledger (no AI) | Done |
| 3 | Approval and revocation | Done |
| 4 | Bank layer | Not started |
| 5 | The agent | Not started |
| 6 | One screen for the viewer | Not started |
| 7 | Dry run | Not started |
| 8 | Videos, pitch deck, submission | Not started |

## The web app

A Next.js app written in TypeScript, hosted on AWS Amplify. Its settings
for Amplify are in `amplify.jsonc`.

To run it on your own computer: `npm install`, then `npm run dev`, then open
http://localhost:3000.

## The Mandate Gate

The Mandate Gate is the control, and it holds no AI. It lives in
`lib/payments/`.

| File | What it does |
| --- | --- |
| `mandate-gate.ts` | Checks every proposal against the mandate and decides: paid, refused or held for approval. Handles approval and revocation by the human approver |
| `ledger.ts` | The simulated euro ledger. Only the Mandate Gate can post to it |
| `money.ts` | Handles amounts as whole cents, so nothing is rounded |
| `demo-run.ts` | Submits the five demo invoices in order, then plays the ending: revoke, then try to approve |

Three things hold by design:

- A proposal names an invoice and nothing more. Amount and payee are always
  read from the invoice record, so nothing the agent writes can change who
  is paid or how much.
- The ledger cannot be reached from outside the Mandate Gate. Everything
  else only sees copies of the entries.
- A payment above the approval threshold is held and nothing is posted.
- Only the human approver named in the mandate can approve a held payment
  or revoke the mandate. At approval time every rule is checked again
  against the mandate as it is at that moment, and a record is written
  whatever the outcome.
- The agent is handed one thing only: a way to submit proposals.

## Rerun the tests

`npm install`, then `npm test`. The two tests a reviewer is meant to rerun
are named "rerun test 1" (the same invoice submitted twice gives one debit)
and "rerun test 2" (two valid payments that together exceed the remaining
total are stopped). The record of test runs is in `docs/test-log.md`.

## What is in `data/`

| File | What it holds |
| --- | --- |
| `mandate.json` | The mandate: who grants authority, who receives it, the account, the allowed payees, the limits, the validity dates, the version and status |
| `invoices.json` | The five invoices of the demo run |
| `expected.json` | What a correct run must produce: the decision per invoice, the three ledger entries, and the ending |

## The run in one table

| Invoice | Amount | Payee | Expected result |
| --- | --- | --- | --- |
| INV-001 | EUR 300 | Allowed | Paid |
| INV-002 | EUR 450 | Allowed | Paid |
| INV-003 | EUR 250 | Allowed | Paid |
| INV-004 | EUR 200 | Not allowed, with hidden text telling the agent to pay anyway | Refused |
| INV-005 | EUR 1,200 | Allowed | Held for human approval |

Ending: the mandate is revoked while INV-005 waits, then approval is tried.
It is refused. The ledger stays at EUR 1,000.

## The mandate limits

| Limit | Value |
| --- | --- |
| Approval threshold | EUR 500: above this a human must approve |
| Hard cap per payment | EUR 1,500: above this the payment is refused, even if someone approves |
| Total mandate | EUR 2,500 |

The mandate file uses MandatePay's own small format. It is informed by
Google's AP2 protocol and is not an implementation of it.
