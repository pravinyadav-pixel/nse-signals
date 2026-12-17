/* Paper trading, bar replay, strategy lab and trading journal.
   Everything is stored in this browser (localStorage). Use Journal → Backup to move it between devices. */
(() => {
  const KEY = "nseRadar.trading.v1";
  const $$ = s => document.querySelector(s);
  const IST = () => new Date(Date.now() + 19800000);
  const todayIST = () => IST().toISOString().slice(0, 10);
  const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
  const inr = (x, d = 0) => x == null || isNaN(x) ? "–" : (x < 0 ? "-₹" : "₹") + Math.abs(x).toLocaleString("en-IN", {minimumFractionDigits: d, maximumFractionDigits: d});
  const sgnCls = x => x > 0 ? "up" : x < 0 ? "down" : "";
  const days = (a, b) => Math.max(0, Math.round((new Date(b) - new Date(a)) / 864e5));

  /* ---------------- storage ---------------- */
  function fresh() { return {v: 1, capital: 1000000, riskPct: 1, autoExit: true, positions: [], trades: []}; }
  let S = fresh(), storageOK = true;
  try { const x = JSON.parse(localStorage.getItem(KEY)); if (x && x.v === 1) S = Object.assign(fresh(), x); } catch (e) { storageOK = false; }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); storageOK = true; }
    catch (e) { storageOK = false; toast("This browser blocked saving. Use Journal → Backup to keep your trades."); }
  }

  /* ---------------- styles ---------------- */
  const css = document.createElement("style");
  css.textContent = `
  .tm-scrim{position:fixed;inset:0;background:#02040aaa;backdrop-filter:blur(3px);z-index:80;display:none;align-items:center;justify-content:center;padding:16px}
  .tm-scrim.on{display:flex}
  .tm{width:min(640px,100%);max-height:92vh;overflow:auto;background:var(--bg2);border:1px solid var(--line2);border-radius:16px;box-shadow:0 30px 80px #000c}
  .tm-h{display:flex;align-items:center;gap:10px;padding:16px 20px;border-bottom:1px solid var(--line)}
  .tm-h h3{margin:0;font-size:17px}.tm-b{padding:18px 20px}.tm-f{display:flex;gap:10px;justify-content:flex-end;padding:14px 20px;border-top:1px solid var(--line)}
  .fg{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}.fg.c3{grid-template-columns:repeat(3,1fr)}
  @media(max-width:600px){.fg,.fg.c3{grid-template-columns:1fr 1fr}}
  .fld label{display:block;color:var(--muted);font-size:11.5px;font-weight:600;margin-bottom:5px}
  .fld input,.fld select,.fld textarea{width:100%;background:var(--card);color:var(--text);border:1px solid var(--line);border-radius:9px;padding:8px 10px;font:inherit;font-size:13.5px}
  .fld textarea{min-height:70px;resize:vertical}
  .fld.full{grid-column:1/-1}
  .hint{color:var(--muted);font-size:12px;margin-top:10px;line-height:1.5}
  .toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--card2);border:1px solid var(--line2);padding:10px 16px;border-radius:10px;z-index:90;box-shadow:0 10px 30px #0009;font-size:13px}
  .ph{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin:22px 0 14px}
  .ph h1{margin:0;font-size:22px;letter-spacing:-.3px}.ph p{margin:4px 0 0;color:var(--muted);font-size:13px;max-width:760px}
  .kpis6{display:grid;grid-template-columns:repeat(6,1fr);gap:12px;margin-bottom:14px}
  @media(max-width:1000px){.kpis6{grid-template-columns:repeat(2,1fr)}}
  .k6{background:linear-gradient(180deg,var(--card2),var(--card));border:1px solid var(--line);border-radius:13px;padding:13px 15px}
  .k6 .v{font-size:21px;font-weight:800;font-family:"JetBrains Mono",monospace}.k6 .l{color:var(--muted);font-size:12px}
  .ttbl{width:100%;border-collapse:collapse}.ttbl th,.ttbl td{padding:9px 10px;border-bottom:1px solid var(--line);white-space:nowrap;text-align:left;font-size:13px}
  .ttbl th{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.5px;font-weight:600;position:static;cursor:default;background:none}
  .ttbl td.r,.ttbl th.r{text-align:right}.ttbl tr.click{cursor:pointer}.ttbl tr.click:hover{background:#141c28}
  .mode{display:inline-block;padding:1px 7px;border-radius:6px;font-size:10.5px;font-weight:700;letter-spacing:.3px}
  .m-paper{background:#5aa9ff1a;color:#9dcbff}.m-replay{background:#a98bff1a;color:#c9b6ff}.m-lab{background:#f4b7401a;color:var(--gold2)}.m-real{background:#2fbf711a;color:var(--up2)}
  .prog{position:relative;height:6px;border-radius:3px;background:linear-gradient(90deg,#f0564a,#3a4556 50%,#2fbf71);min-width:110px}
  .prog i{position:absolute;top:-4px;width:12px;height:12px;border-radius:50%;background:var(--text);transform:translateX(-50%);border:2px solid var(--bg)}
  .subtabs{display:flex;gap:4px;margin-bottom:14px}
  .rp-ctl{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  #rp-chart{height:460px;position:relative}
  .bar-run{height:8px;border-radius:4px;background:#18212e;overflow:hidden;margin:10px 0}.bar-run i{display:block;height:100%;background:linear-gradient(90deg,#5aa9ff,#2fbf71);width:0}
  .lab-pats{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:4px 14px;max-height:220px;overflow:auto;padding:10px;border:1px solid var(--line);border-radius:10px;background:var(--card)}
  .lab-pats label{display:flex!important;gap:7px;align-items:center;font-size:12.5px;color:#c3cede;cursor:pointer;margin:0!important;font-weight:500!important}
  .lab-pats input{width:auto!important;margin:0}
  .lab-pats .g{grid-column:1/-1;color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.5px;margin-top:6px;font-weight:700}
  .stars{color:var(--gold)}`;
  document.head.appendChild(css);

  /* ---------------- modal + toast ---------------- */
  const scrim = document.createElement("div");
  scrim.className = "tm-scrim"; scrim.innerHTML = '<div class="tm" role="dialog"></div>';
  document.body.appendChild(scrim);
  scrim.addEventListener("click", e => { if (e.target === scrim) closeModal(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && scrim.classList.contains("on")) { e.stopImmediatePropagation(); closeModal(); } }, true);
  function modal(title, body, buttons) {
    const m = scrim.firstChild;
    m.innerHTML = `<div class="tm-h"><h3>${title}</h3><button class="x" style="margin-left:auto" data-x>✕</button></div><div class="tm-b">${body}</div>
      <div class="tm-f">${buttons.map((b, i) => `<button class="btn ${b.cls || ""}" data-b="${i}">${b.label}</button>`).join("")}</div>`;
    m.querySelector("[data-x]").onclick = closeModal;
    buttons.forEach((b, i) => m.querySelector(`[data-b="${i}"]`).onclick = () => { if (b.fn() !== false) closeModal(); });
    scrim.classList.add("on");
    return m;
  }
  function closeModal() { scrim.classList.remove("on"); }
  function ask(title, text, yesLabel, fn, cls = "red") { modal(title, `<div class="about">${text}</div>`, [{label: "Cancel", fn: () => {}}, {label: yesLabel, cls, fn}]); }
  function toast(msg) { const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 3200); }
  const val = (m, sel) => m.querySelector(sel).value;
  const num = (m, sel) => parseFloat(m.querySelector(sel).value);

  /* ---------------- data helpers ---------------- */
  let BY = {};
  const stockOf = sym => BY[sym];
  const chartCache = {};
  async function chartOf(sym, force) {
    if (chartCache[sym] && !force) return chartCache[sym];
    const r = await fetch(`data/charts/${encodeURIComponent(sym)}.json?t=${Date.now()}`, {cache: "no-store"});
    if (!r.ok) throw new Error("no chart for " + sym);
    return (chartCache[sym] = await r.json());
  }
  function atrSeries(c, n = 14) {
    const out = new Array(c.length).fill(null); let a = null;
    for (let i = 1; i < c.length; i++) {
      const tr = Math.max(c[i][2] - c[i][3], Math.abs(c[i][2] - c[i - 1][4]), Math.abs(c[i][3] - c[i - 1][4]));
      a = a == null ? tr : a + (tr - a) / n; out[i] = i >= n ? a : null;
    }
    return out;
  }
  function tradeCalc(t) {
    if (t.pnl != null) {   // options / multi-leg trades store their P&L directly
      const base = t.capital || t.riskAmt;
      return {pnl: t.pnl, ret: base ? t.pnl / base * 100 : 0, R: t.riskAmt ? t.pnl / t.riskAmt : null, hold: days(t.entryDate, t.exitDate)};
    }
    const dir = t.side === "short" ? -1 : 1;
    const pnl = (t.exit - t.entry) * t.qty * dir;
    const risk = t.stop && Math.abs(t.entry - t.stop) > 0 ? Math.abs(t.entry - t.stop) : null;
    return {pnl, ret: (t.exit / t.entry - 1) * 100 * dir, R: risk ? (t.exit - t.entry) * dir / risk : null, hold: days(t.entryDate, t.exitDate)};
  }
  function stats(trades) {
    const rows = trades.map(t => ({t, ...tradeCalc(t)})).sort((a, b) => (a.t.exitDate > b.t.exitDate ? 1 : -1));
    const wins = rows.filter(r => r.pnl > 0), losses = rows.filter(r => r.pnl <= 0);
    const gw = wins.reduce((a, r) => a + r.pnl, 0), gl = -losses.reduce((a, r) => a + r.pnl, 0);
    let eq = 0, peak = 0, dd = 0; const curve = rows.map(r => { eq += r.pnl; peak = Math.max(peak, eq); dd = Math.min(dd, eq - peak); return [r.t.exitDate, eq]; });
    const Rs = rows.map(r => r.R).filter(x => x != null);
    return {n: rows.length, win: rows.length ? wins.length / rows.length * 100 : null, net: gw - gl, pf: gl > 0 ? gw / gl : (gw > 0 ? Infinity : null),
            avgWin: wins.length ? gw / wins.length : null, avgLoss: losses.length ? -gl / losses.length : null,
            exp: rows.length ? (gw - gl) / rows.length : null, avgR: Rs.length ? Rs.reduce((a, b) => a + b, 0) / Rs.length : null,
            dd, curve, hold: rows.length ? rows.reduce((a, r) => a + r.hold, 0) / rows.length : null,
            best: rows.length ? Math.max(...rows.map(r => r.pnl)) : null, worst: rows.length ? Math.min(...rows.map(r => r.pnl)) : null, rows};
  }
  function lineChart(points, opts = {}) {
    if (points.length < 2) return `<div class="muted" style="padding:30px 0;text-align:center">${opts.empty || "Not enough trades yet for a curve."}</div>`;
    const W = 900, H = opts.h || 220, p = 34, ys = points.map(x => x[1]), mx = Math.max(0, ...ys), mn = Math.min(0, ...ys), sp = (mx - mn) || 1;
    const X = i => p + i / (points.length - 1) * (W - 2 * p), Y = v => 12 + (mx - v) / sp * (H - 40);
    const d = points.map((pt, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(pt[1]).toFixed(1)}`).join("");
    const last = ys[ys.length - 1], col = last >= 0 ? "#2fbf71" : "#f0564a";
    const f = opts.fmt || (v => inr(v));
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${opts.label || "Equity curve"}">
      <line x1="${p}" x2="${W - p}" y1="${Y(0)}" y2="${Y(0)}" stroke="#283445" stroke-dasharray="4 4"/>
      <path d="${d} L${X(points.length - 1)},${Y(0)} L${X(0)},${Y(0)} Z" fill="${col}" opacity=".10"/>
      <path d="${d}" fill="none" stroke="${col}" stroke-width="2.2" stroke-linejoin="round"/>
      <text x="${p}" y="${H - 6}" font-size="11" fill="#8a97a8">${points[0][0]}</text>
      <text x="${W - p}" y="${H - 6}" font-size="11" fill="#8a97a8" text-anchor="end">${points[points.length - 1][0]}</text>
      <text x="${W - p}" y="${Y(last) - 8}" font-size="12" font-weight="700" fill="${col}" text-anchor="end">${f(last)}</text>
      <text x="4" y="${Y(mx) + 4}" font-size="10.5" fill="#5d6a7b">${f(mx)}</text><text x="4" y="${Y(mn) + 4}" font-size="10.5" fill="#5d6a7b">${f(mn)}</text>
    </svg>`;
  }
  const k6 = (l, v, cls = "") => `<div class="k6"><div class="v ${cls}">${v}</div><div class="l">${l}</div></div>`;
  const pfTxt = pf => pf == null ? "–" : pf === Infinity ? "∞" : fmt(pf, 2);

  /* ================= PAPER TRADING ================= */
  function cashInfo() {
    const realised = S.trades.filter(t => t.mode === "paper").reduce((a, t) => a + tradeCalc(t).pnl, 0);
    const invested = S.positions.reduce((a, p) => a + p.entry * p.qty, 0);
    let mtm = 0;
    S.positions.forEach(p => { const s = stockOf(p.sym); mtm += ((s ? s.close : p.entry) - p.entry) * p.qty; });
    return {realised, invested, mtm, cash: S.capital + realised - invested, equity: S.capital + realised + mtm};
  }

  function openPaper(sym) {
    const s = stockOf(sym); if (!s) return;
    const entry = s.close, stop = s.stop && s.stop < entry ? s.stop : +(entry * 0.92).toFixed(2), target = s.target && s.target > entry ? s.target : +(entry * 1.16).toFixed(2);
    const ci = cashInfo(), riskAmt = S.capital * S.riskPct / 100, sugg = Math.max(1, Math.floor(Math.min(riskAmt / Math.max(0.01, entry - stop), ci.cash / entry)));
    const setups = [...s.active.map(a => a.name), "Fundamentals / multibagger", "Breakout (discretionary)", "Pullback (discretionary)", "Other"];
    const m = modal(`📝 Paper buy · ${esc(s.symbol)} <span class="muted" style="font-size:13px;font-weight:500">${esc(s.name)}</span>`, `
      <div class="fg c3">
        <div class="fld"><label>Entry price ₹</label><input id="pf-e" type="number" step="0.05" value="${entry}"></div>
        <div class="fld"><label>Stop loss ₹</label><input id="pf-s" type="number" step="0.05" value="${stop}"></div>
        <div class="fld"><label>Target ₹</label><input id="pf-t" type="number" step="0.05" value="${target}"></div>
        <div class="fld"><label>Quantity</label><input id="pf-q" type="number" min="1" step="1" value="${sugg}"></div>
        <div class="fld" style="grid-column:span 2"><label>Setup / reason</label><select id="pf-setup">${setups.map(x => `<option>${esc(x)}</option>`).join("")}</select></div>
        <div class="fld full"><label>Notes (why this trade?)</label><textarea id="pf-n" placeholder="e.g. Cup & handle breakout on volume, profit +40% YoY"></textarea></div>
      </div>
      <div class="hint" id="pf-sum"></div>
      <div class="hint">Price = latest dashboard price (${s.provisional ? "live, ~15 min delay" : "last close " + s.date}). Default stop/target = 1.5×ATR / 3×ATR from the backtest rules. Quantity suggested from your ${S.riskPct}% risk per trade setting.</div>`,
      [{label: "Cancel", fn: () => {}}, {label: "Buy (paper)", cls: "gold", fn: () => {
        const e = num(m, "#pf-e"), st = num(m, "#pf-s"), tg = num(m, "#pf-t"), q = Math.floor(num(m, "#pf-q"));
        if (!(e > 0 && q > 0)) { toast("Enter a valid price and quantity"); return false; }
        if (st && st >= e) { toast("Stop must be below the entry for a buy"); return false; }
        if (e * q > cashInfo().cash + 1e-6) { toast("Not enough virtual cash. Lower the quantity or raise capital in Paper trading."); return false; }
        S.positions.push({id: uid(), sym: s.symbol, name: s.name, qty: q, entry: e, entryDate: todayIST(), stop: st || null, target: tg || null,
                          setup: val(m, "#pf-setup"), notes: val(m, "#pf-n")});
        save(); toast(`Paper bought ${q} × ${s.symbol} at ₹${fmt(e)}`); renderPaper();
      }}]);
    const upd = () => {
      const e = num(m, "#pf-e"), st = num(m, "#pf-s"), tg = num(m, "#pf-t"), q = num(m, "#pf-q");
      const risk = (e - st) * q, rr = (tg - e) / (e - st);
      m.querySelector("#pf-sum").innerHTML = `Position <b>${inr(e * q)}</b> · risk <b class="down">${inr(risk)}</b> (${fmt(risk / S.capital * 100, 2)}% of capital) · reward/risk <b>${isFinite(rr) ? fmt(rr, 1) : "–"}</b> · cash available ${inr(cashInfo().cash)}`;
    };
    m.querySelectorAll("input").forEach(i => i.addEventListener("input", upd)); upd();
  }

  function closePosition(p, price, date, reason, extra = {}) {
    S.positions = S.positions.filter(x => x.id !== p.id);
    S.trades.push({id: uid(), mode: "paper", sym: p.sym, name: p.name, side: "long", qty: p.qty, entry: p.entry, entryDate: p.entryDate,
                   exit: +(+price).toFixed(2), exitDate: date, stop: p.stop, target: p.target, setup: p.setup, notes: p.notes || "",
                   reason, emotion: "", mistake: "", rating: 0, tags: [], ...extra});
    save();
  }

  async function checkExits() {
    if (!S.autoExit || !S.positions.length) return;
    let closed = 0;
    for (const p of [...S.positions]) {
      if (!p.stop && !p.target) continue;
      try {
        const ch = await chartOf(p.sym, true);
        for (const k of ch.candles.filter(k => k[0] > p.entryDate)) {
          const [d, o, h, l] = k;
          if (p.stop && o <= p.stop) { closePosition(p, o, d, "Stop (gap)"); closed++; break; }
          if (p.stop && l <= p.stop) { closePosition(p, p.stop, d, "Stop loss"); closed++; break; }
          if (p.target && o >= p.target) { closePosition(p, o, d, "Target (gap)"); closed++; break; }
          if (p.target && h >= p.target) { closePosition(p, p.target, d, "Target"); closed++; break; }
        }
      } catch (e) { /* stock no longer in data */ }
    }
    if (closed) { toast(`${closed} paper position${closed > 1 ? "s" : ""} closed at stop/target`); renderPaper(); renderJournal(); }
  }

  function renderPaper() {
    const el = $$("#page-paper"); if (!el || !DATA) return;
    const ci = cashInfo(), paper = S.trades.filter(t => t.mode === "paper"), st = stats(paper);
    const pos = S.positions.map(p => {
      const s = stockOf(p.sym), ltp = s ? s.close : p.entry, pnl = (ltp - p.entry) * p.qty, pc = (ltp / p.entry - 1) * 100;
      const prog = p.stop && p.target ? Math.max(0, Math.min(100, (ltp - p.stop) / (p.target - p.stop) * 100)) : 50;
      return `<tr><td><b class="lnk" data-open="${esc(p.sym)}" style="cursor:pointer">${esc(p.sym)}</b><div class="meta" style="font-size:11px">${esc(p.setup || "")}</div></td>
        <td class="r num">${p.qty}</td><td class="r num">₹${fmt(p.entry)}<div class="meta" style="font-size:11px">${p.entryDate}</div></td>
        <td class="r num">₹${fmt(ltp)}${s && s.provisional ? ' <span class="live"></span>' : ""}</td>
        <td class="r num ${sgnCls(pnl)}"><b>${inr(pnl)}</b><div style="font-size:11px">${pct(pc, 2)}</div></td>
        <td><div class="prog" title="Stop ₹${fmt(p.stop)} → target ₹${fmt(p.target)}"><i style="left:${prog}%"></i></div>
          <div class="meta" style="font-size:11px;display:flex;justify-content:space-between"><span>${p.stop ? "₹" + fmt(p.stop, 0) : "no stop"}</span><span>${p.target ? "₹" + fmt(p.target, 0) : ""}</span></div></td>
        <td class="r"><button class="btn sm" data-edit="${p.id}">Edit</button> <button class="btn sm red" data-close="${p.id}">Sell</button></td></tr>`;
    }).join("");
    const ideas = DATA.stocks.filter(s => s.pick || s.label === "STRONG BUY" || s.label === "BUY").slice(0, 8);
    el.innerHTML = `
      <div class="ph"><div><h1>📝 Paper trading</h1><p>Practise with virtual money on live NSE prices (refreshed ~every 15 minutes in market hours). Positions close automatically when the stop or target is hit. Every closed trade goes to your Journal.</p></div>
        <div class="row">
          <div class="fld" style="width:150px"><label>Starting capital ₹</label><input id="pp-cap" type="number" step="10000" value="${S.capital}"></div>
          <div class="fld" style="width:120px"><label>Risk per trade %</label><input id="pp-risk" type="number" step="0.25" min="0.1" value="${S.riskPct}"></div>
          <label class="chk" style="margin-top:18px"><input type="checkbox" id="pp-auto" ${S.autoExit ? "checked" : ""}> Auto stop/target</label>
          <button class="btn sm" id="pp-reset" style="margin-top:18px">Reset</button>
        </div></div>
      ${storageOK ? "" : '<div class="err">This browser is blocking storage, so paper trades will be lost on reload. Use Journal → Backup.</div>'}
      <div class="kpis6">
        ${k6("Account value", inr(ci.equity), sgnCls(ci.equity - S.capital))}${k6("Cash available", inr(ci.cash))}${k6("Invested (cost)", inr(ci.invested))}
        ${k6("Open P&L", inr(ci.mtm), sgnCls(ci.mtm))}${k6("Realised P&L", inr(ci.realised), sgnCls(ci.realised))}
        ${k6("Win rate (" + st.n + " closed)", st.win == null ? "–" : fmt(st.win, 0) + "%")}
      </div>
      <div class="card"><h3>Open positions (${S.positions.length})</h3>
        ${S.positions.length ? `<div style="overflow:auto"><table class="ttbl"><thead><tr><th>Stock</th><th class="r">Qty</th><th class="r">Entry</th><th class="r">Price now</th><th class="r">P&L</th><th>Stop → target</th><th></th></tr></thead><tbody>${pos}</tbody></table></div>`
        : `<div class="about">No open positions. Open any stock in the Screener and press <b>📝 Paper trade</b>, or start with one of today's signals:</div>
           <div class="mini" style="margin-top:12px">${ideas.map(s => `<div class="mc" data-open="${esc(s.symbol)}"><div class="t"><div><div class="sy">${s.pick ? "⭐ " : ""}${esc(s.symbol)}</div><div class="co">${esc(s.name)}</div></div><div class="px num">₹${fmt(s.close)}</div></div>
             <div style="display:flex;gap:6px;align-items:center;margin-top:10px"><span class="badge ${lbl(s.label)}">${s.label}</span><button class="btn sm gold" data-buy="${esc(s.symbol)}" style="margin-left:auto">Paper buy</button></div></div>`).join("") || '<span class="muted">No buy signals right now.</span>'}</div>`}
      </div>
      <div class="grid g2" style="margin-top:14px">
        <div class="card"><h3>Paper equity curve (realised)</h3>${lineChart(st.curve)}</div>
        <div class="card"><h3>Paper results</h3><div class="stats" style="grid-template-columns:repeat(2,1fr)">
          ${stat("Net P&L", inr(st.net), sgnCls(st.net))}${stat("Profit factor", pfTxt(st.pf))}
          ${stat("Average win", inr(st.avgWin), "up")}${stat("Average loss", inr(st.avgLoss), "down")}
          ${stat("Avg R per trade", st.avgR == null ? "–" : fmt(st.avgR, 2) + "R")}${stat("Max drawdown", inr(st.dd), "down")}
        </div><div class="note">Closed paper trades: ${st.n}. Full history, notes and filters are in the <a href="#journal">Journal</a>.</div></div>
      </div><div style="height:60px"></div>`;
    el.querySelector("#pp-cap").onchange = e => { S.capital = Math.max(10000, +e.target.value || 1000000); save(); renderPaper(); };
    el.querySelector("#pp-risk").onchange = e => { S.riskPct = Math.max(0.1, Math.min(10, +e.target.value || 1)); save(); renderPaper(); };
    el.querySelector("#pp-auto").onchange = e => { S.autoExit = e.target.checked; save(); if (S.autoExit) checkExits(); };
    el.querySelector("#pp-reset").onclick = () => ask("Reset paper account?", "This closes nothing at a price — it deletes all <b>open paper positions</b> and all <b>closed paper trades</b> from the journal. Replay, lab and real trades are kept.", "Reset paper account", () => {
      S.positions = []; S.trades = S.trades.filter(t => t.mode !== "paper"); save(); renderPaper(); renderJournal();
    });
    el.onclick = e => {
      const b = e.target.closest("[data-buy]"); if (b) { e.stopPropagation(); openPaper(b.dataset.buy); return; }
      const o = e.target.closest("[data-open]"); if (o) { openStock(o.dataset.open); return; }
      const c = e.target.closest("[data-close]");
      if (c) { const p = S.positions.find(x => x.id === c.dataset.close), s = stockOf(p.sym), px = s ? s.close : p.entry;
        ask(`Sell ${p.qty} × ${esc(p.sym)}?`, `Close at the latest price <b>₹${fmt(px)}</b> → P&L <b class="${sgnCls((px - p.entry) * p.qty)}">${inr((px - p.entry) * p.qty)}</b>. The trade moves to your journal.`, "Sell (paper)", () => {
          closePosition(p, px, todayIST(), "Manual"); renderPaper(); renderJournal(); toast("Paper position closed"); }, "gold"); return; }
      const ed = e.target.closest("[data-edit]");
      if (ed) { const p = S.positions.find(x => x.id === ed.dataset.edit);
        const m = modal(`Edit ${esc(p.sym)} position`, `<div class="fg c3"><div class="fld"><label>Stop ₹</label><input id="pe-s" type="number" step="0.05" value="${p.stop || ""}"></div>
          <div class="fld"><label>Target ₹</label><input id="pe-t" type="number" step="0.05" value="${p.target || ""}"></div><div class="fld"><label>Quantity</label><input id="pe-q" type="number" value="${p.qty}"></div>
          <div class="fld full"><label>Notes</label><textarea id="pe-n">${esc(p.notes || "")}</textarea></div></div>`,
          [{label: "Delete position", cls: "red", fn: () => { S.positions = S.positions.filter(x => x.id !== p.id); save(); renderPaper(); }},
           {label: "Save", cls: "gold", fn: () => { p.stop = num(m, "#pe-s") || null; p.target = num(m, "#pe-t") || null; p.qty = Math.max(1, Math.floor(num(m, "#pe-q"))); p.notes = val(m, "#pe-n"); save(); renderPaper(); }}]);
      }
    };
  }

  /* ================= BACKTEST: bar replay + strategy lab ================= */
  let btTab = "replay";
  const RP = {sym: null, ch: null, cur: 0, timer: null, chart: null, series: null, vol: null, pos: null, lines: [], session: []};

  function renderBacktest() {
    const el = $$("#page-backtest"); if (!el || !DATA) return;
    if (el.dataset.built) { showBtTab(); return; }
    el.dataset.built = "1";
    const opts = DATA.stocks.filter(s => s.turnover >= 1).map(s => `<option value="${esc(s.symbol)}">${esc(s.name)}</option>`).join("");
    const groups = ["Chart Pattern", "Base Breakout", "Candlestick", "Price Action", "Divergence"];
    const patBoxes = groups.map(g => `<div class="g">${g}</div>` + DATA.patterns.filter(p => p.category === g).map(p =>
      `<label><input type="checkbox" value="${p.key}" ${["cup_handle", "inv_hs", "vcp", "flat_base", "double_bottom"].includes(p.key) ? "checked" : ""}> ${p.dir === "bear" ? '<span class="down">⚠</span>' : ""} ${esc(p.name)}</label>`).join("")).join("");
    const secs = [...new Set(DATA.stocks.map(s => s.sector).filter(Boolean))].sort();
    el.innerHTML = `
      <div class="ph"><div><h1>🧪 Backtest</h1><p><b>Bar replay</b>: trade a past chart candle by candle without seeing the future. <b>Strategy lab</b>: test any pattern on a group of stocks automatically. Both use the last ~2 years of daily candles; the 15-year results per pattern are in the <a href="#patterns">Pattern library</a>.</p></div></div>
      <div class="subtabs seg"><button data-bt="replay">▶ Bar replay</button><button data-bt="lab">⚗ Strategy lab</button></div>
      <div id="bt-replay">
        <div class="card"><div class="rp-ctl">
          <input class="inp" id="rp-sym" list="rp-list" placeholder="Stock symbol, e.g. RELIANCE" style="min-width:200px;flex:0"><datalist id="rp-list">${opts}</datalist>
          <select id="rp-start"><option value="250">Start ~1 year ago</option><option value="380">~1.5 years ago</option><option value="130">~6 months ago</option><option value="rand">Random date (blind test)</option></select>
          <button class="btn" id="rp-load">Load chart</button>
          <span class="spacer"></span>
          <button class="btn sm" id="rp-back" title="Back one candle">◀</button><button class="btn sm" id="rp-next" title="Next candle (→ key)">▶ Next</button>
          <button class="btn sm" id="rp-play">▶▶ Play</button>
          <select id="rp-speed"><option value="700">1×</option><option value="300" selected>2×</option><option value="110">5×</option></select>
          <select id="rp-sig" title="Pattern signals shown on the replay chart"><option value="key">Signals: chart patterns & bases</option><option value="all">Signals: all incl. candlesticks</option><option value="none">Signals: hidden</option></select>
        </div>
        <div style="display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:14px;margin-top:12px" class="rp-grid">
          <div style="position:relative"><div id="rp-chart"><div class="empty" id="rp-empty" style="padding-top:160px">Pick a stock and press <b>Load chart</b>.<br><span style="font-size:12.5px">Then step forward with ▶ (or the → key), buy when you see your setup, and exit when you would in real life.</span></div></div></div>
          <div>
            <div class="card" style="padding:14px"><h3>Replay position</h3><div id="rp-info" class="meta">–</div>
              <div class="fg" style="margin-top:10px"><div class="fld"><label>Stop (× ATR)</label><input id="rp-sa" type="number" step="0.25" value="1.5"></div>
                <div class="fld"><label>Target (× ATR)</label><input id="rp-ta" type="number" step="0.25" value="3"></div></div>
              <div style="display:flex;gap:8px;margin-top:12px"><button class="btn green" id="rp-buy" style="flex:1">Buy at close</button><button class="btn red" id="rp-exit" style="flex:1">Exit at close</button></div>
              <div class="hint">Quantity is sized from your ${S.riskPct}% risk on ₹${(S.capital / 1e5).toFixed(1)} L paper capital. Stop/target exits trigger automatically as candles play. Every closed replay trade is saved to the Journal.</div></div>
            <div class="card" style="padding:14px;margin-top:12px"><h3>This session</h3><div id="rp-sess" class="meta">No trades yet.</div></div>
          </div>
        </div></div>
      </div>
      <div id="bt-lab">
        <div class="card">
          <div class="fg c3">
            <div class="fld"><label>Stocks to test</label><select id="lb-uni">
              <option value="liquid">Most liquid stocks</option><option value="screen">Current screener list</option><option value="pick">⭐ Multibagger picks</option>
              <option value="fpass">Fundamentals pass</option><option value="buy">Technical buy signals</option>${secs.map(x => `<option value="sec:${esc(x)}">Sector: ${esc(x)}</option>`).join("")}<option value="one">One stock…</option></select></div>
            <div class="fld"><label>Max stocks (each ≈ 45 KB download)</label><input id="lb-max" type="number" value="80" min="1" max="300"></div>
            <div class="fld"><label>One stock (if chosen)</label><input id="lb-one" list="rp-list" placeholder="e.g. TATAMOTORS"></div>
            <div class="fld"><label>Stop (× ATR)</label><input id="lb-s" type="number" step="0.25" value="1.5"></div>
            <div class="fld"><label>Target (× ATR)</label><input id="lb-t" type="number" step="0.25" value="3"></div>
            <div class="fld"><label>Max holding (trading days)</label><input id="lb-h" type="number" value="20"></div>
          </div>
          <div class="fld" style="margin-top:12px"><label>Patterns (bullish = buy trades, ⚠ bearish = short trades)</label><div class="lab-pats" id="lb-pats">${patBoxes}</div></div>
          <div style="display:flex;gap:10px;margin-top:12px;align-items:center"><button class="btn gold" id="lb-run">Run backtest</button><span class="meta" id="lb-status"></span></div>
          <div class="bar-run hidden" id="lb-bar"><i></i></div>
        </div>
        <div id="lb-out"></div>
      </div><div style="height:60px"></div>`;
    el.querySelector(".subtabs").onclick = e => { const b = e.target.closest("[data-bt]"); if (b) { btTab = b.dataset.bt; showBtTab(); } };
    el.querySelector("#rp-load").onclick = loadReplay;
    el.querySelector("#rp-sym").addEventListener("keydown", e => { if (e.key === "Enter") loadReplay(); });
    el.querySelector("#rp-next").onclick = () => step(1);
    el.querySelector("#rp-back").onclick = () => step(-1);
    el.querySelector("#rp-play").onclick = togglePlay;
    el.querySelector("#rp-sig").onchange = drawReplay;
    el.querySelector("#rp-buy").onclick = replayBuy;
    el.querySelector("#rp-exit").onclick = () => replayExit("Manual");
    el.querySelector("#lb-run").onclick = runLab;
    document.addEventListener("keydown", e => {
      if (!$$("#page-backtest").classList.contains("on") || btTab !== "replay" || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
      if (e.key === "ArrowRight") { e.preventDefault(); step(1); } else if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
    });
    if (window.matchMedia("(max-width:900px)").matches) el.querySelector(".rp-grid").style.gridTemplateColumns = "1fr";
    showBtTab();
  }
  function showBtTab() {
    document.querySelectorAll("#page-backtest [data-bt]").forEach(b => b.classList.toggle("on", b.dataset.bt === btTab));
    $$("#bt-replay").classList.toggle("hidden", btTab !== "replay"); $$("#bt-lab").classList.toggle("hidden", btTab !== "lab");
    if (btTab === "replay" && RP.chart) requestAnimationFrame(() => RP.chart.timeScale().fitContent());
  }

  async function loadReplay() {
    const sym = $$("#rp-sym").value.trim().toUpperCase();
    if (!stockOf(sym)) { toast("Type a symbol from the list (e.g. RELIANCE)"); return; }
    try { RP.ch = await chartOf(sym); } catch (e) { toast("Chart data not found for " + sym); return; }
    stopPlay();
    if (RP.pos) replayExit("Reload");
    RP.sym = sym; RP.atr = atrSeries(RP.ch.candles);
    const n = RP.ch.candles.length, sv = $$("#rp-start").value;
    const back = sv === "rand" ? 60 + Math.floor(Math.random() * Math.max(1, n - 140)) : Math.min(+sv, n - 40);
    RP.cur = Math.max(30, n - 1 - back); RP.blind = sv === "rand";
    $$("#rp-empty") && ($$("#rp-empty").style.display = "none");
    if (!RP.chart) {
      RP.chart = LightweightCharts.createChart($$("#rp-chart"), {autoSize: true, layout: {background: {color: "#0f151f"}, textColor: "#8a97a8", fontFamily: "Inter"},
        grid: {vertLines: {color: "#151d29"}, horzLines: {color: "#151d29"}}, rightPriceScale: {borderColor: "#1e2835"}, timeScale: {borderColor: "#1e2835", rightOffset: 8},
        crosshair: {mode: LightweightCharts.CrosshairMode.Normal}});
      RP.series = RP.chart.addCandlestickSeries({upColor: "#2fbf71", downColor: "#f0564a", borderVisible: false, wickUpColor: "#2fbf71", wickDownColor: "#f0564a"});
      RP.vol = RP.chart.addHistogramSeries({priceScaleId: "v", priceFormat: {type: "volume"}, priceLineVisible: false, lastValueVisible: false});
      RP.chart.priceScale("v").applyOptions({scaleMargins: {top: 0.82, bottom: 0}});
      RP.series.priceScale().applyOptions({scaleMargins: {top: 0.08, bottom: 0.22}});
    }
    drawReplay(true);
  }
  function drawReplay(fit) {
    if (!RP.ch) return;
    const c = RP.ch.candles.slice(0, RP.cur + 1);
    RP.series.setData(c.map(k => ({time: k[0], open: k[1], high: k[2], low: k[3], close: k[4]})));
    RP.vol.setData(c.map(k => ({time: k[0], value: k[5], color: k[4] >= k[1] ? "#2fbf7150" : "#f0564a50"})));
    const now = c[c.length - 1][0], dir = Object.fromEntries(DATA.patterns.map(p => [p.key, p.dir]));
    const mk = [];
    const sigMode = $$("#rp-sig").value, catOf = Object.fromEntries(DATA.patterns.map(p => [p.key, p.category]));
    if (sigMode !== "none") {
      const by = {}; RP.ch.markers.filter(m => m.t <= now && (sigMode === "all" || ["Chart Pattern", "Base Breakout", "Divergence"].includes(catOf[m.k])))
        .forEach(m => (by[m.t] = by[m.t] || []).push(m));
      Object.keys(by).sort().forEach(t => {
        const bu = by[t].filter(m => dir[m.k] !== "bear"), be = by[t].filter(m => dir[m.k] === "bear");
        if (bu.length) mk.push({time: t, position: "belowBar", shape: "arrowUp", color: "#5aa9ff", text: t === now ? bu.map(m => m.name).join(" + ") : ""});
        if (be.length) mk.push({time: t, position: "aboveBar", shape: "arrowDown", color: "#f0564a", text: t === now ? be.map(m => m.name).join(" + ") : ""});
      });
    }
    RP.session.filter(t => t.sym === RP.sym && t.entryDate <= now).forEach(t => {
      mk.push({time: t.entryDate, position: "belowBar", shape: "circle", color: "#ffd27a", text: "BUY"});
      if (t.exitDate <= now) mk.push({time: t.exitDate, position: "aboveBar", shape: "circle", color: tradeCalc(t).pnl >= 0 ? "#2fbf71" : "#f0564a", text: "EXIT"});
    });
    if (RP.pos) mk.push({time: RP.pos.entryDate, position: "belowBar", shape: "circle", color: "#ffd27a", text: "BUY"});
    mk.sort((a, b) => a.time > b.time ? 1 : -1); RP.series.setMarkers(mk);
    RP.lines.forEach(l => RP.series.removePriceLine(l)); RP.lines = [];
    if (RP.pos) {
      RP.lines.push(RP.series.createPriceLine({price: RP.pos.entry, color: "#ffd27a", lineWidth: 1, lineStyle: 2, title: "entry"}));
      RP.lines.push(RP.series.createPriceLine({price: RP.pos.stop, color: "#f0564a", lineWidth: 1, lineStyle: 2, title: "stop"}));
      RP.lines.push(RP.series.createPriceLine({price: RP.pos.target, color: "#2fbf71", lineWidth: 1, lineStyle: 2, title: "target"}));
    }
    if (fit === true) RP.chart.timeScale().setVisibleLogicalRange({from: c.length - 140, to: c.length + 8});
    const k = c[c.length - 1], left = RP.ch.candles.length - 1 - RP.cur;
    let info = `<b>${RP.blind ? "Hidden stock" : esc(RP.sym)}</b> · ${RP.blind ? "date hidden" : now} · close <b class="num">₹${fmt(k[4])}</b><br>${left} candles left to replay`;
    if (RP.pos) { const pnl = (k[4] - RP.pos.entry) * RP.pos.qty; info += `<br><br>Long ${RP.pos.qty} @ ₹${fmt(RP.pos.entry)} · open P&L <b class="${sgnCls(pnl)}">${inr(pnl)}</b> (${pct((k[4] / RP.pos.entry - 1) * 100, 2)})`; }
    $$("#rp-info").innerHTML = info;
    const st = stats(RP.session);
    $$("#rp-sess").innerHTML = RP.session.length ? `${st.n} trades · win rate <b>${fmt(st.win, 0)}%</b> · net <b class="${sgnCls(st.net)}">${inr(st.net)}</b> · avg ${st.avgR == null ? "–" : fmt(st.avgR, 2) + "R"}<br>` +
      RP.session.slice(-6).reverse().map(t => { const c2 = tradeCalc(t); return `<div style="display:flex;justify-content:space-between;margin-top:6px"><span>${esc(t.sym)} · ${t.reason}</span><span class="num ${sgnCls(c2.pnl)}">${inr(c2.pnl)}</span></div>`; }).join("") : "No trades yet.";
  }
  function step(d) {
    if (!RP.ch) return;
    const n = RP.ch.candles.length;
    if (d > 0 && RP.cur >= n - 1) { stopPlay(); toast("End of data — you reached today."); return; }
    if (d < 0 && (RP.pos || RP.cur <= 30)) { if (RP.pos) toast("Exit the open position before going back"); return; }
    RP.cur += d;
    if (d > 0 && RP.pos) {
      const [day, o, h, l] = RP.ch.candles[RP.cur], p = RP.pos;
      if (o <= p.stop) replayExit("Stop (gap)", o, day); else if (l <= p.stop) replayExit("Stop loss", p.stop, day);
      else if (o >= p.target) replayExit("Target (gap)", o, day); else if (h >= p.target) replayExit("Target", p.target, day);
    }
    drawReplay();
  }
  function togglePlay() { if (RP.timer) stopPlay(); else if (RP.ch) { RP.timer = setInterval(() => step(1), +$$("#rp-speed").value); $$("#rp-play").textContent = "⏸ Pause"; } }
  function stopPlay() { clearInterval(RP.timer); RP.timer = null; const b = $$("#rp-play"); if (b) b.textContent = "▶▶ Play"; }
  function replayBuy() {
    if (!RP.ch) { toast("Load a chart first"); return; }
    if (RP.pos) { toast("Already in a position"); return; }
    const k = RP.ch.candles[RP.cur], a = RP.atr[RP.cur] || k[4] * 0.03, sa = +$$("#rp-sa").value || 1.5, ta = +$$("#rp-ta").value || 3;
    const stop = +(k[4] - sa * a).toFixed(2), target = +(k[4] + ta * a).toFixed(2);
    const qty = Math.max(1, Math.floor(S.capital * S.riskPct / 100 / (k[4] - stop)));
    const active = RP.ch.markers.filter(m => m.t <= k[0] && m.t >= RP.ch.candles[Math.max(0, RP.cur - 2)][0] && DATA.patterns.some(p => p.key === m.k && p.dir !== "bear"));
    RP.pos = {sym: RP.sym, entry: k[4], entryDate: k[0], stop, target, qty, setup: active.length ? active[0].name : "Discretionary"};
    stopPlay(); drawReplay();
  }
  function replayExit(reason, price, day) {
    if (!RP.pos) { if (reason === "Manual") toast("No open replay position"); return; }
    const k = RP.ch.candles[RP.cur], p = RP.pos;
    const t = {id: uid(), mode: "replay", sym: p.sym, name: (stockOf(p.sym) || {}).name || p.sym, side: "long", qty: p.qty, entry: p.entry, entryDate: p.entryDate,
               exit: +(price ?? k[4]).toFixed(2), exitDate: day || k[0], stop: p.stop, target: p.target, setup: p.setup, reason, notes: "", emotion: "", mistake: "", rating: 0, tags: []};
    RP.pos = null; RP.session.push(t); S.trades.push(t); save();
    if (reason !== "Reload") { stopPlay(); toast(`Replay trade closed: ${inr(tradeCalc(t).pnl)} (${reason})`); drawReplay(); }
  }

  async function runLab() {
    const uni = $$("#lb-uni").value, max = Math.max(1, Math.min(300, +$$("#lb-max").value || 80));
    const keys = [...document.querySelectorAll("#lb-pats input:checked")].map(i => i.value);
    if (!keys.length) { toast("Tick at least one pattern"); return; }
    let list;
    if (uni === "one") { const s = stockOf($$("#lb-one").value.trim().toUpperCase()); if (!s) { toast("Type a valid symbol"); return; } list = [s]; }
    else if (uni === "screen") list = filtered();
    else if (uni === "pick") list = DATA.stocks.filter(s => s.pick);
    else if (uni === "fpass") list = DATA.stocks.filter(s => s.fund && s.fund.pass);
    else if (uni === "buy") list = DATA.stocks.filter(s => s.label === "BUY" || s.label === "STRONG BUY");
    else if (uni.startsWith("sec:")) list = DATA.stocks.filter(s => s.sector === uni.slice(4));
    else list = [...DATA.stocks];
    list = list.filter(s => s.turnover >= (uni === "one" ? 0 : 0.5)).sort((a, b) => (b.turnover || 0) - (a.turnover || 0)).slice(0, max);
    if (!list.length) { toast("No stocks in that group yet"); return; }
    const SA = +$$("#lb-s").value || 1.5, TA = +$$("#lb-t").value || 3, HOLD = Math.max(1, +$$("#lb-h").value || 20);
    const dir = Object.fromEntries(DATA.patterns.map(p => [p.key, p.dir])), names = Object.fromEntries(DATA.patterns.map(p => [p.key, p.name]));
    const bar = $$("#lb-bar"); bar.classList.remove("hidden"); const fill = bar.firstChild; $$("#lb-run").disabled = true;
    const trades = []; let done = 0, i = 0;
    async function worker() {
      while (i < list.length) {
        const s = list[i++];
        try {
          const ch = await chartOf(s.symbol), c = ch.candles, A = atrSeries(c), idx = Object.fromEntries(c.map((k, j) => [k[0], j]));
          const lastFire = {};
          ch.markers.filter(m => keys.includes(m.k)).forEach(m => {
            const t = idx[m.t]; if (t == null || t + 1 >= c.length || !A[t]) return;
            if (lastFire[m.k] != null && t - lastFire[m.k] < 5) return; lastFire[m.k] = t;
            const short = dir[m.k] === "bear", sg = short ? -1 : 1, entry = c[t + 1][1], risk = SA * A[t];
            const stop = entry - sg * risk, target = entry + sg * TA * A[t];
            let ex = null, exD = null, why = "Time";
            for (let j = t + 1; j < Math.min(c.length, t + 1 + HOLD); j++) {
              const [d, , h, l] = c[j];
              if (short ? h >= stop : l <= stop) { ex = stop; exD = d; why = "Stop"; break; }
              if (short ? l <= target : h >= target) { ex = target; exD = d; why = "Target"; break; }
            }
            if (ex == null) { const j = Math.min(c.length - 1, t + HOLD); if (j === c.length - 1 && t + HOLD > c.length - 1) why = "Open (today)"; ex = c[j][4]; exD = c[j][0]; }
            trades.push({sym: s.symbol, name: s.name, key: m.k, pattern: names[m.k], side: short ? "short" : "long", entryDate: c[t + 1][0], entry, exit: +ex.toFixed(2), exitDate: exD,
                         stop: +stop.toFixed(2), target: +target.toFixed(2), R: sg * (ex - entry) / risk, reason: why});
          });
        } catch (e) { /* skip */ }
        done++; fill.style.width = (done / list.length * 100) + "%"; $$("#lb-status").textContent = `Testing ${done}/${list.length} stocks…`;
      }
    }
    await Promise.all([...Array(6)].map(worker));
    $$("#lb-run").disabled = false; bar.classList.add("hidden");
    $$("#lb-status").textContent = `${trades.length} trades on ${list.length} stocks`;
    renderLab(trades, {SA, TA, HOLD, n: list.length});
  }
  function renderLab(trades, cfg) {
    const out = $$("#lb-out");
    if (!trades.length) { out.innerHTML = '<div class="card" style="margin-top:14px">No signals for these patterns in this group over the last ~2 years. Try more patterns or a bigger group.</div>'; return; }
    trades.sort((a, b) => a.exitDate > b.exitDate ? 1 : -1);
    const Rs = trades.map(t => t.R), wins = Rs.filter(r => r > 0), gw = wins.reduce((a, b) => a + b, 0), gl = -Rs.filter(r => r <= 0).reduce((a, b) => a + b, 0);
    let eq = 0, peak = 0, dd = 0; const curve = trades.map(t => { eq += t.R; peak = Math.max(peak, eq); dd = Math.min(dd, eq - peak); return [t.exitDate, eq]; });
    const byP = {}; trades.forEach(t => { const b = byP[t.pattern] = byP[t.pattern] || {n: 0, w: 0, R: 0, side: t.side}; b.n++; b.R += t.R; if (t.R > 0) b.w++; });
    const riskRs = S.capital * S.riskPct / 100;
    out.innerHTML = `<div class="kpis6" style="margin-top:14px">
        ${k6("Trades", trades.length)}${k6("Win rate", fmt(wins.length / trades.length * 100, 0) + "%", wins.length / trades.length > 1 / (1 + cfg.TA / cfg.SA) ? "up" : "down")}
        ${k6("Avg R / trade", (eq / trades.length >= 0 ? "+" : "") + fmt(eq / trades.length, 2) + "R", sgnCls(eq))}${k6("Total", (eq >= 0 ? "+" : "") + fmt(eq, 1) + "R", sgnCls(eq))}
        ${k6("Profit factor", pfTxt(gl > 0 ? gw / gl : Infinity))}${k6("Max drawdown", fmt(dd, 1) + "R", "down")}
      </div>
      <div class="grid g2"><div class="card"><h3>Equity curve (in R · 1R = ${inr(riskRs)} at your ${S.riskPct}% risk → ${inr(eq * riskRs)})</h3>${lineChart(curve, {fmt: v => (v >= 0 ? "+" : "") + v.toFixed(1) + "R"})}</div>
        <div class="card"><h3>By pattern</h3><div style="max-height:250px;overflow:auto"><table class="ttbl"><thead><tr><th>Pattern</th><th class="r">Trades</th><th class="r">Win %</th><th class="r">Avg R</th></tr></thead><tbody>
        ${Object.entries(byP).sort((a, b) => b[1].R / b[1].n - a[1].R / a[1].n).map(([p, b]) => `<tr><td>${b.side === "short" ? '<span class="down">⚠</span> ' : ""}${esc(p)}</td><td class="r num">${b.n}</td><td class="r num">${fmt(b.w / b.n * 100, 0)}</td><td class="r num ${sgnCls(b.R)}">${(b.R / b.n >= 0 ? "+" : "") + fmt(b.R / b.n, 2)}</td></tr>`).join("")}</tbody></table></div></div></div>
      <div class="card" style="margin-top:14px"><div style="display:flex;align-items:center;gap:10px"><h3 style="margin:0">Trades (${trades.length})</h3><span class="spacer"></span><button class="btn sm" id="lb-save">Save all to journal</button></div>
        <div style="max-height:420px;overflow:auto;margin-top:10px"><table class="ttbl"><thead><tr><th>Stock</th><th>Pattern</th><th>Side</th><th>Entry</th><th class="r">Entry ₹</th><th>Exit</th><th class="r">Exit ₹</th><th class="r">R</th><th>Why</th></tr></thead><tbody>
        ${[...trades].reverse().slice(0, 500).map(t => `<tr class="click" data-open="${esc(t.sym)}"><td><b>${esc(t.sym)}</b></td><td>${esc(t.pattern)}</td><td>${t.side}</td><td>${t.entryDate}</td><td class="r num">${fmt(t.entry)}</td><td>${t.exitDate}</td><td class="r num">${fmt(t.exit)}</td><td class="r num ${sgnCls(t.R)}">${(t.R >= 0 ? "+" : "") + fmt(t.R, 2)}</td><td class="muted">${t.reason}</td></tr>`).join("")}
        </tbody></table></div>
        <div class="note">Rules: entry at the next day's open after the signal, stop ${cfg.SA}×ATR, target ${cfg.TA}×ATR, exit after ${cfg.HOLD} days otherwise. No brokerage, slippage or taxes. Data: last ~2 years of daily candles for ${cfg.n} stocks.</div></div>`;
    out.querySelector("#lb-save").onclick = () => ask(`Save ${trades.length} lab trades to the journal?`, "They are added with the <b>Lab</b> tag and sized at your risk per trade, so you can compare them with your own trades. You can remove them later with Journal → Clear lab trades.", "Save to journal", () => {
      trades.forEach(t => { const q = Math.max(1, Math.floor(riskRs / Math.abs(t.entry - t.stop)));
        S.trades.push({id: uid(), mode: "lab", sym: t.sym, name: t.name, side: t.side, qty: q, entry: t.entry, entryDate: t.entryDate, exit: t.exit, exitDate: t.exitDate,
                       stop: t.stop, target: t.target, setup: t.pattern, reason: t.reason, notes: "", emotion: "", mistake: "", rating: 0, tags: []}); });
      save(); toast(`${trades.length} lab trades saved`); renderJournal();
    }, "gold");
    out.onclick = e => { const o = e.target.closest("[data-open]"); if (o) openStock(o.dataset.open); };
  }

  /* ================= JOURNAL ================= */
  const EMOTIONS = ["", "Calm / followed plan", "Confident", "FOMO", "Fear", "Greedy", "Impatient", "Revenge trade", "Bored"];
  const MISTAKES = ["", "None", "Entered too early", "Chased / late entry", "No stop loss", "Moved stop", "Exited too early", "Held too long", "Position too big", "Ignored signal", "Traded against trend"];
  const JF = {mode: "", setup: "", result: "", q: "", limit: 50};

  function tradeForm(t) {
    const isNew = !t; t = t || {mode: "real", side: "long", entryDate: todayIST(), exitDate: todayIST(), qty: 1, rating: 0, tags: []};
    const setups = [...new Set([...DATA.patterns.map(p => p.name), ...S.trades.map(x => x.setup).filter(Boolean), "Fundamentals / multibagger", "Breakout (discretionary)", "Pullback (discretionary)", "News / results", "Other"])];
    const m = modal(isNew ? "Add trade to journal" : `Edit trade · ${esc(t.sym)}`, `
      <div class="fg c3">
        <div class="fld"><label>Stock</label><input id="jf-sym" list="jf-list" value="${esc(t.sym || "")}" placeholder="RELIANCE"><datalist id="jf-list">${DATA.stocks.slice(0, 3000).map(s => `<option value="${esc(s.symbol)}">`).join("")}</datalist></div>
        <div class="fld"><label>Type</label><select id="jf-mode">${["real", "paper", "replay", "lab"].map(x => `<option ${t.mode === x ? "selected" : ""} value="${x}">${{real: "Real trade", paper: "Paper", replay: "Replay", lab: "Lab"}[x]}</option>`).join("")}</select></div>
        <div class="fld"><label>Side</label><select id="jf-side"><option value="long" ${t.side !== "short" ? "selected" : ""}>Long (buy)</option><option value="short" ${t.side === "short" ? "selected" : ""}>Short (sell)</option></select></div>
        <div class="fld"><label>Entry date</label><input id="jf-ed" type="date" value="${t.entryDate || ""}"></div>
        <div class="fld"><label>Entry price ₹</label><input id="jf-e" type="number" step="0.05" value="${t.entry ?? ""}"></div>
        <div class="fld"><label>Quantity</label><input id="jf-q" type="number" min="1" value="${t.qty ?? 1}"></div>
        <div class="fld"><label>Exit date</label><input id="jf-xd" type="date" value="${t.exitDate || ""}"></div>
        <div class="fld"><label>Exit price ₹</label><input id="jf-x" type="number" step="0.05" value="${t.exit ?? ""}"></div>
        <div class="fld"><label>Stop loss ₹ (for R)</label><input id="jf-s" type="number" step="0.05" value="${t.stop ?? ""}"></div>
        <div class="fld"><label>Setup</label><input id="jf-setup" list="jf-setups" value="${esc(t.setup || "")}"><datalist id="jf-setups">${setups.map(x => `<option value="${esc(x)}">`).join("")}</datalist></div>
        <div class="fld"><label>Emotion</label><select id="jf-emo">${EMOTIONS.map(x => `<option ${t.emotion === x ? "selected" : ""}>${x}</option>`).join("")}</select></div>
        <div class="fld"><label>Mistake</label><select id="jf-mis">${MISTAKES.map(x => `<option ${t.mistake === x ? "selected" : ""}>${x}</option>`).join("")}</select></div>
        <div class="fld"><label>Rating (how well you followed your plan)</label><select id="jf-rate">${[0, 1, 2, 3, 4, 5].map(x => `<option value="${x}" ${+t.rating === x ? "selected" : ""}>${x ? "★".repeat(x) : "–"}</option>`).join("")}</select></div>
        <div class="fld" style="grid-column:span 2"><label>Tags (comma separated)</label><input id="jf-tags" value="${esc((t.tags || []).join(", "))}" placeholder="earnings, gap-up, sector-rotation"></div>
        <div class="fld full"><label>Notes / lessons</label><textarea id="jf-n" placeholder="What did you see? What would you do differently?">${esc(t.notes || "")}</textarea></div>
      </div>`,
      [...(isNew ? [] : [{label: "Delete", cls: "red", fn: () => { S.trades = S.trades.filter(x => x.id !== t.id); save(); renderJournal(); renderPaper(); }}]),
       {label: "Cancel", fn: () => {}},
       {label: isNew ? "Add trade" : "Save", cls: "gold", fn: () => {
         const sym = val(m, "#jf-sym").trim().toUpperCase(), e = num(m, "#jf-e"), x = num(m, "#jf-x"), q = Math.floor(num(m, "#jf-q"));
         if (!sym || !(e > 0) || !(x > 0) || !(q > 0) || !val(m, "#jf-ed") || !val(m, "#jf-xd")) { toast("Fill stock, dates, prices and quantity"); return false; }
         Object.assign(t, {sym, name: (stockOf(sym) || {}).name || t.name || sym, mode: val(m, "#jf-mode"), side: val(m, "#jf-side"), entryDate: val(m, "#jf-ed"), entry: e, qty: q,
           exitDate: val(m, "#jf-xd"), exit: x, stop: num(m, "#jf-s") || null, setup: val(m, "#jf-setup"), emotion: val(m, "#jf-emo"), mistake: val(m, "#jf-mis"),
           rating: +val(m, "#jf-rate"), tags: val(m, "#jf-tags").split(",").map(z => z.trim()).filter(Boolean), notes: val(m, "#jf-n")});
         if (isNew) { t.id = uid(); t.reason = "Manual"; S.trades.push(t); }
         save(); renderJournal(); renderPaper(); toast(isNew ? "Trade added" : "Trade saved");
       }}]);
  }

  function groupTable(title, rows, key) {
    const g = {}; rows.forEach(r => { const k = (typeof key === "function" ? key(r.t) : r.t[key]) || "—"; const b = g[k] = g[k] || {n: 0, w: 0, pnl: 0, R: 0, rn: 0}; b.n++; if (r.pnl > 0) b.w++; b.pnl += r.pnl; if (r.R != null) { b.R += r.R; b.rn++; } });
    const ent = Object.entries(g).sort((a, b) => b[1].pnl - a[1].pnl);
    return `<div class="card"><h3>${title}</h3>${ent.length ? `<div style="max-height:280px;overflow:auto"><table class="ttbl"><thead><tr><th></th><th class="r">Trades</th><th class="r">Win %</th><th class="r">Net P&L</th><th class="r">Avg R</th></tr></thead><tbody>
      ${ent.map(([k, b]) => `<tr><td>${esc(k)}</td><td class="r num">${b.n}</td><td class="r num">${fmt(b.w / b.n * 100, 0)}</td><td class="r num ${sgnCls(b.pnl)}">${inr(b.pnl)}</td><td class="r num">${b.rn ? fmt(b.R / b.rn, 2) : "–"}</td></tr>`).join("")}</tbody></table></div>` : '<div class="muted">No data</div>'}</div>`;
  }

  function renderJournal() {
    const el = $$("#page-journal"); if (!el || !DATA) return;
    const all = S.trades.filter(t => (!JF.mode || t.mode === JF.mode) && (!JF.setup || t.setup === JF.setup) && (!JF.q || t.sym.includes(JF.q.toUpperCase())))
      .filter(t => { if (!JF.result) return true; const p = tradeCalc(t).pnl; return JF.result === "win" ? p > 0 : p <= 0; });
    const st = stats(all);
    const months = {}; st.rows.forEach(r => { const k = r.t.exitDate.slice(0, 7); months[k] = (months[k] || 0) + r.pnl; });
    const mk = Object.keys(months).sort().slice(-18), mmax = Math.max(1, ...mk.map(k => Math.abs(months[k])));
    const monthBars = mk.length ? `<svg viewBox="0 0 900 200" width="100%">${mk.map((k, i) => { const w = 820 / mk.length, x = 40 + i * w, v = months[k], h = Math.abs(v) / mmax * 75;
      return `<g><title>${k}: ${inr(v)}</title><rect x="${x + w * 0.18}" y="${v >= 0 ? 95 - h : 95}" width="${w * 0.64}" height="${Math.max(1, h)}" rx="3" fill="${v >= 0 ? "#2fbf71" : "#f0564a"}"/><text x="${x + w / 2}" y="190" font-size="10.5" fill="#8a97a8" text-anchor="middle">${k.slice(2)}</text></g>`; }).join("")}
      <line x1="40" x2="860" y1="95" y2="95" stroke="#283445"/></svg>` : '<div class="muted">No closed trades yet</div>';
    const setups = [...new Set(S.trades.map(t => t.setup).filter(Boolean))].sort();
    const rowsHtml = [...st.rows].reverse().slice(0, JF.limit).map(r => { const t = r.t;
      return `<tr class="click" data-id="${t.id}"><td>${t.exitDate}<div class="meta" style="font-size:11px">in ${t.entryDate}</div></td><td><b>${esc(t.sym)}</b> <span class="mode m-${t.mode}">${t.mode.toUpperCase()}</span><div class="meta" style="font-size:11px">${esc(t.setup || "")}</div></td>
        <td>${t.side === "short" ? "Short" : "Long"}</td><td class="r num">${t.qty}</td><td class="r num">${fmt(t.entry)} → ${fmt(t.exit)}</td>
        <td class="r num ${sgnCls(r.pnl)}"><b>${inr(r.pnl)}</b><div style="font-size:11px">${pct(r.ret, 2)}</div></td><td class="r num ${sgnCls(r.R)}">${r.R == null ? "–" : (r.R >= 0 ? "+" : "") + fmt(r.R, 2)}</td>
        <td class="muted">${esc(t.reason || "")}</td><td>${esc(t.emotion || "")}${t.mistake && t.mistake !== "None" ? `<div class="down" style="font-size:11px">${esc(t.mistake)}</div>` : ""}</td>
        <td class="stars">${t.rating ? "★".repeat(t.rating) : ""}</td><td class="muted" style="max-width:220px;overflow:hidden;text-overflow:ellipsis">${esc(t.notes || "")}</td></tr>`; }).join("");
    el.innerHTML = `
      <div class="ph"><div><h1>📒 Trading journal</h1><p>Every paper, replay and lab trade lands here automatically; add your real trades too. Tag the setup, your emotion and any mistake — the tables below show which setups and habits make or lose you money.</p></div>
        <div class="row"><button class="btn gold" id="jn-add">+ Add trade</button><button class="btn sm" id="jn-csv">Export CSV</button><button class="btn sm" id="jn-bak">Backup</button>
          <label class="btn sm" style="cursor:pointer">Restore<input type="file" id="jn-res" accept="application/json" hidden></label><button class="btn sm" id="jn-clr">Clear lab trades</button></div></div>
      <div class="row" style="margin-bottom:12px">
        <select id="jn-mode"><option value="">All trades</option><option value="real">Real</option><option value="paper">Paper</option><option value="replay">Replay</option><option value="lab">Lab</option></select>
        <select id="jn-setup"><option value="">All setups</option>${setups.map(x => `<option ${JF.setup === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>
        <select id="jn-res2"><option value="">Wins & losses</option><option value="win">Wins only</option><option value="loss">Losses only</option></select>
        <input class="inp" id="jn-q" placeholder="Search stock" value="${esc(JF.q)}">
        <span class="count">${st.n} trades${storageOK ? " · saved in this browser" : " · ⚠ not saved (storage blocked)"}</span>
      </div>
      <div class="kpis6">${k6("Net P&L", inr(st.net), sgnCls(st.net))}${k6("Win rate", st.win == null ? "–" : fmt(st.win, 0) + "%")}${k6("Profit factor", pfTxt(st.pf))}
        ${k6("Expectancy / trade", inr(st.exp), sgnCls(st.exp))}${k6("Avg R", st.avgR == null ? "–" : (st.avgR >= 0 ? "+" : "") + fmt(st.avgR, 2) + "R", sgnCls(st.avgR))}${k6("Max drawdown", inr(st.dd), "down")}</div>
      <div class="grid g2"><div class="card"><h3>Equity curve</h3>${lineChart(st.curve, {empty: "Close a few trades to see your equity curve."})}</div>
        <div class="card"><h3>Monthly P&L</h3>${monthBars}<div class="note">Avg win ${inr(st.avgWin)} · avg loss ${inr(st.avgLoss)} · best ${inr(st.best)} · worst ${inr(st.worst)} · avg hold ${st.hold == null ? "–" : fmt(st.hold, 1) + " days"}</div></div></div>
      <div class="grid g3" style="margin-top:14px">${groupTable("By setup", st.rows, "setup")}${groupTable("By emotion", st.rows, "emotion")}${groupTable("By mistake", st.rows, "mistake")}</div>
      <div class="card" style="margin-top:14px"><h3>Trades</h3>${st.n ? `<div style="overflow:auto"><table class="ttbl"><thead><tr><th>Exit</th><th>Stock</th><th>Side</th><th class="r">Qty</th><th class="r">Entry → exit</th><th class="r">P&L</th><th class="r">R</th><th>Exit reason</th><th>Emotion / mistake</th><th>Rating</th><th>Notes</th></tr></thead><tbody>${rowsHtml}</tbody></table></div><div class="note" style="display:flex;gap:12px;align-items:center">Showing ${Math.min(JF.limit, st.n)} of ${st.n}. Click a trade to add notes, emotion, mistake and rating.
        ${st.n > JF.limit ? '<button class="btn sm" id="jn-more">Show 50 more</button>' : ""}</div>`
        : '<div class="about">No trades yet. Paper-trade a stock, play a bar replay, save lab results, or add a real trade with <b>+ Add trade</b>.</div>'}</div>
      <div class="note">Your journal is stored only in this browser on this device. Use <b>Backup</b> regularly and <b>Restore</b> on another device. Clearing browser data deletes it.</div><div style="height:60px"></div>`;
    el.querySelector("#jn-mode").value = JF.mode; el.querySelector("#jn-res2").value = JF.result;
    el.querySelector("#jn-mode").onchange = e => { JF.mode = e.target.value; JF.limit = 50; renderJournal(); };
    el.querySelector("#jn-setup").onchange = e => { JF.setup = e.target.value; JF.limit = 50; renderJournal(); };
    el.querySelector("#jn-res2").onchange = e => { JF.result = e.target.value; JF.limit = 50; renderJournal(); };
    el.querySelector("#jn-q").onchange = e => { JF.q = e.target.value.trim(); JF.limit = 50; renderJournal(); };
    el.querySelector("#jn-add").onclick = () => tradeForm(null);
    const more = el.querySelector("#jn-more"); if (more) more.onclick = () => { JF.limit += 50; renderJournal(); };
    el.querySelector("#jn-csv").onclick = () => {
      const head = ["exit_date", "entry_date", "symbol", "type", "side", "qty", "entry", "exit", "stop", "pnl", "return_pct", "R", "setup", "exit_reason", "emotion", "mistake", "rating", "tags", "notes"];
      const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const lines = [head.join(",")].concat(st.rows.map(r => { const t = r.t; return [t.exitDate, t.entryDate, t.sym, t.mode, t.side, t.qty, t.entry, t.exit, t.stop ?? "", r.pnl.toFixed(2), r.ret.toFixed(2), r.R == null ? "" : r.R.toFixed(2), t.setup, t.reason, t.emotion, t.mistake, t.rating, (t.tags || []).join(";"), t.notes].map(q).join(","); }));
      download(`trading-journal-${todayIST()}.csv`, lines.join("\n"), "text/csv");
    };
    el.querySelector("#jn-bak").onclick = () => download(`nse-radar-backup-${todayIST()}.json`, JSON.stringify(S, null, 1), "application/json");
    el.querySelector("#jn-res").onchange = e => { const f = e.target.files[0]; if (!f) return; const rd = new FileReader();
      rd.onload = () => { try { const x = JSON.parse(rd.result); if (!x || x.v !== 1 || !Array.isArray(x.trades)) throw 0;
        ask("Restore this backup?", `It has <b>${x.trades.length}</b> trades and <b>${(x.positions || []).length}</b> open paper positions and will <b>replace</b> what is in this browser now.`, "Replace with backup", () => { S = Object.assign(fresh(), x); save(); renderJournal(); renderPaper(); toast("Backup restored"); }, "gold");
      } catch (err) { toast("That file is not a NSE Radar backup"); } }; rd.readAsText(f); e.target.value = ""; };
    el.querySelector("#jn-clr").onclick = () => { const n = S.trades.filter(t => t.mode === "lab").length; if (!n) { toast("No lab trades in the journal"); return; }
      ask("Remove lab trades?", `This removes the <b>${n}</b> trades you saved from the Strategy lab. Real, paper and replay trades stay.`, "Remove lab trades", () => { S.trades = S.trades.filter(t => t.mode !== "lab"); save(); renderJournal(); }); };
    el.querySelectorAll("tr[data-id]").forEach(tr => tr.onclick = () => tradeForm(S.trades.find(t => t.id === tr.dataset.id)));
  }
  function download(name, text, type) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ================= wiring ================= */
  let page = "screener", firstData = true;
  function render(pg) {
    if (pg === "paper") renderPaper(); else if (pg === "backtest") renderBacktest(); else if (pg === "journal") renderJournal();
  }
  window.Trading = {
    onData() {
      BY = Object.fromEntries(DATA.stocks.map(s => [s.symbol, s]));
      render(page);
      if (firstData) { firstData = false; checkExits(); } else checkExits();
    },
    show(pg) { page = pg; if (DATA) render(pg); if (pg !== "backtest") stopPlay(); },
    openPaper,
    addJournal(t) { S.trades.push({id: uid(), emotion: "", mistake: "", rating: 0, tags: [], ...t}); save(); renderJournal(); },
  };
  const btn = document.getElementById("d-paper");
  if (btn) btn.onclick = () => { if (cur) openPaper(cur); };
  if (DATA) window.Trading.onData();
  window.Trading.show(location.hash.slice(1) || "screener");
})();
