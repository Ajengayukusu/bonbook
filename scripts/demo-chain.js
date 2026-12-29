// End to end chained scenario, printed as decision packets.
// Same week, two decisions, one ledger: a bon approval first, then the
// supplier order it makes unsafe. Then the reverse order on a fresh ledger.

import { BASE_POLICY, CASES } from "../src/cases.js";
import { runCase } from "../src/case-runner.js";

const creditThenPo = CASES.find((c) => c.id === "CASE-16");
const poThenCredit = CASES.find((c) => c.id === "CASE-17");

console.log("Policy in force: " + JSON.stringify(BASE_POLICY));
console.log("");
console.log("=== Chain one: credit first, then purchase order ===");
console.log(creditThenPo.title);
for (const packet of runCase(creditThenPo)) {
  console.log("");
  console.log(JSON.stringify(packet, null, 2));
}
console.log("");
console.log("=== Chain two: purchase order first, then credit ===");
console.log(poThenCredit.title);
for (const packet of runCase(poThenCredit)) {
  console.log("");
  console.log(JSON.stringify(packet, null, 2));
}
