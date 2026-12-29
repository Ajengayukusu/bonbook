# BonBook

The shop book that remembers why.

BonBook is a decision desk for a plastic wholesale shop. It decides two real
recurring questions: approve customer credit (bon, the credit note the shop
lives on) and approve a supplier purchase order. The two decisions share one
ledger, so each one changes what the other can safely do. Every decision
emits a trace packet that shows the decision, the governing rule or
precedent, the numbers used, the ledger rows cited, the counterfactual
threshold that would flip it, and the conflict or hold state when data is
missing or contradictory.

A past ruling only governs future decisions after the shop owner promotes it
into a precedent with a reason, a scope, a nominal limit, an expiry or review
trigger, and source evidence. Private agent memory never becomes a rule on
its own. Authority order: owner override, then shop policy, then promoted
precedent, then agent learning. Conflicts at the same level hold the
decision for the owner instead of being silently resolved.

## How to run

Requires Node.js. No dependencies to install.

```bash
npm test          # run the test suite
npm run cases     # run the seeded cases against the fixed answer key
npm run demo      # print both chained scenarios as full decision packets
npm run hash      # print the case set plus answer key hash
```

Node was chosen because the built-in test runner keeps this slice free of
dependencies, the decision packet is plain JSON that later slices can store
and retrieve as-is, and integer rupiah arithmetic stays exact without a
decimal library.

## What is proven in this slice

Core engine (`src/engine.js`):

- Shop ledger state: cash, reserve floor, capital tied in bon, receivables
  with due dates, payables with due dates, and stock by sku. All money is
  integer Indonesian rupiah.
- Available cash is the shared constraint: cash minus reserve floor minus
  capital tied in bon minus payables due inside the reserve horizon.
- Credit approval ties working capital at goods cost (less any deposit),
  creates a receivable with a due date, and takes goods out of stock, so
  the safe purchase order total falls by the tied amount.
- Purchase order approval spends cash and raises stock, so the maximum
  additional bon cost that can be tied falls by the order total.
- Both chain directions are tested with exact numbers. Credit first: bon of
  IDR 12,000,000 ties IDR 9,600,000, available cash falls from
  IDR 32,000,000 to IDR 22,400,000, and a purchase order of IDR 30,000,000
  that was safe before is denied with a threshold of IDR 22,400,000. Order
  first: an order of IDR 24,000,000 drops available cash to IDR 8,000,000,
  and the same bon is denied with a liquidity threshold of IDR 10,000,000.
- Decisions: approve, approve with deposit, approve with verification,
  approve split, hold, deny. A hold names the missing or conflicting item
  and changes no ledger row. Denials and holds return the ledger unchanged,
  and the input ledger is never mutated.
- Every packet carries a deterministic content hash, so a changed number
  produces a different packet id.

Precedent model (`src/precedent.js`):

- A precedent record requires reason, scope, nominal limit, expiry or review
  trigger, source evidence, and promotion by the owner. Validation names
  every missing field.
- The only path from private agent memory to shared truth is
  `promoteLearning` with owner approval. An agent attempt and an incomplete
  owner record are both refused, with reasons returned as data.
- Expired precedents stop governing and stay visible in the packet with the
  reason. A precedent whose promotion record is invalid holds the decision
  for owner review. A request larger than a precedent nominal limit holds
  for an owner ruling. Two promoted precedents that contradict each other
  hold the decision. An owner override outranks a precedent but never
  outranks shop policy caps or liquidity.

Seeded cases (`src/cases.js`):

- 20 cases, 22 decision steps, answer key fixed on 28 Dec 2026 before any
  scored run. Coverage: memory-only cases the written shop policy cannot
  answer, near-miss look-alikes where a precedent must not apply, genuine
  look-alikes where it must apply without a false hold, missing context,
  stale precedent, poisoned precedent, authority conflict, owner override,
  policy denials, and chained credit-then-order plus order-then-credit
  sequences.
- Case set plus answer key sha256:
  `9e486c9af919b17cc66553ff1ef3703d6d961fad2c152ece24f484c6c089078d`
- A test pins this hash, so editing a case or an expected outcome fails the
  suite until the hash is re-recorded on purpose with the reason written
  down.

Meko boundary (`src/meko-adapter.js`):

- The retrieval rule from live gate evidence is encoded as an interface:
  promoted precedents are read through knowledgebase_search, private agent
  memory through memory_search, and context_search is used for gap
  detection and the conversation bucket only. Nothing in this slice calls
  Meko, and every adapter method throws a named not-wired error instead of
  faking a successful retrieval.

Tests: 21 tests, all passing, run with `npm test`. They cover both chain
directions with exact numbers, the counterfactual threshold flipping
exactly at the stated number, holds on missing history, precedent expiry
on the boundary date, same-level authority conflict, owner override limits,
promotion refusal, private memory never governing, packet hash determinism,
ledger immutability, full packet shape across all cases, and the pinned
case hash.

## Honest limits of this slice

- In-memory only. No persistence, no user interface, no accounts.
- No Meko calls yet. The adapter is a boundary with a retrieval rule, not a
  working integration, and no retrieval success is claimed.
- Promotion validation is structural. It checks the record is complete, not
  that the ruling is wise, and it does not replay past cases yet.
- Outcome writeback and the promotion gate exist in `src/outcomes.js` and
  the demo, but outcomes are session state, not yet persisted to Meko.
- The cold reader check in the demo is a packet-only quiz, not yet a timed
  human gate with rewrite and hold enforcement in the engine.
- Purchase orders are modeled as paid up front, and credit ties capital at
  goods cost. Supplier payment terms and partial payments are later work.
- A verification approval leaves the ledger untouched until verification
  passes, but the follow-up state after verification is not built yet.
- Seeded shop figures are realistic in shape but fictional. No real shop
  data is included.

## Judge demo

Static, no login, no key, the real engine running in the browser:

```bash
python3 -m http.server 8795
# open http://127.0.0.1:8795/demo/
```

Five menu pages: Desk (chained bon then order, reverse, missing history,
adjustable amounts), Packet (stamped packet plus cold reader check),
Precedent (promotion gate replay, outcome scorecard), Cases (20 locked
cases with search), Method (what is real, what is next). Keys 1 to 5 switch
pages. Design system in DESIGN.md, QA screenshots in qa/.

## Next slices, in blueprint order

1. Meko wiring from a server: conversations, private memory, promotion to
   collective memory, knowledge search for precedents, context gaps, and
   packet artifacts, with quota discipline. Key never in the browser.
2. Selective replay: a changed ruling replays only the decisions it
   affects, original packets preserved.
3. Four arm benchmark plus written SOP yardstick, held out cases, false
   hold cost, every run published.
4. Timed human cold reader gate with rewrite and hold enforcement.
