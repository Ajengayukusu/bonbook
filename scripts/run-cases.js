import { CASES, caseSetHash } from "../src/cases.js";
import { runAllCases } from "../src/case-runner.js";

const { results, failures, passed } = runAllCases(CASES);
for (const result of results) {
  const decisions = result.packets.map((packet) => packet.decision).join(" then ");
  console.log(
    result.id + " [" + result.category + "] " + decisions +
      (result.failures.length === 0 ? "  matches answer key" : "  MISMATCH"),
  );
}
console.log("");
console.log("Cases: " + CASES.length + ", steps checked: " +
  CASES.reduce((sum, c) => sum + c.expected.length, 0));
console.log("Case set plus answer key sha256: " + caseSetHash());
if (!passed) {
  console.log("Failures:");
  for (const failure of failures) console.log("  " + failure);
  process.exit(1);
}
console.log("All cases match the fixed answer key.");
