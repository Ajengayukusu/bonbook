import assert from "node:assert/strict";
import test from "node:test";

import { CASES, caseSetHash } from "../src/cases.js";
import { runAllCases, runCase } from "../src/case-runner.js";

test("seeded case set covers every required category", () => {
  assert.ok(CASES.length >= 12, "at least 12 cases");
  const categories = new Set(CASES.map((c) => c.category));
  for (const required of [
    "memory_only",
    "near_miss_look_alike",
    "genuine_look_alike",
    "missing_context",
    "stale_precedent",
    "poisoned_precedent",
    "chained_credit_then_po",
    "chained_po_then_credit",
  ]) {
    assert.ok(categories.has(required), "missing category " + required);
  }
  const chained = CASES.filter((c) => c.steps.length > 1);
  assert.ok(chained.length >= 2, "at least two chained sequences");
});

test("every case matches the fixed answer key", () => {
  const { failures, passed } = runAllCases(CASES);
  assert.deepEqual(failures, []);
  assert.equal(passed, true);
});

test("case set hash is stable and recorded", () => {
  // Recorded in README.md and EVIDENCE.md on 28 Dec 2026. If a case or an
  // expected outcome changes, this test fails until the hash is re-recorded
  // on purpose, with the reason written down.
  assert.equal(
    caseSetHash(),
    "9e486c9af919b17cc66553ff1ef3703d6d961fad2c152ece24f484c6c089078d",
  );
});

test("every packet carries the full trace shape", () => {
  for (const caseDef of CASES) {
    for (const packet of runCase(caseDef)) {
      assert.ok(packet.packetId.startsWith("PKT-"), caseDef.id);
      assert.equal(packet.packetHash.length, 64, caseDef.id);
      assert.ok(packet.governingRule.authority, caseDef.id);
      assert.ok(packet.numbersUsed, caseDef.id);
      assert.ok(packet.ledgerRowsCited.length > 0, caseDef.id);
      assert.ok("threshold" in packet.counterfactual, caseDef.id);
      assert.ok(packet.counterfactual.flipCondition, caseDef.id);
      assert.ok(packet.conflict.state, caseDef.id);
      assert.ok(Array.isArray(packet.conflict.missingItems), caseDef.id);
      assert.ok(packet.explanation.length > 0, caseDef.id);
      if (packet.decision === "HOLD") {
        assert.ok(packet.conflict.missingItems.length > 0, caseDef.id);
        assert.deepEqual(packet.ledgerAfter, packet.ledgerBefore, caseDef.id);
      }
    }
  }
});
