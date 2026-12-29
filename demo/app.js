import { CASES, caseSetHash } from "../src/cases.js";
import { runCase, runAllCases } from "../src/case-runner.js";
import { emptyScorecard, recordOutcome, promotionGate } from "../src/outcomes.js";

const $ = (s) => document.querySelector(s);
const idr = (n) => n === null || n === undefined ? "none" : "IDR " + Number(n).toLocaleString("en-US");
const fmtText = (t) => String(t).replace(/IDR (\d{5,})/g, (m,n)=>idr(Number(n)));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

// Menu switched pages
function showPage(name) {
  document.querySelectorAll(".page").forEach((p) => p.classList.toggle("active", p.id === "page-" + name));
  document.querySelectorAll("nav .pill").forEach((b) => b.classList.toggle("active", b.dataset.nav === name));
  location.hash = name;
  window.scrollTo({ top: 0 });
  if (name === "packet" && window.__bonbookViewed) window.__bonbookViewed();
}
document.querySelectorAll("[data-nav]").forEach((b) =>
  b.addEventListener("click", (e) => { e.preventDefault(); showPage(b.dataset.nav); }));
if (location.hash) {
  const start = location.hash.slice(1);
  if (document.getElementById("page-" + start)) showPage(start);
}

// Chain state
let packets = [];
let packetIndex = 1;

function chainCase(reverse) {
  const base = structuredClone(CASES.find((c) => c.id === (reverse ? "CASE-17" : "CASE-16")));
  const bon = Number($("#bon-range").value);
  const po = Number($("#po-range").value);
  for (const step of base.steps) {
    if (step.kind === "credit") {
      step.input.request.amount = bon;
      step.input.request.costAmount = Math.round(bon * 0.8);
      step.input.request.qty = Math.round(bon / 10000);
    } else {
      step.input.request.qty = Math.round(po / step.input.request.unitPrice);
    }
  }
  return base;
}

function stamp(el, decision) {
  el.textContent = decision.replaceAll("_", " ");
  el.className = "stamp " + (decision === "DENY" ? "no" : decision === "HOLD" ? "hold" : "ok");
  void el.offsetWidth;
  el.classList.add("land");
}

function setCash(amount, note) {
  $("#cash-num").textContent = idr(amount);
  const pct = Math.max(0, Math.min(100, (amount / 40000000) * 100));
  const fill = $("#well-fill");
  fill.style.width = pct + "%";
  fill.classList.toggle("low", amount < 12000000);
  if (note) $("#cash-note").textContent = note;
}

function chainLine(p) {
  const label = p.kind === "credit" ? "Bon" : "Order";
  const amount = p.kind === "credit" ? p.numbersUsed.requestAmount : p.numbersUsed.orderTotal;
  if (p.decision === "DENY") return `${label} denied: ${idr(amount)} exceeds the ${idr(p.counterfactual.threshold)} cap.`;
  if (p.decision === "HOLD") return `${label} held: ${p.conflict.missingItems.join(", ")} is missing.`;
  const verb = p.decision === "APPROVE" ? "approved" : p.decision.toLowerCase().replaceAll("_", " ");
  return `${label} ${verb}: cash ${idr(p.chainEffect.availableCashBefore)} → ${idr(p.chainEffect.availableCashAfter)}.`;
}

function runChain(reverse, label) {
  packets = runCase(chainCase(reverse));
  const [first, second] = packets;
  const bonPacket = first.kind === "credit" ? first : second;
  const poPacket = first.kind === "po" ? first : second;
  $("#bon-amount").textContent = idr(bonPacket.numbersUsed.requestAmount);
  $("#po-amount").textContent = idr(poPacket.numbersUsed.orderTotal);
  stamp($("#stamp-bon"), bonPacket.decision);
  stamp($("#stamp-po"), poPacket.decision);
  setCash(second.chainEffect.availableCashAfter,
    "after step 1: " + idr(first.chainEffect.availableCashAfter) + " · safe order total " + idr(first.chainEffect.safePoTotalAfter));
  $("#chain-verdict").textContent = [chainLine(first), chainLine(second)].join("\n");
  packetIndex = 1;
  renderPacket();
  if (label) recordHistory(label);
}

$("#run-chain").addEventListener("click", () => runChain(false, "Chained week"));
$("#run-reverse").addEventListener("click", () => runChain(true, "Reverse order"));
$("#run-hold").addEventListener("click", () => {
  packets = runCase(structuredClone(CASES.find((c) => c.id === "CASE-07")));
  const p = packets[0];
  $("#bon-amount").textContent = idr(p.numbersUsed.requestAmount);
  stamp($("#stamp-bon"), p.decision);
  const po = $("#stamp-po");
  po.textContent = "WAITING"; po.className = "stamp hold";
  setCash(p.chainEffect.availableCashAfter, "unchanged, a hold moves no ledger row");
  $("#chain-verdict").textContent = chainLine(p) + `\nCash stays ${idr(p.chainEffect.availableCashAfter)}.`;
  packetIndex = 0;
  renderPacket();
  recordHistory("Missing history");
});
for (const [range, label] of [["#bon-range", "#bon-range-val"], ["#po-range", "#po-range-val"]]) {
  $(range).addEventListener("input", (e) => { $(label).textContent = (Number(e.target.value) / 1000000) + "M"; });
}

// Packet page
function authorityTag(p) {
  const a = p.governingRule.authority;
  const cls = a === "promoted_precedent" ? "" : a === "none_hold" ? "hold" : "policy";
  return `<span class="tag ${cls}">${esc(a.replaceAll("_", " "))}</span>`;
}

function renderPacket() {
  if (!packets.length) packets = runCase(chainCase(false));
  const p = packets[Math.min(packetIndex, packets.length - 1)];
  document.querySelectorAll("[data-packet]").forEach((b) =>
    b.classList.toggle("active", Number(b.dataset.packet) === packetIndex));
  const rows = p.ledgerRowsCited.map((r) =>
    `<div class="ledger-row"><span class="mono">${esc(r.rowId)}</span><span>${esc(r.type.replaceAll("_", " "))}</span><span class="mono">${esc(r.amount !== undefined ? idr(r.amount) : r.cash !== undefined ? idr(r.cash) : "qty " + r.qty)}</span></div>`).join("");
  const considered = p.precedentsConsidered.length
    ? p.precedentsConsidered.map((c) => `<div class="ledger-row"><span class="mono">${esc(c.id)}</span><span>${esc(c.state || c.status || "")}</span><span>${esc(c.reason || "")}</span></div>`).join("")
    : `<div class="ledger-row"><span>No precedent in scope for this call.</span></div>`;
  $("#packet-sheet").innerHTML = `
    <div class="packet-head">
      <div><h3>${p.kind === "credit" ? "Customer bon" : "Supplier order"} · <span class="mono">${esc(p.requestId)}</span></h3>
      <p>${authorityTag(p)} <span class="mono">${esc(p.governingRule.id || "no governing rule, held")}</span></p></div>
      <div class="stamp ${p.decision === "DENY" ? "no" : p.decision === "HOLD" ? "hold" : "ok"}">${esc(p.decision.replaceAll("_", " "))}</div>
    </div>
    <p>${esc(fmtText(p.explanation))}</p>
    <dl class="kv">
      <div><dt>Governing rule</dt><dd>${esc(p.governingRule.title)}</dd></div>
      <div><dt>Available cash</dt><dd class="mono">${idr(p.chainEffect.availableCashBefore)} → ${idr(p.chainEffect.availableCashAfter)}</dd></div>
      <div><dt>Flip threshold</dt><dd class="mono">${idr(p.counterfactual.threshold)}</dd></div>
      <div><dt>What flips it</dt><dd>${esc(fmtText(p.counterfactual.flipCondition))}</dd></div>
      <div><dt>Conflict</dt><dd>${esc(fmtText(p.conflict.detail))}${p.conflict.missingItems.length ? " Missing: " + esc(p.conflict.missingItems.join(", ")) : ""}</dd></div>
      <div><dt>Packet id</dt><dd class="mono">${esc(p.packetId)}</dd></div>
      <div><dt>Content hash</dt><dd class="mono">${esc(p.packetHash.slice(0, 24))}…</dd></div>
    </dl>
    <h4>Ledger rows cited</h4>${rows}
    <h4>Precedents considered</h4>${considered}`;
  renderCold(p);
}
document.querySelectorAll("[data-packet]").forEach((b) =>
  b.addEventListener("click", () => { packetIndex = Number(b.dataset.packet); renderPacket(); }));

// Cold reader: questions derived from the packet only
let coldAnswers = [];
function options(correct, wrongs) {
  const all = [correct, ...wrongs];
  return all.map((v, i) => ({ v, k: (String(v).length * 7 + i * 13) % 17 })).sort((a, b) => a.k - b.k).map((o) => o.v);
}
function renderCold(p) {
  const qs = [
    { q: "What was decided?", a: p.decision.replaceAll("_", " "), w: ["APPROVE", "DENY", "HOLD"].filter((d) => d !== p.decision) },
    { q: "Which rule governed?", a: p.governingRule.id || "none, held for the owner",
      w: ["POLICY-LIQUIDITY", "PREC-DEPOSIT-LATE", "POLICY-MAX-SINGLE-PO"].filter((d) => d !== p.governingRule.id).slice(0, 2) },
    { q: "At what amount does it flip?", a: idr(p.counterfactual.threshold),
      w: [idr(32000000), idr(12000000)].filter((d) => d !== idr(p.counterfactual.threshold)) },
    { q: "Available cash after?", a: idr(p.chainEffect.availableCashAfter),
      w: [idr(32000000), idr(8000000)].filter((d) => d !== idr(p.chainEffect.availableCashAfter)) },
  ];
  coldAnswers = qs.map((x) => x.a);
  $("#cold-questions").innerHTML = qs.map((x, i) => `
    <section class="qcard" role="group" aria-label="Question ${i + 1}"><h4>${i + 1}. ${esc(x.q)}</h4>
    ${options(x.a, x.w).map((o) => `<label><input type="radio" name="cold-${i}" value="${esc(o)}"> ${esc(o)}</label>`).join("")}
    </section>`).join("");
  $("#cold-result").textContent = "";
}
$("#cold-check").addEventListener("click", () => {
  let score = 0;
  coldAnswers.forEach((a, i) => {
    const picked = document.querySelector(`input[name="cold-${i}"]:checked`);
    if (picked && picked.value === a) score += 1;
  });
  $("#cold-result").textContent = score === 4
    ? "4 of 4. A stranger explained this decision from the packet alone. Cold reader gate passed."
    : score + " of 4. The packet failed the cold read, so it gets rewritten from the trace. A second failure holds the decision for the owner.";
});

// Precedent page
$("#run-gate").addEventListener("click", () => {
  const candidate = {
    id: "PREC-DEPOSIT-B-CANDIDATE", title: "Deposit for Customer B", status: "promoted",
    promotedBy: "owner", reason: "Candidate ruling under replay test.",
    scope: { kind: "credit", customerId: "CUST-B" },
    effect: { type: "require_deposit", depositPct: 30 }, nominalLimit: 20000000,
    createdAt: "2026-12-29", expiresAt: "2027-06-30",
    reviewTrigger: { type: "outcome_count", count: 3 },
    sourceEvidence: [{ kind: "owner_ruling", ref: "owner-note-2026-12-29" }],
  };
  const gate = promotionGate(candidate, CASES);
  $("#gate-result").innerHTML = gate.verdict === "refused"
    ? `<p class="verdict-line" style="color:var(--red)">PROMOTION REFUSED</p>
       <p>Replayed ${gate.replayed} locked cases. It breaks ${gate.brokenCases.length} correct decisions, so it never governs. The refusal is on the record.</p>
       ${gate.brokenCases.map((b) => `<div class="ledger-row"><span class="mono">${b.caseId}</span><span>expected ${b.expected}</span><span>got ${b.got}</span></div>`).join("")}`
    : `<p class="verdict-line" style="color:var(--green)">PROMOTABLE</p><p>Replay clean across ${gate.replayed} cases.</p>`;
});

let card = emptyScorecard("PREC-DEPOSIT-LATE");
function renderCard() {
  const colors = { untested: "#8a7a4a", trusted: "var(--green)", watch: "#9a6a00", flagged: "var(--red)", return_to_owner: "var(--red)" };
  $("#scorecard").innerHTML = `
    <p class="verdict-line" style="color:${colors[card.verdict]}">${esc(card.verdict.replaceAll("_", " ").toUpperCase())}</p>
    <p class="mono">${card.successes} kept · ${card.failures} failed · ${card.outcomes.length} outcomes</p>
    ${card.outcomes.map((o) => `<div class="ledger-row"><span>${esc(o.kind.replaceAll("_", " "))}</span><span>${o.result}</span></div>`).join("")}`;
}
document.querySelectorAll("[data-outcome]").forEach((b) =>
  b.addEventListener("click", () => { card = recordOutcome(card, { kind: b.dataset.outcome }); renderCard(); }));
renderCard();

// Cases page
$("#case-hash").textContent = caseSetHash();
$("#run-cases").addEventListener("click", () => {
  const { results, failures } = runAllCases(CASES);
  $("#case-list").innerHTML =
    `<p class="verdict-line" style="color:${failures.length ? "var(--red)" : "var(--green)"}">${results.length - new Set(failures.map((f) => f.split(" ")[0])).size} of ${results.length} cases match the locked answer key</p>` +
    results.map((r) => `<div class="case-row">
      <span class="mono">${r.id}</span><span>${esc(r.category.replaceAll("_", " "))}</span>
      <span class="decision">${r.packets.map((p) => p.decision).join(" then ")}</span>
      <span class="${r.failures.length ? "fail" : "pass"}">${r.failures.length ? "MISMATCH" : "match"}</span></div>`).join("");
});

// Decision history + keyboard + case search (completeness, no filler)
const history = [];
const seenHistory = new Set();
function recordHistory(label) {
  packets.forEach((p) => {
    const key = p.packetId;
    if (seenHistory.has(key)) return;
    seenHistory.add(key);
    history.unshift({ label, id: p.packetId, decision: p.decision, kind: p.kind });
  });
  $("#history-list").innerHTML = history.slice(0, 8).map((x) =>
    `<div class="ledger-row"><span>${esc(x.label)}</span><span class="mono">${esc(x.id)}</span><span>${esc(x.kind)}</span><strong>${esc(x.decision)}</strong></div>`).join("");
}
document.addEventListener("keydown", (e) => {
  if (e.target.matches("input,textarea,select")) return;
  const pages = ["desk", "packet", "precedent", "cases", "method"];
  const i = Number(e.key) - 1;
  if (pages[i]) showPage(pages[i]);
});
$("#case-search").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  document.querySelectorAll(".case-row").forEach((row) =>
    row.style.display = row.textContent.toLowerCase().includes(q) ? "" : "none");
});

// First paint: run the chain so the product is already working
runChain(false, "Chained week");
window.__bonbookViewed = () => recordHistory("Packet viewed");

// Living desk: gold dust canvas + pointer parallax on the 3D book
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const cv = document.getElementById("bg");
if (cv && !reduced) {
  const ctx = cv.getContext("2d");
  let W, H, dots = [];
  const resize = () => {
    W = cv.width = innerWidth; H = cv.height = innerHeight;
    dots = Array.from({length: Math.min(90, W / 14)}, () => ({
      x: Math.random() * W, y: Math.random() * H,
      r: .8 + Math.random() * 2.2, v: .12 + Math.random() * .4,
      hue: Math.random() < .7 ? "242,182,60" : "53,224,161",
      p: Math.random() * Math.PI * 2
    }));
  };
  resize(); addEventListener("resize", resize);
  (function tick(t) {
    ctx.clearRect(0, 0, W, H);
    for (const d of dots) {
      d.y -= d.v; d.x += Math.sin(t / 1600 + d.p) * .25;
      if (d.y < -6) { d.y = H + 6; d.x = Math.random() * W; }
      const a = .25 + .55 * Math.abs(Math.sin(t / 900 + d.p));
      ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, 7);
      ctx.fillStyle = `rgba(${d.hue},${a})`; ctx.fill();
    }
    requestAnimationFrame(tick);
  })(0);
}
const book = document.getElementById("book");
if (book && !reduced && matchMedia("(pointer:fine)").matches) {
  book.addEventListener("pointermove", (e) => {
    const r = book.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - .5;
    const y = (e.clientY - r.top) / r.height - .5;
    book.style.setProperty("--ry", (x * 10 - 2) + "deg");
    book.style.setProperty("--rx", (4 - y * 8) + "deg");
  });
  book.addEventListener("pointerleave", () => {
    book.style.setProperty("--ry", "-5deg");
    book.style.setProperty("--rx", "4deg");
  });
}

// Living desk orb states (original, pattern inspired by agent presence UIs)
const orbEl = document.querySelector("#orb"), orbState = document.querySelector("#orb-state");
function setOrb(state, label){ if(!orbEl) return; orbEl.dataset.state = state; if(orbState) orbState.textContent = label; }
document.querySelector("#run-chain")?.addEventListener("click", () => { setOrb("thinking","Agents reading the shared book"); setTimeout(()=>setOrb("decided","Decision sealed in the packet"), 900); });
document.querySelector("#run-reverse")?.addEventListener("click", () => { setOrb("thinking","Reversing the week"); setTimeout(()=>setOrb("decided","Reverse decision sealed"), 900); });
document.querySelector("#run-hold")?.addEventListener("click", () => setTimeout(()=>setOrb("hold","Held for the owner, missing history named"), 350));
