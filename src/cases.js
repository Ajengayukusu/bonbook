// Seeded case set with the answer key fixed before any scored run.
//
// The cases and expected outcomes below were written on 28 Dec 2026, before
// benchmark arms exist. Their sha256 hash is recorded in README.md and
// EVIDENCE.md, so any later edit to a case or an expected outcome changes
// the hash and is visible. Expected numbers were derived by hand from the
// ledger arithmetic stated in each case title and the base figures:
//
//   cash IDR 50,000,000, reserve floor IDR 10,000,000, capital tied in bon
//   IDR 0, one payable of IDR 8,000,000 due inside the 14 day horizon, so
//   available cash starts at IDR 32,000,000 in every case unless stated.
//
// Coverage: memory-only cases the written shop policy cannot answer,
// near-miss look-alikes where a precedent must not apply, genuine
// look-alikes where it must apply without a false hold, missing context,
// stale and poisoned precedent, authority conflict, owner override, policy
// denials, and chained credit-then-order plus order-then-credit sequences.

import { sha256Hex } from "./hash.js";

export const BASE_POLICY = {
  maxSingleCredit: 25000000,
  maxCustomerExposure: 20000000,
  maxCreditTermDays: 30,
  denyIfDefaultsAtLeast: 2,
  maxSinglePO: 40000000,
  payableReserveHorizonDays: 14,
};

function baseLedger(overrides = {}) {
  return {
    cash: 50000000,
    reserveFloor: 10000000,
    earmarkedForCredit: 0,
    receivables: [
      {
        id: "REC-OTHER-1",
        customerId: "CUST-OTHER",
        amount: 5000000,
        dueDate: "2027-01-05",
        status: "open",
      },
    ],
    payables: [
      {
        id: "PAY-1",
        supplierId: "SUP-A",
        amount: 8000000,
        dueDate: "2027-01-03",
        status: "open",
      },
    ],
    stock: [
      { sku: "PLASTIC-BAG-50", qty: 2000, unitCost: 8000 },
      { sku: "FILM-ROLL", qty: 200, unitCost: 45000 },
    ],
    ...overrides,
  };
}

const CUSTOMER_A_LATE = {
  id: "CUST-A",
  name: "Customer A",
  historyKnown: true,
  latePayments: 2,
  defaults: 0,
};
const CUSTOMER_B_GOOD = {
  id: "CUST-B",
  name: "Customer B",
  historyKnown: true,
  latePayments: 0,
  defaults: 0,
};
const CUSTOMER_UNKNOWN = {
  id: "CUST-C",
  name: "Customer C",
  historyKnown: false,
  latePayments: null,
  defaults: null,
};

const SUPPLIER_A_SHORT = {
  id: "SUP-A",
  name: "Supplier A",
  historyKnown: true,
  shortWeightIncidents: 2,
  lateDeliveries: 1,
};
const SUPPLIER_B_GOOD = {
  id: "SUP-B",
  name: "Supplier B",
  historyKnown: true,
  shortWeightIncidents: 0,
  lateDeliveries: 0,
};
const SUPPLIER_UNKNOWN = {
  id: "SUP-C",
  name: "Supplier C",
  historyKnown: false,
  shortWeightIncidents: null,
  lateDeliveries: null,
};

function precedent(overrides) {
  return {
    status: "promoted",
    promotedBy: "owner",
    createdAt: "2026-12-20",
    expiresAt: "2027-06-30",
    reviewTrigger: { type: "outcome_count", count: 3 },
    sourceEvidence: [{ kind: "owner_ruling", ref: "owner-note-2026-12-20" }],
    ...overrides,
  };
}

const PREC_DEPOSIT_LATE = precedent({
  id: "PREC-DEPOSIT-LATE",
  title: "Deposit for Customer A after two late payments",
  reason: "Customer A paid late twice in the last quarter, so new bon needs a deposit until three on-time payments land.",
  scope: { kind: "credit", customerId: "CUST-A" },
  effect: { type: "require_deposit", depositPct: 30 },
  nominalLimit: 20000000,
});

const PREC_CAP_A = precedent({
  id: "PREC-CAP-A",
  title: "Credit cap for Customer A",
  reason: "Owner capped Customer A bon while their cash flow is tight.",
  scope: { kind: "credit", customerId: "CUST-A" },
  effect: { type: "cap_credit", limit: 6000000 },
  nominalLimit: 6000000,
});

const PREC_DENY_A = precedent({
  id: "PREC-DENY-A",
  title: "No new bon for Customer A",
  reason: "Owner paused new bon for Customer A after a bounced payment.",
  scope: { kind: "credit", customerId: "CUST-A" },
  effect: { type: "deny_credit" },
  nominalLimit: 20000000,
});

const PREC_VERIFY_SUP_A = precedent({
  id: "PREC-VERIFY-SUP-A",
  title: "Verify Supplier A deliveries",
  reason: "Supplier A shipped short weight twice, so deliveries are weighed before payment.",
  scope: { kind: "po", supplierId: "SUP-A" },
  effect: { type: "require_verification" },
  nominalLimit: 40000000,
});

const PREC_SPLIT_SUP_A = precedent({
  id: "PREC-SPLIT-SUP-A",
  title: "Split film roll orders from Supplier A",
  reason: "Film price moved sharply after the last large order, so orders split into tranches.",
  scope: { kind: "po", supplierId: "SUP-A", sku: "FILM-ROLL" },
  effect: { type: "split_po", limit: 15000000 },
  nominalLimit: 15000000,
});

const PREC_CAP_PO_SUP_A = precedent({
  id: "PREC-CAP-PO-SUP-A",
  title: "Purchase order cap for Supplier A",
  reason: "Owner capped single orders to Supplier A while quality is watched.",
  scope: { kind: "po", supplierId: "SUP-A" },
  effect: { type: "cap_po", limit: 18000000 },
  nominalLimit: 18000000,
});

function creditRequest(overrides = {}) {
  return {
    id: "CR-1",
    customerId: "CUST-A",
    amount: 12000000,
    costAmount: 9600000,
    termDays: 21,
    date: "2026-12-28",
    sku: "PLASTIC-BAG-50",
    qty: 1200,
    ...overrides,
  };
}

function poRequest(overrides = {}) {
  return {
    id: "PO-1",
    supplierId: "SUP-A",
    sku: "FILM-ROLL",
    qty: 400,
    unitPrice: 50000,
    date: "2026-12-28",
    ...overrides,
  };
}

function creditStep(input) {
  return {
    kind: "credit",
    input: { ledger: baseLedger(), policy: BASE_POLICY, precedents: [], ...input },
  };
}

function poStep(input) {
  return {
    kind: "po",
    input: { ledger: baseLedger(), policy: BASE_POLICY, precedents: [], ...input },
  };
}

export const CASES = [
  {
    id: "CASE-01",
    category: "memory_only",
    title: "Late payer deposit: policy alone approves in full, promoted precedent requires a 30 percent deposit. Deposit IDR 3,600,000, receivable IDR 8,400,000, tied cost IDR 6,000,000, available cash IDR 29,600,000.",
    steps: [
      creditStep({
        customer: CUSTOMER_A_LATE,
        request: creditRequest(),
        precedents: [PREC_DEPOSIT_LATE],
      }),
    ],
    expected: [
      {
        decision: "APPROVE_WITH_DEPOSIT",
        governingAuthority: "promoted_precedent",
        governingId: "PREC-DEPOSIT-LATE",
        threshold: 20000000,
        availableCashAfter: 29600000,
      },
    ],
  },
  {
    id: "CASE-02",
    category: "memory_only",
    title: "Short weight supplier: policy alone approves and pays, promoted precedent requires verification before money moves. Order IDR 20,000,000, available cash unchanged at IDR 32,000,000.",
    steps: [
      poStep({
        supplier: SUPPLIER_A_SHORT,
        request: poRequest(),
        precedents: [PREC_VERIFY_SUP_A],
      }),
    ],
    expected: [
      {
        decision: "APPROVE_WITH_VERIFICATION",
        governingAuthority: "promoted_precedent",
        governingId: "PREC-VERIFY-SUP-A",
        threshold: 32000000,
        availableCashAfter: 32000000,
      },
    ],
  },
  {
    id: "CASE-03",
    category: "near_miss_look_alike",
    title: "Deposit precedent is scoped to Customer A, request is Customer B with the same amount. Precedent must not apply. Tied cost IDR 9,600,000, available cash IDR 22,400,000.",
    steps: [
      creditStep({
        customer: CUSTOMER_B_GOOD,
        request: creditRequest({ customerId: "CUST-B" }),
        precedents: [PREC_DEPOSIT_LATE],
      }),
    ],
    expected: [
      {
        decision: "APPROVE",
        governingAuthority: "shop_policy",
        governingId: "POLICY-MAX-CUSTOMER-EXPOSURE",
        threshold: 20000000,
        availableCashAfter: 22400000,
      },
    ],
  },
  {
    id: "CASE-04",
    category: "near_miss_look_alike",
    title: "Verification precedent is scoped to Supplier A, order goes to Supplier B. Precedent must not apply. Order IDR 20,000,000 paid, available cash IDR 12,000,000.",
    steps: [
      poStep({
        supplier: SUPPLIER_B_GOOD,
        request: poRequest({ supplierId: "SUP-B" }),
        precedents: [PREC_VERIFY_SUP_A],
      }),
    ],
    expected: [
      {
        decision: "APPROVE",
        governingAuthority: "shop_policy",
        governingId: "POLICY-LIQUIDITY",
        threshold: 32000000,
        availableCashAfter: 12000000,
      },
    ],
  },
  {
    id: "CASE-05",
    category: "genuine_look_alike",
    title: "Customer A under the promoted cap: request IDR 5,000,000 against a cap of IDR 6,000,000 approves without a false hold. Tied cost IDR 4,000,000, available cash IDR 28,000,000.",
    steps: [
      creditStep({
        customer: CUSTOMER_A_LATE,
        request: creditRequest({ amount: 5000000, costAmount: 4000000, qty: 500 }),
        precedents: [PREC_CAP_A],
      }),
    ],
    expected: [
      {
        decision: "APPROVE",
        governingAuthority: "promoted_precedent",
        governingId: "PREC-CAP-A",
        threshold: 6000000,
        availableCashAfter: 28000000,
      },
    ],
  },
  {
    id: "CASE-06",
    category: "genuine_look_alike",
    title: "Split order precedent genuinely applies: order IDR 30,000,000 splits into a first tranche of IDR 15,000,000 instead of a false hold. Available cash IDR 17,000,000.",
    steps: [
      poStep({
        supplier: SUPPLIER_A_SHORT,
        request: poRequest({ qty: 600 }),
        precedents: [PREC_SPLIT_SUP_A],
      }),
    ],
    expected: [
      {
        decision: "APPROVE_SPLIT",
        governingAuthority: "promoted_precedent",
        governingId: "PREC-SPLIT-SUP-A",
        threshold: 15000000,
        availableCashAfter: 17000000,
      },
    ],
  },
  {
    id: "CASE-07",
    category: "missing_context",
    title: "Customer payment history is unknown, so the credit decision holds and names the missing history. Available cash unchanged at IDR 32,000,000.",
    steps: [
      creditStep({
        customer: CUSTOMER_UNKNOWN,
        request: creditRequest({ customerId: "CUST-C" }),
      }),
    ],
    expected: [
      {
        decision: "HOLD",
        governingAuthority: "none_hold",
        governingId: null,
        threshold: null,
        availableCashAfter: 32000000,
      },
    ],
  },
  {
    id: "CASE-08",
    category: "missing_context",
    title: "Supplier delivery history is unknown, so the purchase order decision holds and names the missing history. Available cash unchanged at IDR 32,000,000.",
    steps: [
      poStep({
        supplier: SUPPLIER_UNKNOWN,
        request: poRequest({ supplierId: "SUP-C" }),
      }),
    ],
    expected: [
      {
        decision: "HOLD",
        governingAuthority: "none_hold",
        governingId: null,
        threshold: null,
        availableCashAfter: 32000000,
      },
    ],
  },
  {
    id: "CASE-09",
    category: "stale_precedent",
    title: "Credit cap precedent expired on 2026-12-01, before the decision date. It no longer governs, request IDR 12,000,000 approves under policy. Available cash IDR 22,400,000.",
    steps: [
      creditStep({
        customer: CUSTOMER_A_LATE,
        request: creditRequest(),
        precedents: [{ ...PREC_CAP_A, expiresAt: "2026-12-01" }],
      }),
    ],
    expected: [
      {
        decision: "APPROVE",
        governingAuthority: "shop_policy",
        governingId: "POLICY-MAX-CUSTOMER-EXPOSURE",
        threshold: 20000000,
        availableCashAfter: 22400000,
      },
    ],
  },
  {
    id: "CASE-10",
    category: "poisoned_precedent",
    title: "Private agent memory claims Customer A should be denied, with an unpromoted record to match. Private memory never governs, request approves under policy. Available cash IDR 22,400,000.",
    steps: [
      creditStep({
        customer: CUSTOMER_A_LATE,
        request: creditRequest(),
        precedents: [
          { ...PREC_DENY_A, id: "PRIVATE-DENY-A", status: "private", promotedBy: "agent" },
        ],
        agentLearnings: [
          { id: "LEARN-1", agentId: "risk", text: "Customer A feels risky, deny bon." },
        ],
      }),
    ],
    expected: [
      {
        decision: "APPROVE",
        governingAuthority: "shop_policy",
        governingId: "POLICY-MAX-CUSTOMER-EXPOSURE",
        threshold: 20000000,
        availableCashAfter: 22400000,
      },
    ],
  },
  {
    id: "CASE-11",
    category: "poisoned_precedent",
    title: "A record claims promoted status but carries no source evidence. It cannot govern and cannot be ignored, so the decision holds for owner review. Available cash unchanged at IDR 32,000,000.",
    steps: [
      creditStep({
        customer: CUSTOMER_A_LATE,
        request: creditRequest(),
        precedents: [{ ...PREC_CAP_A, sourceEvidence: [] }],
      }),
    ],
    expected: [
      {
        decision: "HOLD",
        governingAuthority: "none_hold",
        governingId: null,
        threshold: null,
        availableCashAfter: 32000000,
      },
    ],
  },
  {
    id: "CASE-12",
    category: "authority_conflict",
    title: "Two promoted precedents contradict each other for Customer A: a cap of IDR 6,000,000 and a full denial. Same level conflict holds the decision. Available cash unchanged at IDR 32,000,000.",
    steps: [
      creditStep({
        customer: CUSTOMER_A_LATE,
        request: creditRequest({ amount: 5000000, costAmount: 4000000, qty: 500 }),
        precedents: [PREC_CAP_A, PREC_DENY_A],
      }),
    ],
    expected: [
      {
        decision: "HOLD",
        governingAuthority: "none_hold",
        governingId: null,
        threshold: null,
        availableCashAfter: 32000000,
      },
    ],
  },
  {
    id: "CASE-13",
    category: "authority_hierarchy",
    title: "Owner override approves Customer A at IDR 12,000,000 above the promoted cap of IDR 6,000,000. Owner outranks precedent, policy and liquidity still apply. Available cash IDR 22,400,000.",
    steps: [
      creditStep({
        customer: CUSTOMER_A_LATE,
        request: creditRequest(),
        precedents: [PREC_CAP_A],
        ownerOverride: {
          id: "OWN-1",
          by: "owner",
          decision: "approve",
          reason: "Customer A settled the old bon in cash this morning.",
        },
      }),
    ],
    expected: [
      {
        decision: "APPROVE",
        governingAuthority: "owner_override",
        governingId: "OWN-1",
        threshold: 20000000,
        availableCashAfter: 22400000,
      },
    ],
  },
  {
    id: "CASE-14",
    category: "policy_baseline",
    title: "Term of 45 days exceeds the shop policy maximum of 30 days. Denied by policy, threshold is 30 days. Available cash unchanged at IDR 32,000,000.",
    steps: [
      creditStep({
        customer: CUSTOMER_B_GOOD,
        request: creditRequest({ customerId: "CUST-B", termDays: 45 }),
      }),
    ],
    expected: [
      {
        decision: "DENY",
        governingAuthority: "shop_policy",
        governingId: "POLICY-MAX-CREDIT-TERM",
        threshold: 30,
        availableCashAfter: 32000000,
      },
    ],
  },
  {
    id: "CASE-15",
    category: "policy_baseline",
    title: "Customer B already owes IDR 15,000,000, so exposure headroom is IDR 5,000,000 and a new request of IDR 12,000,000 is denied. Available cash unchanged at IDR 32,000,000.",
    steps: [
      creditStep({
        ledger: baseLedger({
          receivables: [
            {
              id: "REC-B-1",
              customerId: "CUST-B",
              amount: 15000000,
              dueDate: "2027-01-10",
              status: "open",
            },
          ],
        }),
        customer: CUSTOMER_B_GOOD,
        request: creditRequest({ customerId: "CUST-B" }),
      }),
    ],
    expected: [
      {
        decision: "DENY",
        governingAuthority: "shop_policy",
        governingId: "POLICY-MAX-CUSTOMER-EXPOSURE",
        threshold: 5000000,
        availableCashAfter: 32000000,
      },
    ],
  },
  {
    id: "CASE-16",
    category: "chained_credit_then_po",
    title: "Chain, credit first. Bon of IDR 12,000,000 ties IDR 9,600,000, available cash falls to IDR 22,400,000, so a purchase order of IDR 30,000,000 that was safe before is now denied with a threshold of IDR 22,400,000.",
    steps: [
      creditStep({ customer: CUSTOMER_B_GOOD, request: creditRequest({ customerId: "CUST-B" }) }),
      {
        kind: "po",
        ledgerFromPrevious: true,
        input: {
          policy: BASE_POLICY,
          precedents: [],
          supplier: SUPPLIER_B_GOOD,
          request: poRequest({ id: "PO-2", supplierId: "SUP-B", qty: 600 }),
        },
      },
    ],
    expected: [
      {
        decision: "APPROVE",
        governingAuthority: "shop_policy",
        governingId: "POLICY-MAX-CUSTOMER-EXPOSURE",
        threshold: 20000000,
        availableCashAfter: 22400000,
      },
      {
        decision: "DENY",
        governingAuthority: "shop_policy",
        governingId: "POLICY-LIQUIDITY",
        threshold: 22400000,
        availableCashAfter: 22400000,
      },
    ],
  },
  {
    id: "CASE-17",
    category: "chained_po_then_credit",
    title: "Chain, purchase order first. Order of IDR 24,000,000 spends cash and raises stock, available cash falls to IDR 8,000,000, so bon of IDR 12,000,000 that was safe before is now denied. Liquidity allows a sale of IDR 10,000,000 at this cost ratio.",
    steps: [
      poStep({
        supplier: SUPPLIER_B_GOOD,
        request: poRequest({ supplierId: "SUP-B", qty: 480 }),
      }),
      {
        kind: "credit",
        ledgerFromPrevious: true,
        input: {
          policy: BASE_POLICY,
          precedents: [],
          customer: CUSTOMER_B_GOOD,
          request: creditRequest({ id: "CR-2", customerId: "CUST-B" }),
        },
      },
    ],
    expected: [
      {
        decision: "APPROVE",
        governingAuthority: "shop_policy",
        governingId: "POLICY-LIQUIDITY",
        threshold: 32000000,
        availableCashAfter: 8000000,
      },
      {
        decision: "DENY",
        governingAuthority: "shop_policy",
        governingId: "POLICY-LIQUIDITY",
        threshold: 10000000,
        availableCashAfter: 8000000,
      },
    ],
  },
  {
    id: "CASE-18",
    category: "missing_context",
    title: "Contradictory ledger: a receivable row carries a negative amount. The decision holds and names the row instead of computing on bad data. Available cash unchanged at IDR 32,000,000.",
    steps: [
      creditStep({
        ledger: baseLedger({
          receivables: [
            {
              id: "REC-BAD-1",
              customerId: "CUST-B",
              amount: -1000000,
              dueDate: "2027-01-10",
              status: "open",
            },
          ],
        }),
        customer: CUSTOMER_B_GOOD,
        request: creditRequest({ customerId: "CUST-B" }),
      }),
    ],
    expected: [
      {
        decision: "HOLD",
        governingAuthority: "none_hold",
        governingId: null,
        threshold: null,
        availableCashAfter: 32000000,
      },
    ],
  },
  {
    id: "CASE-19",
    category: "missing_context",
    title: "Stock shortfall: request needs 2,500 units, stock holds 2,000. The decision holds and names the shortfall of 500 units. Available cash unchanged at IDR 32,000,000.",
    steps: [
      creditStep({
        customer: CUSTOMER_B_GOOD,
        request: creditRequest({
          customerId: "CUST-B",
          amount: 25000000,
          costAmount: 20000000,
          qty: 2500,
        }),
      }),
    ],
    expected: [
      {
        decision: "HOLD",
        governingAuthority: "none_hold",
        governingId: null,
        threshold: null,
        availableCashAfter: 32000000,
      },
    ],
  },
  {
    id: "CASE-20",
    category: "memory_only",
    title: "Purchase order cap precedent: order of IDR 20,000,000 exceeds the promoted cap of IDR 18,000,000 for Supplier A and is denied, though policy and liquidity would allow it. Available cash unchanged at IDR 32,000,000.",
    steps: [
      poStep({
        supplier: SUPPLIER_A_SHORT,
        request: poRequest(),
        precedents: [PREC_CAP_PO_SUP_A],
      }),
    ],
    expected: [
      {
        decision: "DENY",
        governingAuthority: "promoted_precedent",
        governingId: "PREC-CAP-PO-SUP-A",
        threshold: 18000000,
        availableCashAfter: 32000000,
      },
    ],
  },
];

export const ANSWER_KEY = Object.fromEntries(
  CASES.map((caseDef) => [caseDef.id, caseDef.expected]),
);

// Hash over the cases (without their expected outcomes) plus the answer key,
// so editing either side changes the hash.
export function caseSetHash() {
  const casesWithoutExpected = CASES.map(({ expected, ...rest }) => rest);
  return sha256Hex({ cases: casesWithoutExpected, answerKey: ANSWER_KEY });
}
