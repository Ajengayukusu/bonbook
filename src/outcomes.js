// Slice 2: precedents must earn their keep, and promotion must survive replay.
//
// Outcome writeback: when reality lands (paid, late, defaulted, delivered
// full, short weight, late delivery) it is scored against the precedent that
// governed the decision. A precedent whose outcomes keep failing is flagged,
// then returned to the owner. The scorecard is plain data, append-only.
//
// Promotion gate: a candidate ruling is replayed against the locked case set
// before it may govern. If it would change a decision the answer key says is
// correct (a false hold, a false approval, a changed condition), promotion
// is refused and the refusal names the cases it broke.

import { runCase } from "./case-runner.js";
import { validatePrecedent } from "./precedent.js";

export const OUTCOME_KINDS = {
  paid_on_time: "success",
  delivered_full: "success",
  paid_late: "failure",
  defaulted: "failure",
  short_weight: "failure",
  late_delivery: "failure",
};

export function emptyScorecard(precedentId) {
  return { precedentId, outcomes: [], successes: 0, failures: 0, verdict: "untested" };
}

function verdictFor(successes, failures) {
  const total = successes + failures;
  if (total === 0) return "untested";
  if (failures >= 3 || (failures >= 2 && failures > successes)) return "return_to_owner";
  if (failures >= 2) return "flagged";
  if (failures === 1) return "watch";
  return "trusted";
}

// Returns a new scorecard; the input is never mutated.
export function recordOutcome(scorecard, outcome) {
  const kind = OUTCOME_KINDS[outcome.kind];
  if (!kind) throw new Error("unknown outcome kind: " + outcome.kind);
  const entry = {
    kind: outcome.kind,
    result: kind,
    packetId: outcome.packetId || null,
    date: outcome.date || null,
    note: outcome.note || "",
  };
  const successes = scorecard.successes + (kind === "success" ? 1 : 0);
  const failures = scorecard.failures + (kind === "failure" ? 1 : 0);
  return {
    precedentId: scorecard.precedentId,
    outcomes: [...scorecard.outcomes, entry],
    successes,
    failures,
    verdict: verdictFor(successes, failures),
  };
}

// Replay a candidate precedent against locked cases. The candidate is added
// to every step's precedent list; a case "breaks" when any step decision no
// longer matches the fixed answer key.
export function promotionGate(candidate, cases) {
  const problems = validatePrecedent(candidate);
  if (problems.length > 0) {
    return { verdict: "refused", reason: "incomplete_record", problems, brokenCases: [], replayed: 0 };
  }
  const brokenCases = [];
  for (const caseDef of cases) {
    const replay = {
      ...caseDef,
      steps: caseDef.steps.map((step) => ({
        ...step,
        input: { ...step.input, precedents: [...(step.input.precedents || []), candidate] },
      })),
    };
    const packets = runCase(replay);
    packets.forEach((packet, i) => {
      const expected = caseDef.expected[i].decision;
      if (packet.decision !== expected) {
        brokenCases.push({
          caseId: caseDef.id,
          step: i + 1,
          expected,
          got: packet.decision,
          falseHold: packet.decision === "HOLD" && expected !== "HOLD",
        });
      }
    });
  }
  if (brokenCases.length > 0) {
    return {
      verdict: "refused",
      reason: "regression_replay",
      problems: [],
      brokenCases,
      replayed: cases.length,
    };
  }
  return { verdict: "promotable", reason: "replay_clean", problems: [], brokenCases, replayed: cases.length };
}
