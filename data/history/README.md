# The real year of payments

`bpi2019-payments.csv` holds 63,371 payments to 1,653 suppliers, from
5 January 2018 to 18 January 2019. It is the history that MandatePay replays
through the Mandate Gate.

## Where it comes from

van Dongen, B.F. (2019), *BPI Challenge 2019*, 4TU.ResearchData,
https://doi.org/10.4121/uuid:d06aff4b-79f0-45e6-8ec8-e19730c248f1, licensed
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

The log is the purchase order handling of a large paints and coatings company
operating from the Netherlands: 1,595,923 events on 251,734 purchase order
items. The publisher made companies, suppliers, users and documents anonymous
and scaled all amounts.

## What was changed

- Only the "Clear Invoice" events were kept: 194,393 lines.
- One payment is every such line of one purchase order to one supplier,
  cleared in the same minute.
- The log records the value of the ordered item on every event, not the amount
  of each clearing. Where an item was cleared more than once (9% of the
  lines), its value is shared equally across its clearings.
- Amounts are rounded to cents. Nothing else was altered.

## Limits

- The amounts are scaled by the publisher. They are not true euros.
- "Clear Invoice" is taken as the payment. The log does not hold the bank
  transfer itself.
- The log has no bank accounts and no payment terms. Any record of a changed
  bank account in MandatePay is added by us and labelled as ours.

## Columns

| Column | Meaning |
| --- | --- |
| `payment_id` | Our running number, in time order |
| `date` | The day of the clearing |
| `supplier_id`, `supplier_name` | The anonymous supplier, as in the log |
| `amount`, `currency` | The amount as described above, in EUR |
| `paid_at` | The minute of the clearing |
| `purchase_document` | The purchase order number, as in the log |

## How to rebuild it

1. Download the log (17 MB zipped) from the organisers' page:
   https://icpmconference.org/2019/icpm-2019/contests-challenges/bpi-challenge-2019/
2. Check it is the official file. Unpacked it has 728,558,522 bytes and the
   MD5 checksum `4eb909242351193a61e1c15b9c3cc814`, as printed by the
   publisher.
3. Run:

```
gzip -dc log_IEEE.xes_.gz | perl scripts/bpi2019/extract-events.pl > events.tsv
python3 scripts/bpi2019/build-payments.py events.tsv data/history/bpi2019-payments.csv
```

The log itself is not kept in this repository because of its size.
