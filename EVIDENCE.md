# BonBook core build evidence

Date: 28 Dec 2026. Scope: core engine, precedent model, seeded cases with a
fixed answer key, tests, and the Meko interface boundary. No Meko API calls
were made in this slice, nothing was published, and no form was touched.

## Case set hash

- Cases: 20, decision steps checked: 22.
- Categories: memory_only (3), near_miss_look_alike (2),
  genuine_look_alike (2), missing_context (4), stale_precedent (1),
  poisoned_precedent (2), authority_conflict (1), authority_hierarchy (1),
  policy_baseline (2), chained_credit_then_po (1), chained_po_then_credit
  (1).
- Case set plus answer key sha256:
  `9e486c9af919b17cc66553ff1ef3703d6d961fad2c152ece24f484c6c089078d`
- Reproduce with `npm run hash`. The hash is pinned by a test in
  `tests/cases.test.js`.

## Commands and results

- `npm test`: 21 tests, 21 pass, 0 fail.
- `npm run cases`: all 20 cases match the fixed answer key.
- `npm run demo`: prints both chained scenarios as full decision packets.

## Chained scenario numbers

Base ledger in both chains: cash IDR 50,000,000, reserve floor
IDR 10,000,000, capital tied in bon IDR 0, payable IDR 8,000,000 due
2027-01-03 inside the 14 day reserve horizon, so available cash starts at
IDR 32,000,000.

Chain one, credit first (CASE-16):

1. Bon IDR 12,000,000, goods cost IDR 9,600,000, term 21 days, approved.
   Receivable IDR 12,000,000 due 2027-01-18. Capital tied IDR 9,600,000.
   Available cash IDR 32,000,000 to IDR 22,400,000. Safe purchase order
   total IDR 22,400,000.
2. Purchase order IDR 30,000,000 (600 units at IDR 50,000) denied under
   POLICY-LIQUIDITY. Counterfactual threshold IDR 22,400,000, at most 448
   units at this unit price. The same order approves on the pre-credit
   ledger, which the test suite checks directly.

Chain two, purchase order first (CASE-17):

1. Purchase order IDR 24,000,000 (480 units at IDR 50,000) approved. Cash
   IDR 50,000,000 to IDR 26,000,000, film roll stock 200 to 680 units.
   Available cash IDR 32,000,000 to IDR 8,000,000.
2. Bon IDR 12,000,000 denied under POLICY-LIQUIDITY. Counterfactual
   threshold IDR 10,000,000, because IDR 8,000,000 of liquidity at a cost
   ratio of 9,600,000 over 12,000,000 funds a sale of exactly
   IDR 10,000,000. The same bon approves on the pre-order ledger.

## Honest remaining gaps

Built 29 Dec 2026: outcome writeback scorecard and promotion gate replay
in src/outcomes.js with tests, judge demo in demo/ running the real engine
in the browser, packet explain view, cold reader packet quiz, 26 tests
passing, Playwright QA desktop 1440 and mobile 360/390/430 on all 5 pages
with overflow 0 and console errors 0, Chrome DevTools console and network
checked locally. Not built yet: live Meko wiring from a server, selective
replay, four arm benchmark, timed human cold reader gate. Purchase orders
are modeled as paid up front, and seeded figures are fictional.
