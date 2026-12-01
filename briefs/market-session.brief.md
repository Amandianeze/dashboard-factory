---
id: market-session
title: S&P 500 session
data: [sp500_intraday.json, sp500_session.json]
expect:
  renderers: [kpi, flint]
  minPanels: 4
---

For a trader glancing at one day's S&P 500 session after the close.

Questions it should answer:

- Where did the index close, and how far did it move from the previous close, in points and as a
  percentage?
- What was the day's range from high to low?
- How did the price move through the session, bar by bar, with each bar's open, high, low and
  close?
- When was trading heaviest?
