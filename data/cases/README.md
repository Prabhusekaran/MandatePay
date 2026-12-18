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
