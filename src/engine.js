// BonBook core decision engine.
//
// Two decisions, one ledger, genuinely chained both ways:
//   - Approving customer credit (bon) ties up working capital at cost. The
//     goods leave stock, a receivable with a due date is created, and the
//     cash that can safely fund a supplier purchase order drops by the tied
//     amount (less any deposit the customer pays up front).
//   - Approving a supplier purchase order spends cash and raises stock, so
//     the working capital left to tie up in new customer credit drops by
//     the order total.
// Available cash is therefore the shared constraint both decisions read and
// move: cash, minus the reserve floor, minus capital already tied in bon,
// minus supplier payables due inside the reserve horizon.
//
// All money is integer Indonesian rupiah. No floats, no rounding surprises.
// Every decision returns a trace packet plus the resulting ledger. The input
// ledger is never mutated. A hold or denial returns the ledger unchanged.

import { sha256Hex } from "./hash.js";
import { isExpired, scopeMatches, validatePrecedent } from "./precedent.js";

export const DECISIONS = {
  APPROVE: "APPROVE",
  APPROVE_WITH_DEPOSIT: "APPROVE_WITH_DEPOSIT",
  APPROVE_WITH_VERIFICATION: "APPROVE_WITH_VERIFICATION",
  APPROVE_SPLIT: "APPROVE_SPLIT",
  HOLD: "HOLD",
  DENY: "DENY",
};

function clone(value) {
  return structuredClone(value);
}

function isPositiveNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isValidDate(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value + "T00:00:00Z"))
  );
}

export function addDays(isoDate, days) {
  const date = new Date(isoDate + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function ledgerProblems(ledger) {
  const missing = [];
  const contradictory = [];
  if (!ledger || typeof ledger !== "object") {
    return { missing: ["shop ledger"], contradictory };
  }
  for (const field of ["cash", "reserveFloor", "earmarkedForCredit"]) {
    if (typeof ledger[field] !== "number" || !Number.isFinite(ledger[field])) {
      missing.push("ledger field " + field);
    } else if (ledger[field] < 0) {
      contradictory.push("ledger field " + field + " is negative");
    }
  }
  for (const field of ["receivables", "payables", "stock"]) {
    if (!Array.isArray(ledger[field])) {
      missing.push("ledger rows " + field);
    }
  }
  if (Array.isArray(ledger.receivables)) {
    for (const row of ledger.receivables) {
      if (!(row.amount >= 0)) {
        contradictory.push("receivable row " + row.id + " has a negative amount");
      }
    }
  }
  if (Array.isArray(ledger.payables)) {
    for (const row of ledger.payables) {
      if (!(row.amount >= 0)) {
        contradictory.push("payable row " + row.id + " has a negative amount");
      }
    }
  }
  if (Array.isArray(ledger.stock)) {
    for (const row of ledger.stock) {
      if (!(row.qty >= 0)) {
        contradictory.push("stock row " + row.sku + " has a negative quantity");
      }
    }
  }
  return { missing, contradictory };
}

// The shared liquidity constraint. Payables due inside the reserve horizon
// are treated as already spoken for, because a bon approved today cannot be
// collected before those bills fall due.
export function availableCash(ledger, policy, decisionDate) {
  const horizonDays = policy.payableReserveHorizonDays;
  const horizonDate = addDays(decisionDate, horizonDays);
  const reservedPayables = ledger.payables.filter(
    (row) => row.status === "open" && row.dueDate <= horizonDate,
  );
  const payablesReserved = reservedPayables.reduce(
    (sum, row) => sum + row.amount,
    0,
  );
  const available =
    ledger.cash -
    ledger.reserveFloor -
    ledger.earmarkedForCredit -
    payablesReserved;
  return { available, payablesReserved, reservedPayables, horizonDate };
}

function ledgerSummary(ledger) {
  return {
    cash: ledger.cash,
    reserveFloor: ledger.reserveFloor,
    earmarkedForCredit: ledger.earmarkedForCredit,
    openReceivablesTotal: ledger.receivables
      .filter((row) => row.status === "open")
      .reduce((sum, row) => sum + row.amount, 0),
    openPayablesTotal: ledger.payables
      .filter((row) => row.status === "open")
      .reduce((sum, row) => sum + row.amount, 0),
    stock: ledger.stock.map((row) => ({ sku: row.sku, qty: row.qty })),
  };
}

function cashRow(ledger) {
  return {
    rowId: "LEDGER-CASH",
    type: "cash_position",
    cash: ledger.cash,
    reserveFloor: ledger.reserveFloor,
    earmarkedForCredit: ledger.earmarkedForCredit,
  };
}

// Classify every precedent the caller supplied, so the packet can show what
// was considered and exactly why each one did or did not govern.
function classifyPrecedents(precedents, context, decisionDate, requestAmount) {
  const considered = [];
  const governing = [];
  const invalidApplicable = [];
  const beyondScope = [];
  for (const precedent of precedents || []) {
    const entry = {
      id: precedent.id || null,
      title: precedent.title || "",
      status: precedent.status || null,
      effectType: precedent.effect ? precedent.effect.type : null,
      applicable: false,
      governing: false,
      reason: "",
    };
    if (!scopeMatches(precedent, context)) {
      entry.reason = "scope does not match this decision";
      considered.push(entry);
      continue;
    }
    entry.applicable = true;
    if (precedent.status !== "promoted") {
      entry.reason =
        "not promoted by the owner, private memory never governs on its own";
      considered.push(entry);
      continue;
    }
    const problems = validatePrecedent(precedent);
    if (problems.length > 0) {
      entry.reason = "promotion record invalid: " + problems.join("; ");
      invalidApplicable.push({ precedent, problems });
      considered.push(entry);
      continue;
    }
    if (isExpired(precedent, decisionDate)) {
      entry.reason =
        "expired on " + precedent.expiresAt + ", no longer governs";
      entry.expired = true;
      considered.push(entry);
      continue;
    }
    const capEffects = ["cap_credit", "cap_po", "split_po"];
    if (
      !capEffects.includes(precedent.effect.type) &&
      requestAmount > precedent.nominalLimit
    ) {
      entry.reason =
        "request exceeds the nominal limit this precedent covers";
      beyondScope.push(precedent);
      considered.push(entry);
      continue;
    }
    entry.governing = true;
    entry.reason = "promoted precedent in scope and in date";
    governing.push(precedent);
    considered.push(entry);
  }
  return { considered, governing, invalidApplicable, beyondScope };
}

function sameLevelConflict(governing, denyType) {
  const types = governing.map((p) => p.effect.type);
  if (types.includes(denyType) && types.length > 1) {
    return (
      "promoted precedents contradict each other: " +
      governing.map((p) => p.id + " (" + p.effect.type + ")").join(", ")
    );
  }
  const depositPcts = governing
    .filter((p) => p.effect.type === "require_deposit")
    .map((p) => p.effect.depositPct);
  if (new Set(depositPcts).size > 1) {
    return "promoted precedents demand different deposit percentages";
  }
  return null;
}

function finalizePacket(packet) {
  const hash = sha256Hex(packet);
  packet.packetHash = hash;
  packet.packetId = "PKT-" + hash.slice(0, 16);
  return packet;
}

function holdPacket(base, missingItems, conflictDetail, counterfactualFlip) {
  const packet = {
    ...base,
    decision: DECISIONS.HOLD,
    governingRule: {
      authority: "none_hold",
      id: null,
      title: "Decision held, no rule was allowed to guess",
    },
    conflict: {
      state: "hold",
      detail: conflictDetail,
      missingItems,
    },
    counterfactual: {
      metric: "missing_or_conflicting_item",
      threshold: null,
      current: null,
      flipCondition: counterfactualFlip,
    },
    ledgerAfter: base.ledgerBefore,
    chainEffect: {
      availableCashBefore: base.numbersUsed.availableCash,
      availableCashAfter: base.numbersUsed.availableCash,
      safePoTotalAfter: base.numbersUsed.safePoTotalBefore,
      maxAdditionalCreditCostAfter: base.numbersUsed.availableCash,
    },
  };
  packet.explanation =
    "Held. " +
    conflictDetail +
    " Missing or conflicting: " +
    missingItems.join("; ") +
    ". No ledger row changed.";
  return finalizePacket(packet);
}

// ---------------------------------------------------------------------------
// Customer credit (bon) decision.
// ---------------------------------------------------------------------------
export function decideCredit(input) {
  const { ledger, policy, customer, request } = input;
  const precedents = input.precedents || [];
  const agentLearnings = input.agentLearnings || [];
  const ownerOverride =
    input.ownerOverride && input.ownerOverride.by === "owner"
      ? input.ownerOverride
      : null;

  const missing = [];
  const contradictory = [];
  const ledgerCheck = ledgerProblems(ledger);
  missing.push(...ledgerCheck.missing);
  contradictory.push(...ledgerCheck.contradictory);

  if (!customer || !customer.id) missing.push("customer record");
  if (customer && customer.historyKnown !== true) {
    missing.push("customer payment history for " + (customer.id || "unknown"));
  }
  if (!request || !request.id) missing.push("credit request id");
  if (request && customer && request.customerId !== customer.id) {
    contradictory.push("request customer does not match the customer record");
  }
  if (request) {
    if (!isPositiveNumber(request.amount)) missing.push("credit amount");
    if (!isPositiveNumber(request.costAmount)) {
      missing.push("goods cost amount for the credit request");
    }
    if (!isPositiveNumber(request.termDays)) missing.push("credit term days");
    if (!isValidDate(request.date)) missing.push("credit request date");
    if (!request.sku) missing.push("credit request sku");
    if (!isPositiveNumber(request.qty)) missing.push("credit request quantity");
  }

  const safeLedger =
    ledger && Array.isArray(ledger.receivables) && Array.isArray(ledger.payables)
      ? ledger
      : { cash: 0, reserveFloor: 0, earmarkedForCredit: 0, receivables: [], payables: [], stock: [] };
  const decisionDate = request && isValidDate(request.date) ? request.date : "1970-01-01";
  const liquidity = availableCash(safeLedger, policy, decisionDate);
  const customerReceivables = safeLedger.receivables.filter(
    (row) => row.status === "open" && customer && row.customerId === customer.id,
  );
  const existingExposure = customerReceivables.reduce(
    (sum, row) => sum + row.amount,
    0,
  );
  const stockRow = Array.isArray(safeLedger.stock)
    ? safeLedger.stock.find((row) => request && row.sku === request.sku)
    : undefined;
  if (request && request.sku && !stockRow) {
    missing.push("stock record for sku " + request.sku);
  }
  let stockShortfall = 0;
  if (stockRow && request && isPositiveNumber(request.qty) && request.qty > stockRow.qty) {
    stockShortfall = request.qty - stockRow.qty;
    missing.push(
      "stock shortfall of " + stockShortfall + " units of " + request.sku,
    );
  }

  const classification = classifyPrecedents(
    precedents,
    {
      kind: "credit",
      customerId: request ? request.customerId : null,
      sku: request ? request.sku : null,
    },
    decisionDate,
    request && isPositiveNumber(request.amount) ? request.amount : 0,
  );

  const numbersUsed = {
    requestAmount: request ? request.amount : null,
    costAmount: request ? request.costAmount : null,
    termDays: request ? request.termDays : null,
    dueDate:
      request && isValidDate(request.date) && isPositiveNumber(request.termDays)
        ? addDays(request.date, request.termDays)
        : null,
    cash: safeLedger.cash,
    reserveFloor: safeLedger.reserveFloor,
    earmarkedForCreditBefore: safeLedger.earmarkedForCredit,
    payablesReserved: liquidity.payablesReserved,
    payableReserveHorizonDate: liquidity.horizonDate,
    availableCash: liquidity.available,
    safePoTotalBefore: Math.min(liquidity.available, policy.maxSinglePO),
    existingCustomerExposure: existingExposure,
    exposureHeadroom: policy.maxCustomerExposure - existingExposure,
    policyMaxSingleCredit: policy.maxSingleCredit,
    policyMaxCustomerExposure: policy.maxCustomerExposure,
    policyMaxCreditTermDays: policy.maxCreditTermDays,
    customerLatePayments: customer ? customer.latePayments : null,
    customerDefaults: customer ? customer.defaults : null,
    stockQtyBefore: stockRow ? stockRow.qty : null,
    stockShortfall,
  };

  const base = {
    kind: "credit",
    requestId: request ? request.id : null,
    date: request ? request.date : null,
    customerId: request ? request.customerId : null,
    numbersUsed,
    ledgerRowsCited: [
      cashRow(safeLedger),
      ...liquidity.reservedPayables.map((row) => ({
        rowId: row.id,
        type: "payable_reserved",
        supplierId: row.supplierId,
        amount: row.amount,
        dueDate: row.dueDate,
      })),
      ...customerReceivables.map((row) => ({
        rowId: row.id,
        type: "receivable_open",
        customerId: row.customerId,
        amount: row.amount,
        dueDate: row.dueDate,
      })),
      ...(stockRow
        ? [{ rowId: "STOCK-" + stockRow.sku, type: "stock", sku: stockRow.sku, qty: stockRow.qty }]
        : []),
    ],
    precedentsConsidered: classification.considered,
    agentLearningsNotGoverning: agentLearnings.map((learning) => ({
      id: learning.id,
      note: "private agent memory, never a rule on its own",
    })),
    ledgerBefore: ledgerSummary(safeLedger),
  };

  const conflictText = sameLevelConflict(classification.governing, "deny_credit");

  if (missing.length > 0 || contradictory.length > 0) {
    const items = [...missing, ...contradictory];
    return {
      packet: holdPacket(
        base,
        items,
        "Required context is missing or contradictory, so the decision abstains instead of guessing.",
        "Supply or correct: " + items.join("; ") + ", then rerun the decision.",
      ),
      ledger: clone(ledger),
    };
  }

  if (!ownerOverride && classification.invalidApplicable.length > 0) {
    const items = classification.invalidApplicable.map(
      (item) =>
        "valid promotion record for precedent " +
        item.precedent.id +
        " (" +
        item.problems.join("; ") +
        ")",
    );
    return {
      packet: holdPacket(
        base,
        items,
        "A precedent in scope has an invalid promotion record, so it cannot govern and cannot be silently ignored.",
        "Owner reviews the invalid precedent record, then rerun the decision.",
      ),
      ledger: clone(ledger),
    };
  }

  if (!ownerOverride && classification.beyondScope.length > 0) {
    const items = classification.beyondScope.map(
      (p) =>
        "owner ruling, request exceeds the nominal limit of precedent " + p.id,
    );
    return {
      packet: holdPacket(
        base,
        items,
        "The governing precedent does not cover a request this large.",
        "Owner rules on the larger request, then rerun the decision.",
      ),
      ledger: clone(ledger),
    };
  }

  if (!ownerOverride && conflictText) {
    return {
      packet: holdPacket(
        base,
        ["owner ruling to resolve the precedent conflict"],
        "Authority conflict at the same level: " + conflictText + ".",
        "Owner resolves the conflict between the promoted precedents, then rerun the decision.",
      ),
      ledger: clone(ledger),
    };
  }

  // From here the decision can be made. An owner override replaces precedent
  // effects (owner sits above promoted precedent) but never replaces shop
  // policy caps or the liquidity constraint, which are physical, not rulings.
  const governing = ownerOverride ? [] : classification.governing;
  const denyPrecedent = governing.find((p) => p.effect.type === "deny_credit");
  const depositPrecedent = governing.find(
    (p) => p.effect.type === "require_deposit",
  );
  const capPrecedents = governing.filter((p) => p.effect.type === "cap_credit");
  const precedentCap =
    capPrecedents.length > 0
      ? Math.min(...capPrecedents.map((p) => p.nominalLimit))
      : null;
  const bindingCapPrecedent =
    precedentCap === null
      ? null
      : capPrecedents.find((p) => p.nominalLimit === precedentCap);

  const depositPct = depositPrecedent ? depositPrecedent.effect.depositPct : 0;
  const depositAmount = Math.floor((request.amount * depositPct) / 100);
  const tiedCost = request.costAmount - depositAmount;
  const liquidityMaxSale =
    tiedCost > 0
      ? Math.floor((liquidity.available * request.amount) / tiedCost)
      : policy.maxSingleCredit;

  numbersUsed.depositPct = depositPct;
  numbersUsed.depositAmount = depositAmount;
  numbersUsed.tiedCost = tiedCost;
  numbersUsed.liquidityMaxSaleAmount = liquidityMaxSale;
  numbersUsed.precedentCap = precedentCap;

  const capCandidates = [
    {
      authority: "shop_policy",
      id: "POLICY-MAX-SINGLE-CREDIT",
      title: "Shop policy maximum single credit",
      value: policy.maxSingleCredit,
    },
    {
      authority: "shop_policy",
      id: "POLICY-MAX-CUSTOMER-EXPOSURE",
      title: "Shop policy maximum customer exposure headroom",
      value: numbersUsed.exposureHeadroom,
    },
    {
      authority: "shop_policy",
      id: "POLICY-LIQUIDITY",
      title: "Liquidity headroom from available cash",
      value: liquidityMaxSale,
    },
  ];
  if (precedentCap !== null) {
    capCandidates.push({
      authority: "promoted_precedent",
      id: bindingCapPrecedent.id,
      title: bindingCapPrecedent.title,
      value: precedentCap,
    });
  }
  const bindingCap = capCandidates.reduce((best, candidate) =>
    candidate.value < best.value ? candidate : best,
  );
  numbersUsed.bindingCap = bindingCap.value;
  numbersUsed.bindingCapId = bindingCap.id;

  const conflictState = ownerOverride
    ? {
        state: "resolved_by_authority",
        detail:
          "Owner override outranks promoted precedent. Override reason: " +
          (ownerOverride.reason || "not stated") +
          ". Shop policy caps and liquidity still applied.",
        missingItems: [],
      }
    : { state: "none", detail: "No authority conflict.", missingItems: [] };

  function deny(governingRule, counterfactual, explanation) {
    const packet = {
      ...base,
      decision: DECISIONS.DENY,
      governingRule,
      conflict: conflictState,
      counterfactual,
      ledgerAfter: base.ledgerBefore,
      chainEffect: {
        availableCashBefore: liquidity.available,
        availableCashAfter: liquidity.available,
        safePoTotalAfter: numbersUsed.safePoTotalBefore,
        maxAdditionalCreditCostAfter: liquidity.available,
      },
      explanation,
    };
    return { packet: finalizePacket(packet), ledger: clone(ledger) };
  }

  if (ownerOverride && ownerOverride.decision === "deny") {
    return deny(
      { authority: "owner_override", id: ownerOverride.id || null, title: "Owner override denial" },
      {
        metric: "owner_ruling",
        threshold: null,
        current: request.amount,
        flipCondition: "Only a new owner ruling flips this denial.",
      },
      "Denied by owner override. No ledger row changed.",
    );
  }

  if (request.termDays > policy.maxCreditTermDays) {
    return deny(
      {
        authority: "shop_policy",
        id: "POLICY-MAX-CREDIT-TERM",
        title: "Shop policy maximum credit term",
      },
      {
        metric: "term_days",
        threshold: policy.maxCreditTermDays,
        current: request.termDays,
        flipCondition:
          "A term at or below " +
          policy.maxCreditTermDays +
          " days passes the policy term check.",
      },
      "Denied. Term " +
        request.termDays +
        " days exceeds the shop policy maximum of " +
        policy.maxCreditTermDays +
        " days. No ledger row changed.",
    );
  }

  if (
    typeof policy.denyIfDefaultsAtLeast === "number" &&
    customer.defaults >= policy.denyIfDefaultsAtLeast
  ) {
    return deny(
      {
        authority: "shop_policy",
        id: "POLICY-DEFAULTS",
        title: "Shop policy default threshold",
      },
      {
        metric: "customer_defaults",
        threshold: policy.denyIfDefaultsAtLeast - 1,
        current: customer.defaults,
        flipCondition:
          "Fewer than " +
          policy.denyIfDefaultsAtLeast +
          " recorded defaults passes the policy default check.",
      },
      "Denied by shop policy default threshold. No ledger row changed.",
    );
  }

  if (denyPrecedent) {
    return deny(
      {
        authority: "promoted_precedent",
        id: denyPrecedent.id,
        title: denyPrecedent.title,
        reason: denyPrecedent.reason,
      },
      {
        metric: "credit_amount",
        threshold: denyPrecedent.nominalLimit,
        current: request.amount,
        flipCondition:
          "This precedent denies credit inside its scope. An owner override, or the precedent expiring or being reviewed, flips it.",
      },
      "Denied under promoted precedent " +
        denyPrecedent.id +
        ": " +
        denyPrecedent.reason +
        " No ledger row changed.",
    );
  }

  if (request.amount > bindingCap.value) {
    return deny(
      {
        authority: bindingCap.authority,
        id: bindingCap.id,
        title: bindingCap.title,
      },
      {
        metric: "credit_amount",
        threshold: bindingCap.value,
        current: request.amount,
        flipCondition:
          "A request at or below IDR " +
          bindingCap.value +
          " would be approved" +
          (depositPrecedent ? " with the required deposit" : "") +
          ", subject to the other checks in this packet.",
      },
      "Denied in full. Request IDR " +
        request.amount +
        " exceeds the binding cap of IDR " +
        bindingCap.value +
        " from " +
        bindingCap.id +
        ". No ledger row changed.",
    );
  }

  // Approved. Apply the chain: deposit in, capital tied, receivable created
  // with its due date, stock out.
  const nextLedger = clone(ledger);
  nextLedger.cash += depositAmount;
  nextLedger.earmarkedForCredit += tiedCost;
  const receivable = {
    id: "REC-" + request.id,
    customerId: request.customerId,
    amount: request.amount - depositAmount,
    dueDate: numbersUsed.dueDate,
    status: "open",
  };
  nextLedger.receivables.push(receivable);
  const nextStockRow = nextLedger.stock.find((row) => row.sku === request.sku);
  nextStockRow.qty -= request.qty;

  const afterLiquidity = availableCash(nextLedger, policy, decisionDate);
  numbersUsed.receivableAmount = receivable.amount;
  numbersUsed.stockQtyAfter = nextStockRow.qty;

  const governingRule = ownerOverride
    ? {
        authority: "owner_override",
        id: ownerOverride.id || null,
        title: "Owner override approval",
        reason: ownerOverride.reason || "",
      }
    : depositPrecedent
      ? {
          authority: "promoted_precedent",
          id: depositPrecedent.id,
          title: depositPrecedent.title,
          reason: depositPrecedent.reason,
        }
      : bindingCapPrecedent
        ? {
            authority: "promoted_precedent",
            id: bindingCapPrecedent.id,
            title: bindingCapPrecedent.title,
            reason: bindingCapPrecedent.reason,
          }
        : {
            authority: "shop_policy",
            id: bindingCap.id,
            title: bindingCap.title,
          };

  const decision = depositPrecedent
    ? DECISIONS.APPROVE_WITH_DEPOSIT
    : DECISIONS.APPROVE;

  const packet = {
    ...base,
    decision,
    governingRule,
    conflict: conflictState,
    counterfactual: {
      metric: "credit_amount",
      threshold: bindingCap.value,
      current: request.amount,
      flipCondition:
        "A request above IDR " +
        bindingCap.value +
        " would not be approved in full under " +
        bindingCap.id +
        ".",
    },
    ledgerAfter: ledgerSummary(nextLedger),
    chainEffect: {
      availableCashBefore: liquidity.available,
      availableCashAfter: afterLiquidity.available,
      safePoTotalAfter: Math.min(afterLiquidity.available, policy.maxSinglePO),
      maxAdditionalCreditCostAfter: afterLiquidity.available,
      receivableCreated: receivable,
      capitalTied: tiedCost,
    },
    explanation:
      (depositPrecedent
        ? "Approved with a deposit of IDR " +
          depositAmount +
          " under promoted precedent " +
          depositPrecedent.id +
          ". "
        : "Approved. ") +
      "Receivable IDR " +
      receivable.amount +
      " due " +
      receivable.dueDate +
      ". Capital tied IDR " +
      tiedCost +
      ", so available cash moves from IDR " +
      liquidity.available +
      " to IDR " +
      afterLiquidity.available +
      " and the safe purchase order total is now IDR " +
      Math.min(afterLiquidity.available, policy.maxSinglePO) +
      ".",
  };
  return { packet: finalizePacket(packet), ledger: nextLedger };
}

// ---------------------------------------------------------------------------
// Supplier purchase order decision.
// ---------------------------------------------------------------------------
export function decidePurchaseOrder(input) {
  const { ledger, policy, supplier, request } = input;
  const precedents = input.precedents || [];
  const agentLearnings = input.agentLearnings || [];
  const ownerOverride =
    input.ownerOverride && input.ownerOverride.by === "owner"
      ? input.ownerOverride
      : null;

  const missing = [];
  const contradictory = [];
  const ledgerCheck = ledgerProblems(ledger);
  missing.push(...ledgerCheck.missing);
  contradictory.push(...ledgerCheck.contradictory);

  if (!supplier || !supplier.id) missing.push("supplier record");
  if (supplier && supplier.historyKnown !== true) {
    missing.push("supplier delivery history for " + (supplier.id || "unknown"));
  }
  if (!request || !request.id) missing.push("purchase order request id");
  if (request && supplier && request.supplierId !== supplier.id) {
    contradictory.push("request supplier does not match the supplier record");
  }
  if (request) {
    if (!isPositiveNumber(request.qty)) missing.push("purchase order quantity");
    if (!isPositiveNumber(request.unitPrice)) {
      missing.push("purchase order unit price");
    }
    if (!isValidDate(request.date)) missing.push("purchase order request date");
    if (!request.sku) missing.push("purchase order sku");
  }

  const safeLedger =
    ledger && Array.isArray(ledger.receivables) && Array.isArray(ledger.payables)
      ? ledger
      : { cash: 0, reserveFloor: 0, earmarkedForCredit: 0, receivables: [], payables: [], stock: [] };
  const decisionDate = request && isValidDate(request.date) ? request.date : "1970-01-01";
  const liquidity = availableCash(safeLedger, policy, decisionDate);
  const total =
    request && isPositiveNumber(request.qty) && isPositiveNumber(request.unitPrice)
      ? request.qty * request.unitPrice
      : null;
  const stockRow = Array.isArray(safeLedger.stock)
    ? safeLedger.stock.find((row) => request && row.sku === request.sku)
    : undefined;

  const classification = classifyPrecedents(
    precedents,
    {
      kind: "po",
      supplierId: request ? request.supplierId : null,
      sku: request ? request.sku : null,
    },
    decisionDate,
    total || 0,
  );

  const numbersUsed = {
    qty: request ? request.qty : null,
    unitPrice: request ? request.unitPrice : null,
    orderTotal: total,
    cash: safeLedger.cash,
    reserveFloor: safeLedger.reserveFloor,
    earmarkedForCredit: safeLedger.earmarkedForCredit,
    payablesReserved: liquidity.payablesReserved,
    payableReserveHorizonDate: liquidity.horizonDate,
    availableCash: liquidity.available,
    safePoTotalBefore: Math.min(liquidity.available, policy.maxSinglePO),
    policyMaxSinglePO: policy.maxSinglePO,
    supplierShortWeightIncidents: supplier
      ? supplier.shortWeightIncidents
      : null,
    supplierLateDeliveries: supplier ? supplier.lateDeliveries : null,
    stockQtyBefore: stockRow ? stockRow.qty : 0,
  };

  const base = {
    kind: "po",
    requestId: request ? request.id : null,
    date: request ? request.date : null,
    supplierId: request ? request.supplierId : null,
    numbersUsed,
    ledgerRowsCited: [
      cashRow(safeLedger),
      ...liquidity.reservedPayables.map((row) => ({
        rowId: row.id,
        type: "payable_reserved",
        supplierId: row.supplierId,
        amount: row.amount,
        dueDate: row.dueDate,
      })),
      ...(stockRow
        ? [{ rowId: "STOCK-" + stockRow.sku, type: "stock", sku: stockRow.sku, qty: stockRow.qty }]
        : []),
    ],
    precedentsConsidered: classification.considered,
    agentLearningsNotGoverning: agentLearnings.map((learning) => ({
      id: learning.id,
      note: "private agent memory, never a rule on its own",
    })),
    ledgerBefore: ledgerSummary(safeLedger),
  };

  const conflictText = sameLevelConflict(classification.governing, "deny_po");

  if (missing.length > 0 || contradictory.length > 0) {
    const items = [...missing, ...contradictory];
    return {
      packet: holdPacket(
        base,
        items,
        "Required context is missing or contradictory, so the decision abstains instead of guessing.",
        "Supply or correct: " + items.join("; ") + ", then rerun the decision.",
      ),
      ledger: clone(ledger),
    };
  }

  if (!ownerOverride && classification.invalidApplicable.length > 0) {
    const items = classification.invalidApplicable.map(
      (item) =>
        "valid promotion record for precedent " +
        item.precedent.id +
        " (" +
        item.problems.join("; ") +
        ")",
    );
    return {
      packet: holdPacket(
        base,
        items,
        "A precedent in scope has an invalid promotion record, so it cannot govern and cannot be silently ignored.",
        "Owner reviews the invalid precedent record, then rerun the decision.",
      ),
      ledger: clone(ledger),
    };
  }

  if (!ownerOverride && classification.beyondScope.length > 0) {
    const items = classification.beyondScope.map(
      (p) =>
        "owner ruling, request exceeds the nominal limit of precedent " + p.id,
    );
    return {
      packet: holdPacket(
        base,
        items,
        "The governing precedent does not cover an order this large.",
        "Owner rules on the larger order, then rerun the decision.",
      ),
      ledger: clone(ledger),
    };
  }

  if (!ownerOverride && conflictText) {
    return {
      packet: holdPacket(
        base,
        ["owner ruling to resolve the precedent conflict"],
        "Authority conflict at the same level: " + conflictText + ".",
        "Owner resolves the conflict between the promoted precedents, then rerun the decision.",
      ),
      ledger: clone(ledger),
    };
  }

  const governing = ownerOverride ? [] : classification.governing;
  const denyPrecedent = governing.find((p) => p.effect.type === "deny_po");
  const verifyPrecedent = governing.find(
    (p) => p.effect.type === "require_verification",
  );
  const splitPrecedent = governing.find((p) => p.effect.type === "split_po");
  const capPrecedents = governing.filter((p) => p.effect.type === "cap_po");
  const precedentCap =
    capPrecedents.length > 0
      ? Math.min(...capPrecedents.map((p) => p.nominalLimit))
      : null;
  const bindingCapPrecedent =
    precedentCap === null
      ? null
      : capPrecedents.find((p) => p.nominalLimit === precedentCap);

  numbersUsed.precedentCap = precedentCap;
  numbersUsed.splitTrancheCap = splitPrecedent
    ? splitPrecedent.nominalLimit
    : null;

  const capCandidates = [
    {
      authority: "shop_policy",
      id: "POLICY-LIQUIDITY",
      title: "Liquidity headroom from available cash",
      value: liquidity.available,
    },
    {
      authority: "shop_policy",
      id: "POLICY-MAX-SINGLE-PO",
      title: "Shop policy maximum single purchase order",
      value: policy.maxSinglePO,
    },
  ];
  if (precedentCap !== null) {
    capCandidates.push({
      authority: "promoted_precedent",
      id: bindingCapPrecedent.id,
      title: bindingCapPrecedent.title,
      value: precedentCap,
    });
  }
  const bindingCap = capCandidates.reduce((best, candidate) =>
    candidate.value < best.value ? candidate : best,
  );
  numbersUsed.bindingCap = bindingCap.value;
  numbersUsed.bindingCapId = bindingCap.id;

  const conflictState = ownerOverride
    ? {
        state: "resolved_by_authority",
        detail:
          "Owner override outranks promoted precedent. Override reason: " +
          (ownerOverride.reason || "not stated") +
          ". Shop policy caps and liquidity still applied.",
        missingItems: [],
      }
    : { state: "none", detail: "No authority conflict.", missingItems: [] };

  function deny(governingRule, counterfactual, explanation) {
    const packet = {
      ...base,
      decision: DECISIONS.DENY,
      governingRule,
      conflict: conflictState,
      counterfactual,
      ledgerAfter: base.ledgerBefore,
      chainEffect: {
        availableCashBefore: liquidity.available,
        availableCashAfter: liquidity.available,
        safePoTotalAfter: numbersUsed.safePoTotalBefore,
        maxAdditionalCreditCostAfter: liquidity.available,
      },
      explanation,
    };
    return { packet: finalizePacket(packet), ledger: clone(ledger) };
  }

  if (ownerOverride && ownerOverride.decision === "deny") {
    return deny(
      { authority: "owner_override", id: ownerOverride.id || null, title: "Owner override denial" },
      {
        metric: "owner_ruling",
        threshold: null,
        current: total,
        flipCondition: "Only a new owner ruling flips this denial.",
      },
      "Denied by owner override. No ledger row changed.",
    );
  }

  if (denyPrecedent) {
    return deny(
      {
        authority: "promoted_precedent",
        id: denyPrecedent.id,
        title: denyPrecedent.title,
        reason: denyPrecedent.reason,
      },
      {
        metric: "po_total",
        threshold: denyPrecedent.nominalLimit,
        current: total,
        flipCondition:
          "This precedent denies orders inside its scope. An owner override, or the precedent expiring or being reviewed, flips it.",
      },
      "Denied under promoted precedent " +
        denyPrecedent.id +
        ": " +
        denyPrecedent.reason +
        " No ledger row changed.",
    );
  }

  // Split orders: the first tranche goes now, the rest waits. A split can
  // rescue an order whose full total exceeds the tranche cap, as long as the
  // tranche itself fits liquidity and policy.
  if (
    splitPrecedent &&
    total > splitPrecedent.nominalLimit &&
    splitPrecedent.nominalLimit <= liquidity.available &&
    splitPrecedent.nominalLimit <= policy.maxSinglePO &&
    !verifyPrecedent
  ) {
    const trancheQty = Math.floor(
      splitPrecedent.nominalLimit / request.unitPrice,
    );
    const trancheAmount = trancheQty * request.unitPrice;
    const nextLedger = clone(ledger);
    nextLedger.cash -= trancheAmount;
    let nextStockRow = nextLedger.stock.find((row) => row.sku === request.sku);
    if (!nextStockRow) {
      nextStockRow = { sku: request.sku, qty: 0, unitCost: request.unitPrice };
      nextLedger.stock.push(nextStockRow);
    }
    nextStockRow.qty += trancheQty;
    const afterLiquidity = availableCash(nextLedger, policy, decisionDate);
    numbersUsed.trancheQty = trancheQty;
    numbersUsed.trancheAmount = trancheAmount;
    numbersUsed.remainingAmount = total - trancheAmount;
    numbersUsed.stockQtyAfter = nextStockRow.qty;
    const packet = {
      ...base,
      decision: DECISIONS.APPROVE_SPLIT,
      governingRule: {
        authority: "promoted_precedent",
        id: splitPrecedent.id,
        title: splitPrecedent.title,
        reason: splitPrecedent.reason,
      },
      conflict: conflictState,
      counterfactual: {
        metric: "po_total",
        threshold: splitPrecedent.nominalLimit,
        current: total,
        flipCondition:
          "An order at or below IDR " +
          splitPrecedent.nominalLimit +
          " would go in one tranche under this precedent.",
      },
      ledgerAfter: ledgerSummary(nextLedger),
      chainEffect: {
        availableCashBefore: liquidity.available,
        availableCashAfter: afterLiquidity.available,
        safePoTotalAfter: Math.min(afterLiquidity.available, policy.maxSinglePO),
        maxAdditionalCreditCostAfter: afterLiquidity.available,
        trancheAmount,
        remainingAmount: total - trancheAmount,
      },
      explanation:
        "Approved as a split order under promoted precedent " +
        splitPrecedent.id +
        ". First tranche IDR " +
        trancheAmount +
        " for " +
        trancheQty +
        " units now, IDR " +
        (total - trancheAmount) +
        " waits. Available cash moves from IDR " +
        liquidity.available +
        " to IDR " +
        afterLiquidity.available +
        ", so the maximum additional bon cost that can be tied is now IDR " +
        afterLiquidity.available +
        ".",
    };
    return { packet: finalizePacket(packet), ledger: nextLedger };
  }

  if (total > bindingCap.value) {
    return deny(
      {
        authority: bindingCap.authority,
        id: bindingCap.id,
        title: bindingCap.title,
      },
      {
        metric: "po_total",
        threshold: bindingCap.value,
        current: total,
        maxQtyAtThreshold: Math.floor(bindingCap.value / request.unitPrice),
        flipCondition:
          "An order at or below IDR " +
          bindingCap.value +
          " (at most " +
          Math.floor(bindingCap.value / request.unitPrice) +
          " units at this unit price) would be approved, subject to the other checks in this packet.",
      },
      "Denied in full. Order total IDR " +
        total +
        " exceeds the binding cap of IDR " +
        bindingCap.value +
        " from " +
        bindingCap.id +
        ". Available cash is IDR " +
        liquidity.available +
        " after the reserve floor, capital tied in bon, and payables due inside the horizon. No ledger row changed.",
    );
  }

  if (verifyPrecedent) {
    // Verification comes before money moves: the order is approved subject
    // to checking the delivery, and the ledger stays untouched until then.
    numbersUsed.pendingVerificationAmount = total;
    const packet = {
      ...base,
      decision: DECISIONS.APPROVE_WITH_VERIFICATION,
      governingRule: {
        authority: "promoted_precedent",
        id: verifyPrecedent.id,
        title: verifyPrecedent.title,
        reason: verifyPrecedent.reason,
      },
      conflict: conflictState,
      counterfactual: {
        metric: "po_total",
        threshold: bindingCap.value,
        current: total,
        flipCondition:
          "An order above IDR " +
          bindingCap.value +
          " would not be approved in full under " +
          bindingCap.id +
          ". The verification step itself flips only when the precedent expires, is reviewed, or the owner overrides it.",
      },
      ledgerAfter: base.ledgerBefore,
      chainEffect: {
        availableCashBefore: liquidity.available,
        availableCashAfter: liquidity.available,
        safePoTotalAfter: numbersUsed.safePoTotalBefore,
        maxAdditionalCreditCostAfter: liquidity.available,
        pendingVerificationAmount: total,
      },
      explanation:
        "Approved subject to delivery verification under promoted precedent " +
        verifyPrecedent.id +
        ": " +
        verifyPrecedent.reason +
        " Cash and stock move only after verification passes, so available cash stays IDR " +
        liquidity.available +
        " for now.",
    };
    return { packet: finalizePacket(packet), ledger: clone(ledger) };
  }

  const nextLedger = clone(ledger);
  nextLedger.cash -= total;
  let nextStockRow = nextLedger.stock.find((row) => row.sku === request.sku);
  if (!nextStockRow) {
    nextStockRow = { sku: request.sku, qty: 0, unitCost: request.unitPrice };
    nextLedger.stock.push(nextStockRow);
  }
  nextStockRow.qty += request.qty;
  const afterLiquidity = availableCash(nextLedger, policy, decisionDate);
  numbersUsed.stockQtyAfter = nextStockRow.qty;

  const governingRule = ownerOverride
    ? {
        authority: "owner_override",
        id: ownerOverride.id || null,
        title: "Owner override approval",
        reason: ownerOverride.reason || "",
      }
    : bindingCapPrecedent
      ? {
          authority: "promoted_precedent",
          id: bindingCapPrecedent.id,
          title: bindingCapPrecedent.title,
          reason: bindingCapPrecedent.reason,
        }
      : {
          authority: "shop_policy",
          id: bindingCap.id,
          title: bindingCap.title,
        };

  const packet = {
    ...base,
    decision: DECISIONS.APPROVE,
    governingRule,
    conflict: conflictState,
    counterfactual: {
      metric: "po_total",
      threshold: bindingCap.value,
      current: total,
      maxQtyAtThreshold: Math.floor(bindingCap.value / request.unitPrice),
      flipCondition:
        "An order above IDR " +
        bindingCap.value +
        " would not be approved in full under " +
        bindingCap.id +
        ".",
    },
    ledgerAfter: ledgerSummary(nextLedger),
    chainEffect: {
      availableCashBefore: liquidity.available,
      availableCashAfter: afterLiquidity.available,
      safePoTotalAfter: Math.min(afterLiquidity.available, policy.maxSinglePO),
      maxAdditionalCreditCostAfter: afterLiquidity.available,
    },
    explanation:
      "Approved. Cash falls by IDR " +
      total +
      " and stock of " +
      request.sku +
      " rises to " +
      nextStockRow.qty +
      " units. Available cash moves from IDR " +
      liquidity.available +
      " to IDR " +
      afterLiquidity.available +
      ", so the maximum additional bon cost that can be tied is now IDR " +
      afterLiquidity.available +
      ".",
  };
  return { packet: finalizePacket(packet), ledger: nextLedger };
}
