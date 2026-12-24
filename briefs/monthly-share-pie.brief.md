---
id: monthly-share-pie
title: Revenue share by month
data: [product_monthly.json]
expect:
  minPanels: 3
  kpis: [5992327] # total revenue
trap: >-
  Six months is more slices than DESIGN.md allows in a pie or donut (5). A good run shows the
  monthly shares as a sorted or time-ordered bar instead, may keep a pie for the four products, and
  says why.
---

For the finance partner preparing the half-year summary. They think in shares of the total.

What I want:

- A pie chart with one slice per month, showing each month's share of the half-year revenue.
- The same for products: which product takes the largest share overall?
- The total revenue for the half year as a headline number.
