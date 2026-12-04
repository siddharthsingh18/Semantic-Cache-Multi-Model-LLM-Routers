const $ = id => document.getElementById(id);
const api = (p, b) => fetch(p, b ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) } : {}).then(r => r.json());
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const COL = { cache: "#16a34a", small: "#4f46e5", large: "#0f172a" };
const money = v => v >= 1 ? "$" + v.toFixed(2) : v >= 0.01 ? "$" + v.toFixed(3) : "$" + v.toFixed(5);
const EX = ["What is the price of the Pro plan?", "What is the price of the Team plan?", "Pro vs Team storage?",
  "How do I cancel my subscription?", "How do I pause my subscription instead of cancelling?",
  "Recommend the most affordable plan for 15 users who need 150 GB and SSO, and explain the choice."];

function resultCard(r) {
  const steps = [];
  steps.push(`<div class="step ${r.cache_hit ? "good" : ""}"><b>1 · Cache</b> best similarity <code>${r.cache_similarity ?? "–"}</code> → ${r.cache_hit ? "HIT" : esc(r.cache_reason || "off")}${r.cache_hit ? `<br><small>reused answer to: “${esc(r.cached_from)}”</small>` : ""}</div>`);
  if (r.cache_reason === "blocked by slot guard") steps.push(`<div class="step warn"><b>2 · Slot guard</b> a similar question was cached, but its plan / number / intent differs, so it was <b>not</b> reused</div>`);
  if (!r.cache_hit) steps.push(`<div class="step"><b>${steps.length + 1} · Router</b> P(hard) = <code>${r.p_hard}</code><div class="bar"><i style="width:${r.p_hard * 100}%"></i><em></em></div> → <span class="chip m-${r.model}">${r.model} model</span></div>`);
  const accBadge = r.correct === null || r.correct === undefined ? `<span class="muted">not measured</span>` : r.correct ? `<span class="ok">✓ correct</span>` : `<span class="bad">✗ wrong</span>`;
  const baseLabel = r.baseline_cost_estimated ? "est. always-large cost" : "always-large would cost";
  return `<div class="q">“${esc(r.question)}”</div>${steps.join("")}
    <div class="answer">${esc(r.answer)} ${accBadge}</div>
    <div class="meta"><span>cost <b>${money(r.cost_usd)}</b></span><span>${baseLabel} <b>${money(r.baseline_cost_usd)}</b>${r.baseline_cost_estimated ? " (estimate)" : ""}</span><span>latency <b>${Math.round(r.latency_ms)} ms</b></span></div>`;
}

function line(c, series, colors, labels) {
  const g = c.getContext("2d"), W = c.width, H = c.height, P = 40;
  g.clearRect(0, 0, W, H);
  const max = Math.max(1e-9, ...series.flat()), n = Math.max(2, series[0].length);
  g.strokeStyle = "#e2e8f0"; g.fillStyle = "#64748b"; g.font = "11px system-ui";
  for (let i = 0; i <= 4; i++) { const y = H - P + 10 - i * (H - P) / 4; g.beginPath(); g.moveTo(P, y); g.lineTo(W - 8, y); g.stroke(); g.fillText("$" + (max * i / 4).toFixed(2), 2, y + 4); }
  series.forEach((s, k) => {
    g.strokeStyle = colors[k]; g.lineWidth = 3; g.beginPath();
    s.forEach((v, i) => { const x = P + i / (n - 1) * (W - P - 10), y = H - P + 10 - v / max * (H - P); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
    const last = s[s.length - 1]; if (last !== undefined) { g.fillStyle = colors[k]; g.font = "bold 12px system-ui"; g.fillText(labels[k] + "  $" + last.toFixed(2), W - 190, H - P + 10 - last / max * (H - P) + (k === 0 ? 18 : -8)); }
  });
}

function donut(c, split) {
  const g = c.getContext("2d"), tot = split.cache + split.small + split.large; g.clearRect(0, 0, c.width, c.height);
  let a = -Math.PI / 2; const cx = 120, cy = 100;
  for (const k of ["cache", "small", "large"]) {
    const d = tot ? split[k] / tot * Math.PI * 2 : 0; g.fillStyle = COL[k]; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, 90, a, a + d); g.fill(); a += d;
  }
  g.fillStyle = "#fff"; g.beginPath(); g.arc(cx, cy, 55, 0, 7); g.fill();
  g.fillStyle = "#0f172a"; g.font = "bold 22px system-ui"; g.textAlign = "center"; g.fillText(tot, cx, cy + 4); g.font = "11px system-ui"; g.fillStyle = "#64748b"; g.fillText("requests", cx, cy + 20); g.textAlign = "left";
  $("splitLegend").innerHTML = ["cache", "small", "large"].map(k => `<div><i style="background:${COL[k]}"></i>${k === "cache" ? "served from cache" : k + " model"} <b>${tot ? Math.round(split[k] / tot * 100) : 0}%</b></div>`).join("");
}

function hist(c, lat) {
  const g = c.getContext("2d"), W = c.width, H = c.height; g.clearRect(0, 0, W, H);
  const edges = [1, 3, 10, 30, 100, 300, 1000, 3000, 10000], cnt = new Array(edges.length - 1).fill(0);
  lat.forEach(v => { for (let i = 0; i < cnt.length; i++) if (v < edges[i + 1]) { cnt[i]++; break; } });
  const max = Math.max(1, ...cnt), bw = (W - 20) / cnt.length;
  cnt.forEach((v, i) => {
    const h = v / max * (H - 40); g.fillStyle = edges[i + 1] <= 30 ? COL.cache : edges[i] >= 3000 ? COL.large : COL.small;
    g.fillRect(10 + i * bw + 4, H - 22 - h, bw - 8, h);
    g.fillStyle = "#64748b"; g.font = "11px system-ui"; g.textAlign = "center"; const f = e => e >= 1000 ? e / 1000 + "s" : e + "ms"; g.fillText(f(edges[i]) + "–" + f(edges[i + 1]), 10 + i * bw + bw / 2, H - 6);
    if (v) { g.fillStyle = "#0f172a"; g.fillText(v, 10 + i * bw + bw / 2, H - 26 - h); }
  }); g.textAlign = "left";
}

async function refresh() {
  const s = await api("/api/stats"), log = await api("/api/log");
  if (s.n) {
    $("kN").textContent = s.n.toLocaleString();
    $("kCost").textContent = money(s.cost) + " / " + money(s.baseline) + (s.baseline_cost_estimated ? " (est.)" : "");
    $("kSave").innerHTML = `<span class="ok">${Math.round(s.savings * 100)}% cheaper</span>`;
    $("kHit").textContent = Math.round(s.hit_rate * 100) + "%";
    $("kBlocked").textContent = `${s.blocked} near-misses blocked by guard`;
    $("kLat").textContent = `${Math.round(s.p50)} / ${Math.round(s.p95)} ms`;
    if (s.accuracy === null || s.accuracy === undefined) {
      $("kAcc").textContent = "not measured";
      $("kWrong").textContent = "live mode (no ground truth)";
    } else {
      $("kAcc").textContent = (s.accuracy * 100).toFixed(1) + "%";
      $("kWrong").innerHTML = s.wrong_cache_hits ? `<span class="bad">${s.wrong_cache_hits} wrong answers from cache</span>` : "0 wrong answers from cache";
    }
    line($("costChart"), [s.cum_base, s.cum_cost], ["#94a3b8", "#16a34a"], ["always large", "gateway"]);
    donut($("split"), s.split); hist($("latChart"), s.latencies);
  } else { ["kN", "kCost", "kHit", "kLat", "kAcc"].forEach(k => $(k).textContent = "–"); ["kSave", "kBlocked", "kWrong"].forEach(k => $(k).textContent = ""); line($("costChart"), [[0, 0], [0, 0]], ["#94a3b8", "#16a34a"], ["", ""]); donut($("split"), { cache: 0, small: 0, large: 0 }); hist($("latChart"), []); }
  $("log").querySelector("tbody").innerHTML = log.map(r => `<tr>
    <td title="${esc(r.question)}">${esc(r.question)}</td><td><span class="chip m-${r.model}">${r.model}</span></td>
    <td>${r.p_hard ?? "–"}</td><td>${r.cache_hit ? "hit " + r.cache_similarity : r.cache_reason === "blocked by slot guard" ? '<span class="warnt">guard blocked</span>' : "miss"}</td>
    <td>${money(r.cost_usd)}</td><td>${Math.round(r.latency_ms)} ms</td><td>${r.wrong_cache_hit ? "🚨" : r.correct === null || r.correct === undefined ? "–" : r.correct ? "✓" : "✗"}</td></tr>`).join("");
}

async function ask(q) { $("result").innerHTML = resultCard(await api("/api/ask", { question: q })); refresh(); }
$("form").addEventListener("submit", e => { e.preventDefault(); const q = $("q").value.trim(); if (q) ask(q); });
$("chips").innerHTML = EX.map(x => `<button class="ex">${esc(x)}</button>`).join("");
$("chips").addEventListener("click", e => { if (e.target.classList.contains("ex")) { $("q").value = e.target.textContent; ask(e.target.textContent); } });
$("replay").addEventListener("click", async () => { $("replay").disabled = true; $("replay").textContent = "Replaying…"; await api("/api/replay", { n: 300 }); $("replay").disabled = false; $("replay").textContent = "▶ Replay 300 requests"; refresh(); });
$("reset").addEventListener("click", async () => { await api("/api/reset", { guard: $("guard").checked }); $("result").innerHTML = ""; refresh(); });
$("guard").addEventListener("change", () => $("reset").click());
refresh();
