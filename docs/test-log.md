# Test log

A record of every test run that counts, kept from build step 2 on. The
numbers in the pitch deck come from this file. Nothing here is estimated:
each line is copied from a run.

A note on names: the Mandate Gate was called the "payment service" until the
evening of 14 December 2026. It was renamed because "payment service" already
means something else in payments. The entries below use the new name
throughout; the code it describes is the same.

## 14 December 2026, build step 2 (Mandate Gate and demo ledger, no AI)

Command: `npm test`

| What | Result |
| --- | --- |
| Tests run | 20 |
| Passed | 20 |
| Failed | 0 |

What the 20 tests cover:

| Group | Tests | What is checked |
| --- | --- | --- |
| The demo run | 5 | The five invoices give the decisions in `data/expected.json`: three paid, one refused on the allowed-payee rule, one held. Three ledger entries, EUR 1,000.00 posted, EUR 1,500.00 left |
| The two rerun tests | 2 | The same invoice twice gives one debit. Two valid payments that together exceed the remaining total: the second is stopped |
| The agent cannot change payee or amount | 4 | Extra fields in a proposal are ignored, an unknown invoice is refused, another agent is refused, copies of the ledger cannot change the ledger |
| Each rule at its edge | 7 | EUR 500.00 is paid and EUR 500.01 is held. EUR 1,500.00 is held and EUR 1,500.01 is refused. First and last valid day pay; the day before and the day after are refused. Revoked mandate, other currency, unreadable or zero amount, held payment not counted as posted |
| Money handling | 2 | Amounts are read and written as text with two decimals; anything else is rejected |

Do the tests really catch a broken rule? Six rules were switched off or
weakened on purpose, one at a time, and the tests were run each time. Then
the code was put back.

| Rule broken on purpose | Tests that then failed |
| --- | --- |
| Allowed-payee check switched off | 5 |
| One-invoice-one-debit check switched off | 1 |
| Approval threshold moved from "above" to "at or above" | 1 |
| Mandate-total check switched off | 1 |
| Hard cap moved from "above" to "at or above" | 1 |
| Mandate-status check switched off | 1 |

All six were caught.

Problems found in this step, and what was done:

- The test tool could not be installed next to the Node 20 type definitions
  the project started with. Fixed by moving the type definitions to Node 22,
  the version the code runs on here. This was a tooling problem, not a fault
  in the Mandate Gate.
- The code checker (`npm run lint`) was also reading Amplify's build output
  and reported errors there. Fixed by leaving that folder out.
- No fault was found in the Mandate Gate itself in this step.

Not measured yet: time per task and cost per task. Step 2 makes no AI model
calls, so its running cost per task is zero.

## 14 December 2026, build step 3 (approval and revocation, no AI)

Command: `npm test`

| What | Result |
| --- | --- |
| Tests run | 38 (the 20 from step 2, plus 18 new) |
| Passed | 38 |
| Failed | 0 |

What the 18 new tests cover:

| Group | Tests | What is checked |
| --- | --- | --- |
| The ending of the demo | 5 | Invoice 5 is waiting. The human approver revokes the mandate. The approval tried afterwards is refused on the mandate-status rule. The ledger stays at three entries and EUR 1,000.00. The approval record carries invoice, amount, currency, payee, mandate version, decision time and approver |
| Approval while the mandate is in force | 8 | An approved invoice 5 is posted (EUR 2,200.00 in total). Approving twice gives one debit. Nobody but the human approver can approve, the agent included. A refused invoice cannot be approved into a payment. The hard cap cannot be lifted. The mandate total and the expiry date are checked again at approval time. An approval without a proper time is refused |
| Revocation | 3 | Only the human approver can revoke. After revocation every new proposal is refused. What was posted before stays posted |
| What the agent is handed | 2 | Only a way to submit proposals. Changing a copy of the mandate changes nothing |

Five more rules were broken on purpose, one at a time:

| Rule broken on purpose | Tests that then failed |
| --- | --- |
| Approver check switched off | 1 |
| Anyone may revoke | 1 |
| Mandate status not checked | 5 |
| A payment that is not waiting can be approved | 2 |
| Revoking does not change the mandate status | 5 |

All five were caught. With step 2 that makes 11 of 11.

Problems found in this step: none. All 38 tests passed on the first run.

Still not measured: time per task and cost per task. Steps 2 and 3 make no
AI model calls.

## 14 December 2026, step 3 page rebuilt after a first reading

Prabhu read the step 3 page and found it unclear: it only showed the
off-switch case, so it looked as if invoice 5 could never be paid. The page
now shows two cases side by side: the normal case (the person approves and
invoice 5 is paid) as a separate example, and the off-switch case, which is
how the demo run ends. The Mandate Gate itself was not changed.

Command: `npm test`

| What | Result |
| --- | --- |
| Tests run | 40 (2 new: the normal case pays invoice 5, and it does not touch the demo run) |
| Passed | 40 |
| Failed | 0 |

## 14 December 2026, renamed to Mandate Gate

The control was renamed from "payment service" to "Mandate Gate" in the code,
the tests, the data notes, the README and the page. No rule was changed.

Command: `npm test`

| What | Result |
| --- | --- |
| Tests run | 40 |
| Passed | 40 |
| Failed | 0 |

## 14 December 2026, late evening: direction locked, replay started (new step 4)

MandatePay is now an agent that stress-tests a payment mandate before the CFO
signs it. First piece: replaying past payments, in date order, through the
same Mandate Gate that later enforces the mandate. For that the gate got an
optional monthly total, and the ledger was made fast enough for a year of
payments. So far the replay runs on a small made-up history only; the real
public payment data is still to be loaded.

Command: `npm test`

| What | Result |
| --- | --- |
| Tests run | 52 (the 40 from before, 10 for the replay, 2 for the monthly total with approvals) |
| Passed on the first run | 48 of the first 50 |
| Passed after the fix | 52 of 52 |

A real failure, found by the tests, and its fix:

- **What broke.** A payment of AED 1,000.01, just above the approval
  threshold of AED 1,000.00, should have been sent to a person. Instead the
  gate refused it outright, because AED 1,800 of the AED 2,500 monthly total
  had already gone out and the monthly-total check ran before the threshold
  check. Two tests failed.
- **Why it mattered.** The monthly total is meant to limit what goes out with
  no person involved. A payment that a person must sign anyway should not be
  blocked by it, and once signed it should not use it up.
- **The fix.** The monthly total now applies only to payments at or below the
  approval threshold, and the gate counts automatic payments per month
  separately from payments a person signed. Two further tests were added for
  exactly this.

What the 10 replay tests cover: payments are decided in date order whatever
order they arrive in; exactly-at-threshold runs automatically and one cent
more goes to a person; suppliers not allowed and payments above the limit are
kept out; the monthly total stops payments using only what had gone out
before that day, and starts again in a new month; results are reported by
count and by value; the supplier with the largest share is named; the same
input always gives the same result; 60,000 payments replay in a few seconds.

What the replay does not show, and must not be claimed: whether a mandate is
safe. Past payments were made under human controls and contain no attacks
aimed at an AI agent.
