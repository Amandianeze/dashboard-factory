---
id: product-mix
title: Product mix
data: [sales_daily.json]
expect:
  renderers: [vega-lite, flint]
  minPanels: 4
---

For the product team planning next quarter's range. They care about how the mix of products is
shifting, more than about totals.

Questions it should answer:

- How has each product's share of revenue changed month by month?
- Which products moved up or down in rank between the first and last month?
- How much did each product add to, or take away from, the change in total revenue between the
  first and last month?
- When they pick out a stretch of weeks on the revenue trend, the rest of the dashboard should
  show only those weeks.
