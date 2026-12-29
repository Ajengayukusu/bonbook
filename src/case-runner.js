// Runs seeded cases through the engine and compares each packet against the
// fixed answer key. A step marked ledgerFromPrevious receives the ledger the
// previous step produced, which is how the chained sequences are expressed.

import { decideCredit, decidePurchaseOrder } from "./engine.js";

export function runCase(caseDef) {
  const packets = [];
  let previousLedger = null;
  for (const step of caseDef.steps) {
    const input = { ...step.input };
    if (step.ledgerFromPrevious) {
      input.ledger = previousLedger;
    }
    const result =
      step.kind === "credit" ? decideCredit(input) : decidePurchaseOrder(input);
    packets.push(result.packet);
    previousLedger = result.ledger;
  }
  return packets;
}

export function checkCase(caseDef) {
  const packets = runCase(caseDef);
  const failures = [];
  caseDef.expected.forEach((expected, index) => {
    const packet = packets[index];
    const actual = {
      decision: packet.decision,
      governingAuthority: packet.governingRule.authority,
      governingId: packet.governingRule.id,
      threshold: packet.counterfactual.threshold,
      availableCashAfter: packet.chainEffect.availableCashAfter,
    };
    for (const field of Object.keys(expected)) {
      if (actual[field] !== expected[field]) {
        failures.push(
          caseDef.id +
            " step " +
            (index + 1) +
            " field " +
            field +
            ": expected " +
            JSON.stringify(expected[field]) +
            ", got " +
            JSON.stringify(actual[field]),
        );
      }
    }
  });
  return { packets, failures };
}

export function runAllCases(cases) {
  const results = cases.map((caseDef) => ({
    id: caseDef.id,
    category: caseDef.category,
    ...checkCase(caseDef),
  }));
  const failures = results.flatMap((result) => result.failures);
  return { results, failures, passed: failures.length === 0 };
}
