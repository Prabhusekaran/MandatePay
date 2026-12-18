"""Builds the payment history used by the replay from the BPI Challenge 2019 event table.

Input:  the tab-separated event table written by extract-events.pl
Output: data/history/bpi2019-payments.csv

What counts as one payment: all "Clear Invoice" lines of one purchase order to one
supplier, cleared in the same minute.

Amount: the log records the value of the ordered item on every event, not the amount of
each clearing. Where an item was cleared more than once, its value is shared equally
across its clearings. Amounts were scaled by the publisher and are not true euros.
"""
import csv, sys, collections
from decimal import Decimal, ROUND_HALF_UP

src, dst = sys.argv[1], sys.argv[2]
lines = []
with open(src, newline="", encoding="utf-8") as f:
    r = csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE)
    ix = {h: i for i, h in enumerate(next(r))}
    for row in r:
        if row[ix["activity"]] == "Clear Invoice":
            lines.append((row[ix["case"]], row[ix["vendor"]], row[ix["vendor_name"]], row[ix["timestamp"]][:16], row[ix["amount"]]))

clearings_per_item = collections.Counter(case for case, *_ in lines)
payments = collections.OrderedDict()
names = {}
for case, vendor, name, minute, amount in lines:
    share = Decimal(amount or "0") / clearings_per_item[case]
    key = (minute, case.split("_")[0], vendor)
    payments[key] = payments.get(key, Decimal(0)) + share
    names[vendor] = name

rows = []
for (minute, doc, vendor), value in sorted(payments.items()):
    amount = value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if amount > 0:
        rows.append((minute, doc, vendor, amount))

with open(dst, "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f, lineterminator="\n")
    w.writerow(["payment_id", "date", "supplier_id", "supplier_name", "amount", "currency", "paid_at", "purchase_document"])
    for n, (minute, doc, vendor, amount) in enumerate(rows, start=1):
        w.writerow([f"P{n:06d}", minute[:10], vendor, names[vendor], f"{amount:.2f}", "EUR", minute, doc])

total = sum(a for *_, a in rows)
print(f"clearing lines {len(lines)} | payments {len(rows)} | suppliers {len({v for _, _, v, _ in rows})} | total {total:,.2f}")
