import assert from "node:assert/strict";
import test from "node:test";

import { decideCredit, decidePurchaseOrder } from "../src/engine.js";
import { BASE_POLICY } from "../src/cases.js";

function ledger(overrides = {}) {
  return {
    cash: 50000000,
    reserveFloor: 10000000,
    earmarkedForCredit: 0,
    receivables: [],
    payables: [
      { id: "PAY-1", supplierId: "SUP-A", amount: 8000000, dueDate: "2027-01-03", status: "open" },
    ],
    stock: [
      { sku: "PLASTIC-BAG-50", qty: 2000, unitCost: 8000 },
      { sku: "FILM-ROLL", qty: 200, unitCost: 45000 },
    ],
    ...overrides,
  };
}

const CUSTOMER = { id: "CUST-B", historyKnown: true, latePayments: 0, defaults: 0 };
const SUPPLIER = { id: "SUP-B", historyKnown: true, shortWeightIncidents: 0, lateDeliveries: 0 };

function creditInput(overrides = {}) {
  return {
    ledger: ledger(),
    policy: BASE_POLICY,
    customer: CUSTOMER,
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
    ...overrides,
  };
}

function poInput(overrides = {}) {
  return {
    ledger: ledger(),
    policy: BASE_POLICY,
    supplier: SUPPLIER,
    request: {
      id: "PO-T",
      supplierId: "SUP-B",
      sku: "FILM-ROLL",
      qty: 600,
      unitPrice: 50000,
      date: "2026-12-28",
    },
    precedents: [],
    ...overrides,
  };
}

test("chain credit then order: bon approval makes a safe order unsafe", () => {
  // Available cash starts at 50,000,000 - 10,000,000 - 0 - 8,000,000 = 32,000,000.
  const orderBefore = decidePurchaseOrder(poInput());
  assert.equal(orderBefore.packet.decision, "APPROVE");
  assert.equal(orderBefore.packet.numbersUsed.availableCash, 32000000);

  const credit = decideCredit(creditInput());
  assert.equal(credit.packet.decision, "APPROVE");
  assert.equal(credit.packet.chainEffect.availableCashBefore, 32000000);
  assert.equal(credit.packet.chainEffect.availableCashAfter, 22400000);
  assert.equal(credit.packet.chainEffect.safePoTotalAfter, 22400000);
  assert.equal(credit.packet.chainEffect.receivableCreated.amount, 12000000);
  assert.equal(credit.packet.chainEffect.receivableCreated.dueDate, "2027-01-18");
  assert.equal(credit.ledger.earmarkedForCredit, 9600000);
  assert.equal(
    credit.ledger.stock.find((row) => row.sku === "PLASTIC-BAG-50").qty,
    800,
  );

  const orderAfter = decidePurchaseOrder(poInput({ ledger: credit.ledger }));
  assert.equal(orderAfter.packet.decision, "DENY");
  assert.equal(orderAfter.packet.governingRule.id, "POLICY-LIQUIDITY");
  assert.equal(orderAfter.packet.counterfactual.threshold, 22400000);
  assert.equal(orderAfter.packet.counterfactual.maxQtyAtThreshold, 448);
  assert.deepEqual(orderAfter.ledger, credit.ledger);
});

test("chain order then credit: order approval makes a safe bon unsafe", () => {
  const creditBefore = decideCredit(creditInput());
  assert.equal(creditBefore.packet.decision, "APPROVE");

  const order = decidePurchaseOrder(
    poInput({
      request: {
        id: "PO-T2",
        supplierId: "SUP-B",
        sku: "FILM-ROLL",
        qty: 480,
        unitPrice: 50000,
        date: "2026-12-28",
      },
    }),
  );
  assert.equal(order.packet.decision, "APPROVE");
  assert.equal(order.ledger.cash, 26000000);
  assert.equal(
    order.ledger.stock.find((row) => row.sku === "FILM-ROLL").qty,
    680,
  );
  assert.equal(order.packet.chainEffect.availableCashAfter, 8000000);
  assert.equal(order.packet.chainEffect.maxAdditionalCreditCostAfter, 8000000);

  const creditAfter = decideCredit(creditInput({ ledger: order.ledger }));
  assert.equal(creditAfter.packet.decision, "DENY");
  assert.equal(creditAfter.packet.governingRule.id, "POLICY-LIQUIDITY");
  // Liquidity of 8,000,000 at a cost ratio of 9,600,000 / 12,000,000 allows
  // a sale of exactly 10,000,000.
  assert.equal(creditAfter.packet.counterfactual.threshold, 10000000);
  assert.deepEqual(creditAfter.ledger, order.ledger);
});

test("counterfactual threshold flips exactly at the stated number", () => {
  const credit = decideCredit(creditInput());
  const orderLedger = credit.ledger;
  const atThreshold = decidePurchaseOrder(
    poInput({
      ledger: orderLedger,
      request: {
        id: "PO-AT",
        supplierId: "SUP-B",
        sku: "FILM-ROLL",
        qty: 448,
        unitPrice: 50000,
        date: "2026-12-28",
      },
    }),
  );
  assert.equal(atThreshold.packet.numbersUsed.orderTotal, 22400000);
  assert.equal(atThreshold.packet.decision, "APPROVE");

  const aboveThreshold = decidePurchaseOrder(
    poInput({
      ledger: orderLedger,
      request: {
        id: "PO-ABOVE",
        supplierId: "SUP-B",
        sku: "FILM-ROLL",
        qty: 449,
        unitPrice: 50000,
        date: "2026-12-28",
      },
    }),
  );
  assert.equal(aboveThreshold.packet.numbersUsed.orderTotal, 22450000);
  assert.equal(aboveThreshold.packet.decision, "DENY");
  assert.equal(aboveThreshold.packet.counterfactual.threshold, 22400000);
});

test("hold on missing customer history names the missing item", () => {
  const result = decideCredit(
    creditInput({
      customer: { id: "CUST-B", historyKnown: false, latePayments: null, defaults: null },
    }),
  );
  assert.equal(result.packet.decision, "HOLD");
  assert.equal(result.packet.conflict.state, "hold");
  assert.ok(
    result.packet.conflict.missingItems.some((item) =>
      item.includes("customer payment history"),
    ),
  );
  assert.deepEqual(result.ledger, ledger());
});

test("hold on missing supplier history names the missing item", () => {
  const result = decidePurchaseOrder(
    poInput({
      supplier: { id: "SUP-B", historyKnown: false, shortWeightIncidents: null, lateDeliveries: null },
    }),
  );
  assert.equal(result.packet.decision, "HOLD");
  assert.ok(
    result.packet.conflict.missingItems.some((item) =>
      item.includes("supplier delivery history"),
    ),
  );
});

test("input ledger is never mutated", () => {
  const input = creditInput();
  const snapshot = structuredClone(input.ledger);
  decideCredit(input);
  assert.deepEqual(input.ledger, snapshot);
});

test("packet hash is deterministic and changes when numbers change", () => {
  const first = decideCredit(creditInput()).packet;
  const second = decideCredit(creditInput()).packet;
  assert.equal(first.packetHash, second.packetHash);
  assert.equal(first.packetId, second.packetId);
  const changed = decideCredit(
    creditInput({
      request: { ...creditInput().request, amount: 11000000, costAmount: 8800000, qty: 1100 },
    }),
  ).packet;
  assert.notEqual(first.packetHash, changed.packetHash);
});

test("owner override outranks precedent but not liquidity", () => {
  const capPrecedent = {
    id: "PREC-CAP-T",
    title: "Cap for Customer B",
    status: "promoted",
    promotedBy: "owner",
    reason: "Owner capped this customer.",
    scope: { kind: "credit", customerId: "CUST-B" },
    effect: { type: "cap_credit", limit: 6000000 },
    nominalLimit: 6000000,
    expiresAt: "2027-06-30",
    reviewTrigger: { type: "outcome_count", count: 3 },
    sourceEvidence: [{ kind: "owner_ruling", ref: "owner-note-1" }],
  };
  const overridden = decideCredit(
    creditInput({
      precedents: [capPrecedent],
      ownerOverride: { id: "OWN-T", by: "owner", decision: "approve", reason: "Settled in cash." },
    }),
  );
  assert.equal(overridden.packet.decision, "APPROVE");
  assert.equal(overridden.packet.governingRule.authority, "owner_override");
  assert.equal(overridden.packet.conflict.state, "resolved_by_authority");

  const stillBound = decideCredit(
    creditInput({
      ledger: ledger({ cash: 20000000 }),
      precedents: [capPrecedent],
      ownerOverride: { id: "OWN-T", by: "owner", decision: "approve", reason: "Settled in cash." },
    }),
  );
  // Available cash is 20,000,000 - 10,000,000 - 8,000,000 = 2,000,000, so the
  // liquidity cap binds even under an owner override.
  assert.equal(stillBound.packet.decision, "DENY");
  assert.equal(stillBound.packet.governingRule.id, "POLICY-LIQUIDITY");
});

test("request beyond a precedent nominal limit holds for the owner", () => {
  const depositPrecedent = {
    id: "PREC-DEP-T",
    title: "Deposit for Customer B",
    status: "promoted",
    promotedBy: "owner",
    reason: "Late payments.",
    scope: { kind: "credit", customerId: "CUST-B" },
    effect: { type: "require_deposit", depositPct: 30 },
    nominalLimit: 10000000,
    expiresAt: "2027-06-30",
    reviewTrigger: { type: "outcome_count", count: 3 },
    sourceEvidence: [{ kind: "owner_ruling", ref: "owner-note-2" }],
  };
  const result = decideCredit(creditInput({ precedents: [depositPrecedent] }));
  assert.equal(result.packet.decision, "HOLD");
  assert.ok(
    result.packet.conflict.missingItems.some((item) =>
      item.includes("nominal limit"),
    ),
  );
});
