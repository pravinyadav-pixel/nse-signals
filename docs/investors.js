/* Investors page: famous investors' holdings (≥1% from NSE shareholding patterns) and the NSE
   bulk / block deal feed. Data: data/investors.json, written by scanner/scan.py. */
(() => {
  const $$ = s => document.querySelector(s);
  let V = null, sel = null, F = {side: "", kind: "", ace: false, min: 0, days: 30, q: ""}, LIM = 200;
  const crore = x => x == null || !isFinite(x) ? "–" : "₹" + (x >= 1000 ? (x / 1000).toLocaleString("en-IN", {maximumFractionDigits: 2}) + "k" : x.toLocaleString("en-IN", {maximumFractionDigits: x < 10 ? 2 : 1})) + " Cr";
  const stockBy = () => Object.fromEntries((DATA ? DATA.stocks : []).map(s => [s.symbol, s]));

  async function load() {
    try { const r = await fetch("data/investors.json?t=" + Date.now(), {cache: "no-store"}); if (!r.ok) throw new Error("HTTP " + r.status); V = await r.json(); return true; }
    catch (e) { $$("#page-investors").innerHTML = `<div class="err" style="margin-top:20px">Investor data not available yet (${e.message}). It appears after the next GitHub Actions run.</div>`; return false; }
  }
  function pctEq(sym, qty, px) { const s = stockBy()[sym], m = s && s.fund && s.fund.mcap_cr; return m && s.close ? qty / (m * 1e7 / s.close) * 100 : null; }

  function render() {
    const el = $$("#page-investors"); if (!V || !el) return;
    const SB = stockBy(), today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const ago = d => { const t = new Date(today); t.setDate(t.getDate() - d); return t.toISOString().slice(0, 10); };
    const aces = Object.entries(V.aces).map(([n, a]) => {
      const buys = a.deals.filter(d => d.side === "B" && d.date >= ago(90)), sells = a.deals.filter(d => d.side === "S" && d.date >= ago(90));
      const val = a.holdings.reduce((t, h) => { const s = SB[h.sym]; return t + (s && s.fund && s.fund.mcap_cr ? s.fund.mcap_cr * h.pct / 100 : 0); }, 0);
      return {n, a, buys, sells, val};
    }).sort((x, y) => (y.buys.length - x.buys.length) || (y.a.holdings.length - x.a.holdings.length));
    // most bought (net value, 30 days)
    const net = {};
    V.feed.filter(d => d[0] >= ago(30)).forEach(d => { const v = d[4] * d[5] / 1e7 * (d[3] === "B" ? 1 : -1); net[d[1]] = (net[d[1]] || 0) + v; });
    const topBuy = Object.entries(net).sort((a, b) => b[1] - a[1]).slice(0, 10), topSell = Object.entries(net).sort((a, b) => a[1] - b[1]).slice(0, 10);
    const cov = V.coverage || {};
    el.innerHTML = `
      <div class="ph"><div><h1>⭐ Investors & big deals</h1><p>Which well-known investors own which stocks (holdings of 1% or more from the latest NSE shareholding patterns) and who is buying or selling in bulk and block deals. Click any stock for its full ownership page.</p></div>
        <div class="meta">Deals since ${cov.dealsFrom || "–"} (${(cov.deals || 0).toLocaleString("en-IN")}) · shareholding loaded for ${(cov.shp || 0).toLocaleString("en-IN")} companies</div></div>
      ${!aces.length ? '<div class="card muted">No famous-investor matches yet — shareholding data loads over the next few runs (about 300 companies per run).</div>' : ""}
      <div class="mini" style="grid-template-columns:repeat(auto-fill,minmax(250px,1fr))">${aces.map(x => `
        <div class="mc" data-ace="${esc(x.n)}" style="${sel === x.n ? "outline:2px solid var(--gold)" : ""}">
          <div class="sy">⭐ ${esc(x.n)}</div>
          <div class="m4" style="grid-template-columns:repeat(3,1fr)"><div>Stocks ≥1%<b>${x.a.holdings.length}</b></div><div>Buys 90d<b class="up">${x.buys.length}</b></div><div>Sells 90d<b class="down">${x.sells.length}</b></div></div>
          <div class="why" style="color:var(--muted)">${x.a.holdings.slice().sort((a, b) => b.pct - a.pct).slice(0, 3).map(h => esc(h.sym) + " " + fmt(h.pct, 1) + "%").join(" · ") || (x.buys[0] ? "Latest buy: " + esc(x.buys[0].sym) : "")}${x.val ? ` · ~${crore(x.val)}` : ""}</div></div>`).join("")}</div>
      <div id="inv-detail"></div>
      <div class="grid g2" style="margin-top:14px">
        <div class="card"><h3>Most bought in bulk/block deals · 30 days (net ₹)</h3>${topBuy.filter(x => x[1] > 0).map(([s, v]) => `<div class="ck" data-open="${esc(s)}" style="cursor:pointer"><span><b>${esc(s)}</b> <span class="muted" style="font-size:11.5px">${esc((V.names || {})[s] || "")}</span></span><span class="num up">+${crore(v)}</span></div>`).join("") || '<div class="muted">No data</div>'}</div>
        <div class="card"><h3>Most sold · 30 days (net ₹)</h3>${topSell.filter(x => x[1] < 0).map(([s, v]) => `<div class="ck" data-open="${esc(s)}" style="cursor:pointer"><span><b>${esc(s)}</b> <span class="muted" style="font-size:11.5px">${esc((V.names || {})[s] || "")}</span></span><span class="num down">-${crore(-v)}</span></div>`).join("") || '<div class="muted">No data</div>'}</div>
      </div>
      <div class="card" style="margin-top:14px"><h3>Bulk & block deal feed</h3>
        <div class="row" style="margin-bottom:10px">
          <select id="if-days">${[7, 30, 60].map(d => `<option value="${d}" ${F.days === d ? "selected" : ""}>Last ${d} days</option>`).join("")}</select>
          <select id="if-side"><option value="">Buys & sells</option><option value="B" ${F.side === "B" ? "selected" : ""}>Buys only</option><option value="S" ${F.side === "S" ? "selected" : ""}>Sells only</option></select>
          <select id="if-kind"><option value="">Bulk & block</option><option value="bulk" ${F.kind === "bulk" ? "selected" : ""}>Bulk only</option><option value="block" ${F.kind === "block" ? "selected" : ""}>Block only</option></select>
          <select id="if-min">${[0, 1, 5, 25, 100].map(v => `<option value="${v}" ${F.min === v ? "selected" : ""}>${v ? "≥ ₹" + v + " Cr" : "Any value"}</option>`).join("")}</select>
          <label class="chk"><input type="checkbox" id="if-ace" ${F.ace ? "checked" : ""}> ⭐ Famous investors only</label>
          <input class="inp" id="if-q" placeholder="Stock or buyer name" value="${esc(F.q)}" style="min-width:180px">
        </div><div id="if-out"></div>
        <div class="note">Source: NSE bulk and block deal reports. Buyer/seller names are as reported; ⭐ marks names that match the famous-investor list (scanner/investors.json) — similar names can occasionally be someone else.</div></div>
      <div style="height:60px"></div>`;
    const set = (k, f) => el.querySelector(k).addEventListener("input", e => { f(e.target); LIM = 200; feed(); });
    set("#if-days", t => F.days = +t.value); set("#if-side", t => F.side = t.value); set("#if-kind", t => F.kind = t.value);
    set("#if-min", t => F.min = +t.value); set("#if-ace", t => F.ace = t.checked); set("#if-q", t => F.q = t.value.trim().toUpperCase());
    el.onclick = e => {
      const a = e.target.closest("[data-ace]"); if (a) { sel = sel === a.dataset.ace ? null : a.dataset.ace; render(); if (sel) $$("#inv-detail").scrollIntoView({behavior: "smooth", block: "start"}); return; }
      const o = e.target.closest("[data-open]"); if (o && SB[o.dataset.open]) openStock(o.dataset.open);
      const m = e.target.closest("#if-more"); if (m) { LIM += 200; feed(); }
    };
    detail(); feed();

    function feed() {
      // feed rows: [date, symbol, client, side B/S, qty, price, kind, famous-investor name]
      const since = ago(F.days), q = F.q, NM = V.names || {};
      const rows = V.feed.filter(d => d[0] >= since && (!F.side || d[3] === F.side) && (!F.kind || d[6] === F.kind) && (!F.ace || d[7])
        && d[4] * d[5] / 1e7 >= F.min
        && (!q || d[1].includes(q) || d[2].includes(q) || String(d[7] || "").toUpperCase().includes(q) || String(NM[d[1]] || "").toUpperCase().includes(q)));
      $$("#if-out").innerHTML = rows.length ? `<div style="max-height:620px;overflow:auto"><table class="ttbl"><thead><tr><th>Date</th><th>Stock</th><th>Buyer / seller</th><th>Side</th><th class="r">Shares</th><th class="r">Price</th><th class="r">Value</th><th class="r">% equity</th><th>Type</th></tr></thead><tbody>
        ${rows.slice(0, LIM).map(d => { const pe = pctEq(d[1], d[4], d[5]); return `<tr class="click" data-open="${esc(d[1])}"><td>${d[0]}</td><td><b>${esc(d[1])}</b><div class="meta" style="font-size:11px">${esc(String(NM[d[1]] || "").slice(0, 34))}</div></td>
          <td>${d[7] ? `<span class="gold">⭐ ${esc(d[7])}</span><div class="meta" style="font-size:11px">${esc(d[2])}</div>` : esc(d[2])}</td>
          <td class="${d[3] === "B" ? "up" : "down"}"><b>${d[3] === "B" ? "BUY" : "SELL"}</b></td><td class="r num">${Number(d[4]).toLocaleString("en-IN")}</td><td class="r num">₹${fmt(d[5])}</td>
          <td class="r num">${crore(d[4] * d[5] / 1e7)}</td><td class="r num">${pe == null ? "–" : fmt(pe, 2) + "%"}</td><td class="muted">${esc(d[6])}</td></tr>`; }).join("")}</tbody></table></div>
        ${rows.length > LIM ? `<div class="more"><button class="btn sm" id="if-more">Show 200 more</button><span class="meta">${LIM} of ${rows.length}</span></div>` : `<div class="meta" style="margin-top:8px">${rows.length} deals</div>`}`
        : '<div class="muted" style="padding:16px">No deals match these filters.</div>';
    }
  }
  function detail() {
    const box = $$("#inv-detail"); if (!box) return;
    if (!sel || !V.aces[sel]) { box.innerHTML = ""; return; }
    const a = V.aces[sel], SB = stockBy();
    box.innerHTML = `<div class="card" style="margin-top:14px;border-color:#f4b74055"><div class="row"><h3 style="margin:0">⭐ ${esc(sel)}</h3><span class="spacer"></span><button class="btn sm" id="inv-close">Close</button></div>
      <div class="grid g2" style="margin-top:12px">
        <div><h3>Holdings ≥1% (${a.holdings.length})</h3>${a.holdings.length ? `<table class="ttbl"><thead><tr><th>Stock</th><th class="r">Stake</th><th class="r">≈ Value</th><th>Signal</th><th>As of</th></tr></thead><tbody>
          ${a.holdings.slice().sort((x, y) => y.pct - x.pct).map(h => { const s = SB[h.sym], v = s && s.fund && s.fund.mcap_cr ? s.fund.mcap_cr * h.pct / 100 : null;
            return `<tr class="click" data-open="${esc(h.sym)}"><td>${h.pick ? "⭐ " : ""}<b>${esc(h.sym)}</b><div class="meta" style="font-size:11px">${esc(h.name)}</div></td><td class="r num"><b>${fmt(h.pct, 2)}%</b></td><td class="r num">${crore(v)}</td><td><span class="badge ${lbl(h.label)}">${h.label === "NONE" ? "–" : h.label}</span></td><td class="muted">${h.date || ""}</td></tr>`; }).join("")}</tbody></table>` : '<div class="muted">None found in the filings loaded so far.</div>'}</div>
        <div><h3>Bulk / block deals · 12 months (${a.deals.length})</h3>${a.deals.length ? `<div style="max-height:420px;overflow:auto"><table class="ttbl"><thead><tr><th>Date</th><th>Stock</th><th>Side</th><th class="r">Shares</th><th class="r">Price</th><th class="r">Value</th></tr></thead><tbody>
          ${a.deals.slice().sort((x, y) => x.date < y.date ? 1 : -1).map(d => `<tr class="click" data-open="${esc(d.sym)}"><td>${d.date}</td><td><b>${esc(d.sym)}</b></td><td class="${d.side === "B" ? "up" : "down"}"><b>${d.side === "B" ? "BUY" : "SELL"}</b> <span class="meta" style="font-size:11px">${d.kind}</span></td>
            <td class="r num">${Number(d.qty).toLocaleString("en-IN")}</td><td class="r num">₹${fmt(d.price)}</td><td class="r num">${crore(d.qty * d.price / 1e7)}</td></tr>`).join("")}</tbody></table></div>` : '<div class="muted">No bulk/block deals in the last 12 months.</div>'}</div>
      </div></div>`;
    box.querySelector("#inv-close").onclick = e => { e.stopPropagation(); sel = null; render(); };
  }

  let loaded = false;
  window.Investors = {
    async show(pg) { if (pg !== "investors") return; if (!loaded) loaded = await load(); if (loaded) render(); },
  };
  if ((location.hash || "").slice(1) === "investors") window.Investors.show("investors");
})();
