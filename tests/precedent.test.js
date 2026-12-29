import assert from "node:assert/strict";
import test from "node:test";

import { decideCredit } from "../src/engine.js";
import {
  AUTHORITY_ORDER,
  isExpired,
  promoteLearning,
  validatePrecedent,
} from "../src/precedent.js";
import { MekoAdapter, MEKO_RETRIEVAL_RULE } from "../src/meko-adapter.js";
import { BASE_POLICY } from "../src/cases.js";

function capPrecedent(overrides = {}) {
  return {
    id: "PREC-CAP-T",
    title: "Cap for Customer B",
    status: "promoted",
    promotedBy: "owner",
    reason: "Owner capped this customer while cash flow is tight.",
    scope: { kind: "credit", customerId: "CUST-B" },
    effect: { type: "cap_credit", limit: 6000000 },
    nominalLimit: 6000000,
    expiresAt: "2027-06-30",
    reviewTrigger: { type: "outcome_count", count: 3 },
    sourceEvidence: [{ kind: "owner_ruling", ref: "owner-note-1" }],
    ...overrides,
  };
}

function creditWith(precedents) {
  return decideCredit({
    ledger: {
      cash: 50000000,
      reserveFloor: 10000000,
      earmarkedForCredit: 0,
      receivables: [],
      payables: [
        { id: "PAY-1", supplierId: "SUP-A", amount: 8000000, dueDate: "2027-01-03", status: "open" },
      ],
      stock: [{ sku: "PLASTIC-BAG-50", qty: 2000, unitCost: 8000 }],
    },
    policy: BASE_POLICY,
    customer: { id: "CUST-B", historyKnown: true, latePayments: 2, defaults: 0 },
    request: {
      id: "CR-T",
      customerId: "CUST-B",
      amount: 12000000,
      costAmount: 9600000,
      termDays: 21,
      date: "2026-12-28",
      sku: "PLASTIC-BAG-50",
      qty: 1200,
    },
    precedents,
  });
}

test("authority order is owner, policy, promoted precedent, agent learning", () => {
  assert.deepEqual(AUTHORITY_ORDER, [
    "owner_override",
    "shop_policy",
    "promoted_precedent",
    "agent_learning",
  ]);
});

test("a complete promoted precedent validates clean", () => {
  assert.deepEqual(validatePrecedent(capPrecedent()), []);
});

test("validation names every missing promotion field", () => {
  const problems = validatePrecedent({
    id: "PREC-BAD",
    status: "promoted",
    promotedBy: "agent",
    reason: "",
    scope: { kind: "credit" },
    effect: { type: "cap_credit", limit: 5000000 },
    nominalLimit: 6000000,
    expiresAt: null,
    reviewTrigger: null,
    sourceEvidence: [],
  });
  assert.ok(problems.some((p) => p.includes("not promoted by the owner")));
  assert.ok(problems.some((p) => p.includes("reason is missing")));
  assert.ok(problems.some((p) => p.includes("must equal the nominal limit")));
  assert.ok(problems.some((p) => p.includes("expiry date or a review trigger")));
  assert.ok(problems.some((p) => p.includes("source evidence is missing")));
});

test("precedent expiry boundary: expiry date governs, day after does not", () => {
  const precedent = capPrecedent({ expiresAt: "2026-12-28" });
  assert.equal(isExpired(precedent, "2026-12-28"), false);
  assert.equal(isExpired(precedent, "2026-12-29"), true);

  const onExpiryDay = creditWith([precedent]);
  assert.equal(onExpiryDay.packet.decision, "DENY");
  assert.equal(onExpiryDay.packet.governingRule.id, "PREC-CAP-T");
  assert.equal(onExpiryDay.packet.counterfactual.threshold, 6000000);

  const afterExpiry = creditWith([capPrecedent({ expiresAt: "2026-12-27" })]);
  assert.equal(afterExpiry.packet.decision, "APPROVE");
  const considered = afterExpiry.packet.precedentsConsidered.find(
    (entry) => entry.id === "PREC-CAP-T",
  );
  assert.equal(considered.governing, false);
  assert.ok(considered.reason.includes("expired"));
});

test("same level precedent conflict holds the decision", () => {
  const denyPrecedent = capPrecedent({
    id: "PREC-DENY-T",
    title: "No bon for Customer B",
    effect: { type: "deny_credit" },
    nominalLimit: 20000000,
  });
  const result = creditWith([capPrecedent(), denyPrecedent]);
  assert.equal(result.packet.decision, "HOLD");
  assert.equal(result.packet.conflict.state, "hold");
  assert.ok(result.packet.conflict.detail.includes("Authority conflict"));
  assert.ok(result.packet.conflict.detail.includes("PREC-CAP-T"));
  assert.ok(result.packet.conflict.detail.includes("PREC-DENY-T"));
});

test("private agent memory never becomes a rule on its own", () => {
  const result = decideCredit({
    ledger: {
      cash: 50000000,
      reserveFloor: 10000000,
      earmarkedForCredit: 0,
      receivables: [],
      payables: [],
      stock: [{ sku: "PLASTIC-BAG-50", qty: 2000, unitCost: 8000 }],
    },
    policy: BASE_POLICY,
    customer: { id: "CUST-B", historyKnown: true, latePayments: 2, defaults: 0 },
    request: {
      id: "CR-T",
      customerId: "CUST-B",
      amount: 12000000,
      costAmount: 9600000,
      termDays: 21,
      date: "2026-12-28",
      sku: "PLASTIC-BAG-50",
      qty: 1200,
    },
    precedents: [],
    agentLearnings: [{ id: "LEARN-T", agentId: "risk", text: "Deny this customer." }],
  });
  assert.equal(result.packet.decision, "APPROVE");
  assert.equal(result.packet.agentLearningsNotGoverning.length, 1);
  assert.equal(result.packet.governingRule.authority, "shop_policy");
});

test("promotion requires owner approval with a complete record", () => {
  const learning = { id: "LEARN-T", agentId: "risk", text: "Cap this customer." };
  const approval = {
    id: "PREC-NEW-T",
    title: "Cap for Customer B",
    reason: "Two late payments in one quarter.",
    scope: { kind: "credit", customerId: "CUST-B" },
    effect: { type: "cap_credit", limit: 6000000 },
    nominalLimit: 6000000,
    expiresAt: "2027-06-30",
    sourceEvidence: [{ kind: "payment_history", ref: "ledger-2026-q4" }],
    createdAt: "2026-12-28",
  };

  const agentAttempt = promoteLearning(learning, { ...approval, by: "agent" });
  assert.equal(agentAttempt.ok, false);
  assert.ok(agentAttempt.refusalReasons.some((r) => r.includes("owner approval")));

  const incomplete = promoteLearning(learning, {
    ...approval,
    by: "owner",
    sourceEvidence: [],
  });
  assert.equal(incomplete.ok, false);
  assert.ok(incomplete.refusalReasons.some((r) => r.includes("source evidence")));

  const promoted = promoteLearning(learning, { ...approval, by: "owner" });
  assert.equal(promoted.ok, true);
  assert.equal(promoted.precedent.status, "promoted");
  assert.equal(promoted.precedent.promotedBy, "owner");
  assert.equal(promoted.precedent.sourceLearningId, "LEARN-T");
  assert.deepEqual(validatePrecedent(promoted.precedent), []);
});

test("meko adapter is an honest stub with the retrieval rule encoded", async () => {
  assert.equal(MEKO_RETRIEVAL_RULE.promotedPrecedents, "knowledgebase_search");
  assert.equal(MEKO_RETRIEVAL_RULE.privateAgentMemory, "memory_search");
  const adapter = new MekoAdapter();
  await assert.rejects(
    () => adapter.retrievePromotedPrecedents("customer credit"),
    (error) => error.code === "MEKO_NOT_WIRED",
  );
  await assert.rejects(
    () => adapter.detectContextGaps("customer credit"),
    (error) => error.code === "MEKO_NOT_WIRED",
  );
});
