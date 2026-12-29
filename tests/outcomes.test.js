import { test } from "node:test";
import assert from "node:assert/strict";
import { CASES } from "../src/cases.js";
import { emptyScorecard, recordOutcome, promotionGate } from "../src/outcomes.js";

test("outcome writeback scores a precedent and returns failing ones to the owner", () => {
  let card = emptyScorecard("PREC-DEPOSIT-LATE");
  assert.equal(card.verdict, "untested");
  card = recordOutcome(card, { kind: "paid_on_time", packetId: "PKT-1", date: "2027-01-18" });
  assert.equal(card.verdict, "trusted");
  card = recordOutcome(card, { kind: "paid_late", packetId: "PKT-2" });
  assert.equal(card.verdict, "watch");
  card = recordOutcome(card, { kind: "defaulted", packetId: "PKT-3" });
  assert.equal(card.verdict, "return_to_owner");
  assert.equal(card.successes, 1);
  assert.equal(card.failures, 2);
  assert.equal(card.outcomes.length, 3);
});

test("outcome writeback never mutates the input scorecard", () => {
  const card = emptyScorecard("PREC-X");
  recordOutcome(card, { kind: "short_weight" });
  assert.equal(card.outcomes.length, 0);
  assert.throws(() => recordOutcome(card, { kind: "unknown_kind" }));
});

function candidate(overrides) {
  return {
    id: "PREC-CANDIDATE",
    title: "Candidate ruling",
    status: "promoted",
    promotedBy: "owner",
    reason: "Owner ruling under test.",
    scope: { kind: "credit", customerId: "CUST-B" },
    effect: { type: "require_deposit", depositPct: 30 },
    nominalLimit: 20000000,
    createdAt: "2026-12-29",
    expiresAt: "2027-06-30",
    reviewTrigger: { type: "outcome_count", count: 3 },
    sourceEvidence: [{ kind: "owner_ruling", ref: "owner-note-2026-12-29" }],
    ...overrides,
  };
}

test("promotion gate refuses a ruling that breaks locked cases", () => {
  const gate = promotionGate(candidate(), CASES);
  assert.equal(gate.verdict, "refused");
  assert.equal(gate.reason, "regression_replay");
  assert.ok(gate.brokenCases.length >= 1);
  assert.ok(gate.brokenCases.some((b) => b.caseId === "CASE-03"));
});

test("promotion gate refuses an incomplete record before replay", () => {
  const gate = promotionGate(candidate({ reason: "" }), CASES);
  assert.equal(gate.verdict, "refused");
  assert.equal(gate.reason, "incomplete_record");
  assert.equal(gate.replayed, 0);
});

test("promotion gate passes a narrow ruling that breaks nothing", () => {
  const narrow = candidate({
    scope: { kind: "credit", customerId: "CUST-NOBODY" },
  });
  const gate = promotionGate(narrow, CASES);
  assert.equal(gate.verdict, "promotable");
  assert.equal(gate.replayed, 20);
  assert.equal(gate.brokenCases.length, 0);
});
