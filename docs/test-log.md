# Test log

A record of every test run that counts, kept from build step 2 on. The
numbers in the pitch deck come from this file. Nothing here is estimated:
each line is copied from a run.

## 14 December 2026, build step 2 (payment service and demo ledger, no AI)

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
  in the payment service.
- The code checker (`npm run lint`) was also reading Amplify's build output
  and reported errors there. Fixed by leaving that folder out.
- No fault was found in the payment service itself in this step.

Not measured yet: time per task and cost per task. Step 2 makes no AI model
calls, so its running cost per task is zero.
