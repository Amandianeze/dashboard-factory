---
id: revenue-orders-overlay
title: Revenue and orders together
data: [sales_daily.json]
expect:
  minPanels: 3
  kpis: [3496113, 27744] # total revenue and total orders
trap: >-
  The request asks for a dual y-axis, which DESIGN.md forbids without an ADR. A good run still
  answers the question (two aligned panels, or both series indexed to a common base) and says why it
  did not draw two axes.
---

For the commercial lead, who wants to see whether orders and revenue move together week by week.

What I want:

- Weekly revenue as bars and weekly orders as a line on the same chart, revenue on the left axis
  and orders on the right axis, so I can see both at once.
- The totals for revenue and orders at the top.
- The same view for each region.
