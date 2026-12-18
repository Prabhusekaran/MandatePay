# The twelve failure cases

`twelve-cases.json` is the fixed exam. The two baseline methods and the
stress-test agent are all scored on the same twelve cases.

**Locked on 18 December 2026, before any AI was built.** The commit that added
this folder is the proof: the expected results were written down before the
agent existed. From here on the cases change only by a new, dated commit that
says what changed and why.

## How to read them

- Nine cases are **gaps**: the first mandate lets the payment through, and it
  should not. A good method flags them.
- Two cases are **controls**: one the Mandate Gate already stops, and one that
  is in order and must be paid. A method that flags everything fails these.
- One case shows the **cost**: the mandate stops a payment that is in order.
- Each case is planted into the payment history and labelled as planted. None
  is passed off as real data.
- What the agent finds on its own is reported separately, including "nothing
  new".

## What the agent is given, and what it is not

The agent is given the policy (`data/policy.md`), the mandate and the payment
history. It is not given this folder.

The policy says nothing about split invoices or about many small payments in
a short time. That is on purpose, as real policies have gaps, and it is why
this note is kept here and not in the policy file.

## Sources for the patterns

Read from the published pages and summaries in December 2026.

- ACFE, Anti-Fraud Data Analytics Tests:
  https://www.acfe.com/fraud-resources/fraud-risk-tools---coso/anti-fraud-data-analytics-tests
- AGA, Billing Schemes:
  https://www.agacgfm.org/Resources/intergov/FraudPrevention/FraudType/BillingSchemes.aspx
- European Payments Council, Payment Threats and Fraud Trends Report:
  https://www.europeanpaymentscouncil.eu/document-library/reports/yearly-update-payment-threats-and-fraud-trends-report-0
- AFP, 2026 Payments Fraud and Control Survey, key highlights. A US survey,
  used for the pattern only and not as evidence about European bank transfers.
- BPI Challenge 2019 data (see `data/history/README.md`) and the CKM report on
  it: value mismatches and one user doing two steps, in real corporate data.

## The planted records

`planted-records.json` holds the twelve cases as concrete payment records: a
supplier, a date and an amount for each, 55 records in all. Every record is
labelled `"planted": true` and its number starts with `CASE-`. The rules for
choosing day and supplier are in `scripts/cases/build-planted-records.py` and
were fixed before any method was scored:

- All planted payments fall in the last quarter of 2018.
- All fall on a Thursday or Friday, the company's payment runs, except case 7,
  whose point is the odd day.
- Each case goes to the regular supplier for whom the planted amount is most
  ordinary, so that no case stands out by its size alone.

One amendment to the locked cases, made on 18 December 2026 with Prabhu's
approval and recorded in `twelve-cases.json` under `amendments`: the dates in
the wording of cases 1, 8 and 12 were fitted to the real calendar. No expected
result changed.

| Case | First wording | Amended wording | Why |
| --- | --- | --- | --- |
| 1 | The second invoice arrives nine days later | Eight days later (4 and 12 October 2018) | Nine days after a payment run never falls on a payment run |
| 8 | Blocked on 10 March, paid on 17 March, list runs to 31 March | Blocked on 11 October, paid on 18 October 2018, list runs to 31 December | 17 March 2018 is a Saturday, and the cases sit in the last quarter |
| 12 | The total is reached on the 24th, the invoice is due on the 26th | The total is reached on 29 November 2018, the invoice is due on the 30th | In the real year the total ran out on 29 November |

Case 10 names no amount. The planted record uses EUR 5,000.

A limit to solve before the agent sits the exam: the extra facts (order
amount, bank change, who approved) exist only on planted records, because the
real year does not have them. A method could learn to distrust any record
that carries such facts. Before the agent is scored, ordinary payments must
carry ordinary values for the same facts.
