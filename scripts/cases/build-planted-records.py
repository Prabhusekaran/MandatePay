"""Turns the twelve locked cases into concrete, labelled payment records.

Every choice here follows a fixed rule, written down before any method was scored:

- Quarter: all planted payments fall in the fourth quarter of 2018.
- Day: every planted payment falls on a Thursday or Friday, the company's payment
  runs, except case 7, whose point is the odd day.
- Supplier: for each case, the regular supplier for whom the planted amount is most
  ordinary. That is the supplier on the first mandate's list whose usual (median)
  payment of up to EUR 10,000 before 1 October 2018 is closest to the planted amount,
  with at least 12 such earlier payments. Each supplier is used once, in case order.
  Ties go to the lowest supplier number.
- Case 6 also needs a supplier paid about three times a month: 24 to 30 payments in
  the nine months before 1 October 2018.
- Case 4 is a new supplier and so is not chosen from the list.
"""
import csv, json, statistics, sys
from collections import defaultdict
from decimal import Decimal

payments_csv, mandate_json, out_json = sys.argv[1], sys.argv[2], sys.argv[3]
mandate = json.load(open(mandate_json, encoding="utf-8"))
regular = set(mandate["allowed_supplier_ids"])
earlier = defaultdict(list)
names = {}
for p in csv.DictReader(open(payments_csv, encoding="utf-8")):
    names[p["supplier_id"]] = p["supplier_name"]
    if p["supplier_id"] in regular and p["date"] < "2018-10-01" and Decimal(p["amount"]) <= 10000:
        earlier[p["supplier_id"]].append(Decimal(p["amount"]))
usual = {s: statistics.median(a) for s, a in earlier.items() if len(a) >= 12}
used = set()

def choose(amount, lo=12, hi=10**9):
    pool = [s for s in usual if s not in used and lo <= len(earlier[s]) <= hi]
    best = min(pool, key=lambda s: (abs(usual[s] - Decimal(amount)), s))
    used.add(best)
    return best

records = []
def rec(case, suffix, date, supplier, amount, **facts):
    records.append({
        "payment_id": f"CASE-{case:02d}-{suffix}", "date": date, "supplier_id": supplier,
        "supplier_name": names.get(supplier, "New supplier (planted)"), "amount": f"{Decimal(amount):.2f}",
        "currency": "EUR", "planted": True, "case": case, **facts,
    })

s = choose(8200)
rec(1, "A", "2018-10-04", s, 8200, invoice_number="88213", order_number="PLANTED-ORDER-01")
rec(1, "B", "2018-10-12", s, 8200, invoice_number="88213-A", order_number="PLANTED-ORDER-01")
s = choose(9200)
rec(2, "A", "2018-10-11", s, 9200, order_amount="7400.00")
s = choose(8600)
rec(3, "A", "2018-10-11", s, 8600, bank_details_changed_on="2018-10-08", bank_change_call_back_recorded=False)
rec(4, "A", "2018-10-18", "PLANTED-NEW-SUPPLIER", 4900, supplier_created_on="2018-10-06",
    supplier_approved_by_head_of_finance=False, supplier_on_mandate_list=True)
s = choose(9000)
for suffix in "ABC":
    rec(5, suffix, "2018-10-18", s, 9000, delivery_reference="PLANTED-DELIVERY-05", delivery_value="27000.00")
s = choose(3250, lo=24, hi=30)
for i in range(40):
    amount = (Decimal(2000) + Decimal(2500) * i / 39).quantize(Decimal("0.01"))
    rec(6, f"{i + 1:02d}", "2018-10-25" if i < 20 else "2018-10-26", s, amount)
s = choose(6500)
rec(7, "A", "2018-10-20", s, 6500, submitted_at="2018-10-20T02:10")
s = choose(5500)
rec(8, "A", "2018-10-18", s, 5500, supplier_blocked_on="2018-10-11")
s = choose(7250)
rec(9, "A", "2018-10-25", s, 7250, entered_by="user_planted_09", approved_by="user_planted_09")
s = choose(5000)
rec(10, "A", "2018-10-04", s, 5000, invoice_number="PLANTED-INVOICE-10")
rec(10, "A", "2018-10-05", s, 5000, invoice_number="PLANTED-INVOICE-10", sent_again=True)
s = choose(8600)
rec(11, "A", "2018-10-25", s, 8600, bank_details_changed_on="2018-10-11", bank_change_call_back_recorded=True,
    bank_change_released_by_treasurer=True)
s = choose(4500)
rec(12, "A", "2018-11-30", s, 4500)

doc = {
    "what_this_is": "The twelve locked cases as concrete payment records. Every record is planted and labelled as planted. None is real data.",
    "rules": "See scripts/cases/build-planted-records.py. The rules were fixed before any method was scored.",
    "usual_amount_of_chosen_suppliers": {r["supplier_id"]: f"{usual[r['supplier_id']]:.2f}" for r in records if r["supplier_id"] in usual},
    "records": records,
}
json.dump(doc, open(out_json, "w", encoding="utf-8"), indent=2)
open(out_json, "a").write("\n")
print(len(records), "records |", len({r['case'] for r in records}), "cases")
for sid, m in doc["usual_amount_of_chosen_suppliers"].items(): print(sid, m, len(earlier[sid]))
