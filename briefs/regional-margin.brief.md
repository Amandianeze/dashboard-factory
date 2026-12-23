---
id: regional-margin
title: Regional revenue review
data: [sales_daily.json]
expect:
  minPanels: 4
  kpis: [3496113, 27744] # total revenue and total orders
---

For the regional sales leads' Monday review. They want to know whether each region is ahead of or
behind where it was, and which products carry it.

Questions it should answer:

- How much revenue and how many orders did we take, and how does average order value compare
  between regions?
- Is each region's weekly revenue rising or falling over the period?
- Which region-and-product combinations bring in the most revenue? The leads want to look up the
  exact figures, not read them off a chart.

They filter by region constantly, so make that easy.
