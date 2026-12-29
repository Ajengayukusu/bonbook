// Precedent model for BonBook.
//
// A precedent is a past ruling that a human owner promoted into shared shop
// truth. Private agent memory is never a rule on its own: it can only become
// a precedent through promoteLearning, which requires an owner approval that
// carries a reason, a scope, a nominal limit, an expiry or review trigger,
// and source evidence.
//
// Authority order, highest first:
//   owner override > shop policy > promoted precedent > agent learning
// A higher authority resolves a conflict with a lower one and the resolution
// stays visible in the decision packet. Two promoted precedents that
// contradict each other at the same level hold the decision for the owner.

export const AUTHORITY_ORDER = [
  "owner_override",
  "shop_policy",
  "promoted_precedent",
  "agent_learning",
];

export const PRECEDENT_EFFECTS = [
  "cap_credit",
  "require_deposit",
  "deny_credit",
  "cap_po",
  "split_po",
  "require_verification",
  "deny_po",
];

const CAP_EFFECTS = new Set(["cap_credit", "cap_po", "split_po"]);

// Returns a list of problems. An empty list means the precedent is valid and
// may govern a decision. Validation is structural: it checks that the
// promotion record is complete, not that the ruling is wise.
export function validatePrecedent(precedent) {
  const problems = [];
  if (!precedent || typeof precedent !== "object") {
    return ["precedent record is missing"];
  }
  if (!precedent.id) problems.push("precedent id is missing");
  if (precedent.status !== "promoted") {
    problems.push("precedent status is not promoted");
  }
  if (precedent.promotedBy !== "owner") {
    problems.push("precedent was not promoted by the owner");
  }
  if (!precedent.reason || String(precedent.reason).trim() === "") {
    problems.push("precedent reason is missing");
  }
  if (!precedent.scope || typeof precedent.scope !== "object") {
    problems.push("precedent scope is missing");
  } else if (!["credit", "po", "both"].includes(precedent.scope.kind)) {
    problems.push("precedent scope kind must be credit, po, or both");
  }
  if (!precedent.effect || !PRECEDENT_EFFECTS.includes(precedent.effect.type)) {
    problems.push("precedent effect type is missing or unknown");
  }
  if (
    typeof precedent.nominalLimit !== "number" ||
    !(precedent.nominalLimit > 0)
  ) {
    problems.push("precedent nominal limit is missing or not positive");
  }
  if (precedent.effect && CAP_EFFECTS.has(precedent.effect.type)) {
    // For a cap or split effect the nominal limit is the cap itself, so the
    // two numbers can never drift apart and confuse a reader.
    if (precedent.effect.limit !== precedent.nominalLimit) {
      problems.push("cap effect limit must equal the nominal limit");
    }
  }
  if (
    precedent.effect &&
    precedent.effect.type === "require_deposit" &&
    !(precedent.effect.depositPct > 0 && precedent.effect.depositPct < 100)
  ) {
    problems.push("deposit effect needs a depositPct between 1 and 99");
  }
  const hasExpiry = Boolean(precedent.expiresAt);
  const hasReviewTrigger = Boolean(
    precedent.reviewTrigger &&
      (precedent.reviewTrigger.type || precedent.reviewTrigger.description),
  );
  if (!hasExpiry && !hasReviewTrigger) {
    problems.push("precedent needs an expiry date or a review trigger");
  }
  if (
    !Array.isArray(precedent.sourceEvidence) ||
    precedent.sourceEvidence.length === 0 ||
    precedent.sourceEvidence.some((item) => !item || !item.ref)
  ) {
    problems.push("precedent source evidence is missing");
  }
  return problems;
}

export function isExpired(precedent, decisionDate) {
  if (!precedent.expiresAt) return false;
  // Dates are ISO calendar dates (YYYY-MM-DD), so string order is date order.
  // A precedent expiring on the decision date itself still governs that day.
  return precedent.expiresAt < decisionDate;
}

// Scope match only. Validity and expiry are checked separately so the packet
// can say exactly why a matching precedent did or did not govern.
export function scopeMatches(precedent, context) {
  const scope = precedent.scope || {};
  if (scope.kind !== "both" && scope.kind !== context.kind) return false;
  if (scope.customerId && scope.customerId !== context.customerId) return false;
  if (scope.supplierId && scope.supplierId !== context.supplierId) return false;
  if (scope.sku && scope.sku !== context.sku) return false;
  return true;
}

// The only path from private agent memory to shared truth. The agent that
// learned something cannot promote its own learning; the owner must approve
// with the full promotion record. A refusal is returned as data so it can be
// traced, never silently dropped.
export function promoteLearning(learning, approval) {
  const refusalReasons = [];
  if (!learning || !learning.id) {
    refusalReasons.push("learning record is missing");
  }
  if (!approval || approval.by !== "owner") {
    refusalReasons.push("promotion requires owner approval");
  }
  if (refusalReasons.length > 0) {
    return { ok: false, refusalReasons };
  }
  const precedent = {
    id: approval.id,
    title: approval.title || "",
    status: "promoted",
    promotedBy: "owner",
    reason: approval.reason,
    scope: approval.scope,
    effect: approval.effect,
    nominalLimit: approval.nominalLimit,
    expiresAt: approval.expiresAt || null,
    reviewTrigger: approval.reviewTrigger || null,
    sourceEvidence: approval.sourceEvidence,
    sourceLearningId: learning.id,
    createdAt: approval.createdAt || null,
  };
  const problems = validatePrecedent(precedent);
  if (problems.length > 0) {
    return { ok: false, refusalReasons: problems };
  }
  return { ok: true, precedent };
}
