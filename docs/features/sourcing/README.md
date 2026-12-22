# Sourcing feature guides

Purchase orders and acquisition reconciliation.

- [Purchase Orders — ORDER-001](orders.md) — Purchase Orders, multi-lot acquisition links, and reconciliation (ORDER-001).

## Spending on the Sourcing home (`ORDER-002`)

The **Spending** block reads `GET /api/v1/sourcing/summary` for **All time** (the default) or one of
the years that have data.

| Indicator | What it counts |
| --- | --- |
| Total spent | Goods plus shipping of the Orders with an amount, one total per currency |
| Orders | Orders in the period, with the average per priced Order and how many have no price |
| Free acquisitions | Orders that cost zero, and seed lots, cuttings lots, Plants and Plant groups received as gift or exchange |
| Collected in the wild | Seed and cuttings lots you collected; wild Acquisitions are named beside it, never added, because a lot can belong to one |
| Purchased without an order | Purchased seed and cuttings lots with no linked Order |

**Top suppliers** (five per currency) and **By supplier kind** use Orders with a Supplier and an
amount. Amounts in different currencies are never added or converted; the default currency comes
first. A year leaves out records without a date and says how many. If the summary cannot be read, only
this block is missing.
