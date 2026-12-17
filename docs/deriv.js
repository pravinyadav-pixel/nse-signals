/* Derivatives tab: NIFTY / BANKNIFTY option chain, Greeks, India VIX, hedged option-selling
   strategy builder with max profit / max loss, hedging tools and options paper trading. */
(() => {
  const $$ = s => document.querySelector(s);
  const R = 0.06, Q = 0.012;                       // risk-free rate and index dividend yield used for Black-Scholes
  const OKEY = "nseRadar.options.v1";
  const inr = (x, d = 0) => x == null || !isFinite(x) ? "–" : (x <= -0.5 * Math.pow(10, -d) ? "-₹" : "₹") + Math.abs(x).toLocaleString("en-IN", {minimumFractionDigits: d, maximumFractionDigits: d});
  const sc = x => x > 0 ? "up" : x < 0 ? "down" : "";
  const f2 = (x, d = 2) => x == null || !isFinite(x) ? "–" : Number(x).toLocaleString("en-IN", {minimumFractionDigits: d, maximumFractionDigits: d});

  /* ---------------- maths ---------------- */
  function erf(x) { const t = 1 / (1 + 0.3275911 * Math.abs(x)); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x >= 0 ? y : -y; }
  const N = x => 0.5 * (1 + erf(x / Math.SQRT2)), pdf = x => Math.exp(-x * x / 2) / 2.5066282746310002;
  function bs(S, K, T, sig, type) {
    if (T <= 1e-6 || sig <= 1e-4) { const iv = type === "CE" ? Math.max(0, S - K) : Math.max(0, K - S); return {price: iv, delta: type === "CE" ? (S > K ? 1 : 0) : (S < K ? -1 : 0), gamma: 0, theta: 0, vega: 0}; }
    const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (R - Q + sig * sig / 2) * T) / (sig * sq), d2 = d1 - sig * sq, dq = Math.exp(-Q * T), dr = Math.exp(-R * T);
    const g = dq * pdf(d1) / (S * sig * sq), v = S * dq * pdf(d1) * sq / 100, th0 = -S * dq * pdf(d1) * sig / (2 * sq);
    if (type === "CE") return {price: S * dq * N(d1) - K * dr * N(d2), delta: dq * N(d1), gamma: g, vega: v, theta: (th0 - R * K * dr * N(d2) + Q * S * dq * N(d1)) / 365};
    return {price: K * dr * N(-d2) - S * dq * N(-d1), delta: -dq * N(-d1), gamma: g, vega: v, theta: (th0 + R * K * dr * N(-d2) - Q * S * dq * N(-d1)) / 365};
  }
  function impliedVol(price, S, K, T, type) {
    const intrinsic = type === "CE" ? Math.max(0, S * Math.exp(-Q * T) - K * Math.exp(-R * T)) : Math.max(0, K * Math.exp(-R * T) - S * Math.exp(-Q * T));
    if (!(price > intrinsic + 0.01) || T <= 0) return null;
    let lo = 0.01, hi = 3;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (bs(S, K, T, m, type).price > price) hi = m; else lo = m; }
    return (lo + hi) / 2;
  }
  const yearsTo = iso => { const [y, m, d] = iso.split("-").map(Number); return Math.max(Date.UTC(y, m - 1, d, 10, 0) - Date.now(), 3600e3) / (365 * 864e5); };   // 15:30 IST
  const daysTo = iso => yearsTo(iso) * 365;

  /* ---------------- state ---------------- */
  let D = null, idx = "NIFTY", expiry = null, tab = "build", chain = null, legs = [], whatDays = 0, whatIV = 0;
  let OP = {v: 1, positions: []};
  try { const x = JSON.parse(localStorage.getItem(OKEY)); if (x && x.v === 1) OP = x; } catch (e) {}
  const saveOP = () => { try { localStorage.setItem(OKEY, JSON.stringify(OP)); } catch (e) {} };
  const I = () => D && D.indices[idx];
  const lotOf = () => (I() || {}).lot || (idx === "NIFTY" ? 65 : 30);
  const stepOf = () => (I() || {}).step || (idx === "NIFTY" ? 50 : 100);

  /* ---------------- expiries & chain ---------------- */
  function ruleExpiries() {
    const out = new Set(), now = new Date(Date.now() + 19800000), today = now.toISOString().slice(0, 10), beforeClose = now.getUTCHours() * 60 + now.getUTCMinutes() < 15 * 60 + 30, lastTue = (y, m) => { const d = new Date(Date.UTC(y, m + 1, 0)); while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() - 1); return d; };
    if (idx === "NIFTY") { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())); for (let i = 0; out.size < 4 && i < 40; i++) { if (d.getUTCDay() === 2 && (i > 0 || beforeClose)) out.add(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); } }
    for (let k = 0; k < 4; k++) { const d = lastTue(now.getUTCFullYear(), now.getUTCMonth() + k); const iso = d.toISOString().slice(0, 10); if (iso > today || (iso === today && beforeClose)) out.add(iso); }
    return [...out].sort().slice(0, 6);
  }
  function expiriesList() { const c = D.chains[idx]; return c && c.expiries && c.expiries.length ? c.expiries.map(e => e.date) : ruleExpiries(); }
  function spotNow() { const c = D.chains[idx]; return (c && c.underlying) || I().spot; }
  function baseIV() {
    const v = D.vix ? D.vix.last / 100 : 0.14;
    if (idx === "NIFTY") return v;
    const a = D.indices.NIFTY, b = D.indices.BANKNIFTY; return v * Math.max(1, Math.min(1.6, (b.hv20 || 1) / (a.hv20 || 1)));
  }
  const modelIV = (K, S, T) => { const b = baseIV(), m = Math.log(K / S) / Math.max(0.05, Math.sqrt(T)); return Math.max(b * 0.6, Math.min(b * 2.5, b * (1 - 0.35 * m + 0.9 * m * m))); };

  function buildChain(exp) {
    const S = spotNow(), T = yearsTo(exp), src = D.chains[idx], e = src && src.expiries ? src.expiries.find(x => x.date === exp) : null, rows = [];
    if (e) {
      e.rows.forEach(([K, ce, pe]) => {
        const side = (a, type) => {
          if (!a) return null;
          const [ltp, ivp, oi, coi, vol, bid, ask] = a, mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : ltp;
          const iv = ivp > 0 ? ivp / 100 : (impliedVol(mid, S, K, T, type) || modelIV(K, S, T));
          return {ltp, mid: mid || ltp, iv, oi: oi || 0, coi: coi || 0, vol: vol || 0, bid, ask, g: bs(S, K, T, iv, type)};
        };
        rows.push({K, CE: side(ce, "CE"), PE: side(pe, "PE")});
      });
    } else {
      const st = stepOf(), lo = Math.ceil(S * 0.9 / st) * st, hi = Math.floor(S * 1.1 / st) * st;
      for (let K = lo; K <= hi; K += st) {
        const side = type => { const iv = modelIV(K, S, T), g = bs(S, K, T, iv, type); return {ltp: g.price, mid: g.price, iv, oi: null, coi: null, vol: null, g}; };
        rows.push({K, CE: side("CE"), PE: side("PE")});
      }
    }
    const atm = rows.reduce((a, r) => Math.abs(r.K - S) < Math.abs(a.K - S) ? r : a, rows[0]);
    let pcr = null, maxPain = null, ceMax = null, peMax = null;
    if (e) {
      const coi = rows.reduce((a, r) => a + (r.CE ? r.CE.oi : 0), 0), poi = rows.reduce((a, r) => a + (r.PE ? r.PE.oi : 0), 0);
      pcr = coi ? poi / coi : null;
      let best = Infinity;
      rows.forEach(c => { const pain = rows.reduce((a, r) => a + (r.CE ? r.CE.oi * Math.max(0, c.K - r.K) : 0) + (r.PE ? r.PE.oi * Math.max(0, r.K - c.K) : 0), 0); if (pain < best) { best = pain; maxPain = c.K; } });
      ceMax = rows.filter(r => r.K >= S && r.CE).sort((a, b) => b.CE.oi - a.CE.oi)[0]; peMax = rows.filter(r => r.K <= S && r.PE).sort((a, b) => b.PE.oi - a.PE.oi)[0];
    }
    const atmIV = atm ? ((atm.CE ? atm.CE.iv : 0) + (atm.PE ? atm.PE.iv : 0)) / ((atm.CE ? 1 : 0) + (atm.PE ? 1 : 0)) : baseIV();
    return {S, T, exp, rows, atm, atmIV, pcr, maxPain, res: ceMax && ceMax.K, sup: peMax && peMax.K, source: e ? "nse" : "model", time: src && src.time};
  }
  function quote(type, K, exp) {
    const c = exp === chain.exp ? chain : buildChain(exp);
    const row = c.rows.find(r => r.K === K);
    if (row && row[type]) return {price: +row[type].mid.toFixed(2), iv: row[type].iv};
    const iv = modelIV(K, c.S, c.T); return {price: +bs(c.S, K, c.T, iv, type).price.toFixed(2), iv};
  }
  function strikeByDelta(type, target, exp) {
    const c = exp && exp !== chain.exp ? buildChain(exp) : chain;
    let best = null;
    c.rows.forEach(r => { const s = r[type]; if (!s) return; const d = Math.abs(Math.abs(s.g.delta) - target); if (!best || d < best.d) best = {d, K: r.K}; });
    return best ? best.K : c.atm.K;
  }
  const roundK = x => Math.round(x / stepOf()) * stepOf();

  /* ---------------- strategy maths ---------------- */
  const mkLeg = (side, type, K, lots = 1, exp = chain.exp) => { const q = quote(type, K, exp); return {side, type, K, lots, exp, price: q.price, iv: q.iv}; };
  function legValue(l, x, atExp, dDays = 0, dIV = 0) {
    const T = Math.max(0, yearsTo(l.exp) - dDays / 365);
    if (atExp === "expiry" && l.exp === nearestExp()) return l.type === "CE" ? Math.max(0, x - l.K) : Math.max(0, l.K - x);
    const T2 = atExp === "expiry" ? Math.max(0, yearsTo(l.exp) - yearsTo(nearestExp())) : T;
    return bs(x, l.K, T2, Math.max(0.01, l.iv + dIV / 100), l.type).price;
  }
  const nearestExp = () => legs.reduce((a, l) => !a || l.exp < a ? l.exp : a, null);
  function pnlAt(x, mode, dDays = 0, dIV = 0, L = legs) { return L.reduce((a, l) => a + l.side * l.lots * lotOf() * (legValue(l, x, mode, dDays, dIV) - l.price), 0); }
  function analyse(L = legs) {
    if (!L.length) return null;
    const S = chain.S, lo = S * 0.6, hi = S * 1.4, n = 800, xs = [], ys = [];
    const save = legs; legs = L;
    for (let i = 0; i <= n; i++) { const x = lo + (hi - lo) * i / n; xs.push(x); ys.push(pnlAt(x, "expiry")); }
    L.forEach(l => { xs.push(l.K); ys.push(pnlAt(l.K, "expiry")); });
    const ne = nearestExp(), sameExp = L.every(l => l.exp === ne);
    const callQty = L.filter(l => l.type === "CE" && l.exp === ne).reduce((a, l) => a + l.side * l.lots, 0) + (sameExp ? 0 : L.filter(l => l.type === "CE" && l.exp !== ne).reduce((a, l) => a + l.side * l.lots, 0));
    const putQty = L.filter(l => l.type === "PE").reduce((a, l) => a + l.side * l.lots, 0);
    let maxP = Math.max(...ys), maxL = Math.min(...ys);
    const unlimUp = callQty < 0, unlimProfitUp = callQty > 0, bigDown = putQty < 0;
    const zero = pnlAt(1e-6, "expiry");
    maxL = Math.min(maxL, zero); maxP = Math.max(maxP, zero);
    // breakevens on the fine grid
    const be = []; const grid = [];
    for (let i = 0; i <= 2000; i++) { const x = lo + (hi - lo) * i / 2000; grid.push([x, pnlAt(x, "expiry")]); }
    for (let i = 1; i < grid.length; i++) if ((grid[i - 1][1] < 0) !== (grid[i][1] < 0)) { const [x0, y0] = grid[i - 1], [x1, y1] = grid[i]; be.push(x0 + (0 - y0) * (x1 - x0) / (y1 - y0)); }
    // probability of profit: risk-neutral lognormal with ATM IV to the nearest expiry
    const T = yearsTo(ne), sig = chain.atmIV, mu = Math.log(S) + (R - Q - sig * sig / 2) * T, sd = sig * Math.sqrt(T);
    let pop = 0;
    for (let i = 1; i < grid.length; i++) { const p = N((Math.log(grid[i][0]) - mu) / sd) - N((Math.log(grid[i - 1][0]) - mu) / sd); if ((grid[i][1] + grid[i - 1][1]) / 2 > 0) pop += p; }
    const greeks = L.reduce((a, l) => { const g = bs(S, l.K, yearsTo(l.exp), l.iv, l.type), m = l.side * l.lots * lotOf(); a.delta += g.delta * m; a.gamma += g.gamma * m; a.theta += g.theta * m; a.vega += g.vega * m; return a; }, {delta: 0, gamma: 0, theta: 0, vega: 0});
    const net = -L.reduce((a, l) => a + l.side * l.lots * lotOf() * l.price, 0);
    legs = save;
    return {maxP: unlimProfitUp ? Infinity : maxP, maxL: unlimUp ? -Infinity : maxL, be, pop: pop * 100, greeks, net, unlimUp, bigDown, now: pnlAt(S, "now", 0, 0, L)};
  }

  /* ---------------- presets ---------------- */
  function preset(name, p = {}) {
    const exp = chain.exp, st = stepOf(), S = chain.S, atm = chain.atm.K;
    const W = p.width || roundK(Math.max(st * 2, S * (idx === "NIFTY" ? 0.008 : 0.01)));
    const lots = p.lots || 1, sd = p.shortDelta || 0.16;
    const sP = () => strikeByDelta("PE", sd), sC = () => strikeByDelta("CE", sd);
    const em = roundK(S * chain.atmIV * Math.sqrt(chain.T));
    const L = {
      iron_condor: () => { const a = sP(), b = sC(); return [mkLeg(1, "PE", a - W, lots), mkLeg(-1, "PE", a, lots), mkLeg(-1, "CE", b, lots), mkLeg(1, "CE", b + W, lots)]; },
      iron_fly: () => { const w = Math.max(W, em); return [mkLeg(1, "PE", atm - w, lots), mkLeg(-1, "PE", atm, lots), mkLeg(-1, "CE", atm, lots), mkLeg(1, "CE", atm + w, lots)]; },
      hedged_strangle: () => { const a = strikeByDelta("PE", 0.2), b = strikeByDelta("CE", 0.2);   // ~20-delta shorts, wings 3× the normal width away
        return [mkLeg(1, "PE", a - 3 * W, lots), mkLeg(-1, "PE", a, lots), mkLeg(-1, "CE", b, lots), mkLeg(1, "CE", b + 3 * W, lots)]; },
      bull_put: () => { const a = strikeByDelta("PE", p.shortDelta || 0.3); return [mkLeg(-1, "PE", a, lots), mkLeg(1, "PE", a - W, lots)]; },
      bear_call: () => { const b = strikeByDelta("CE", p.shortDelta || 0.3); return [mkLeg(-1, "CE", b, lots), mkLeg(1, "CE", b + W, lots)]; },
      jade_lizard: () => { const a = strikeByDelta("PE", 0.25), b = strikeByDelta("CE", 0.2); return [mkLeg(-1, "PE", a, lots), mkLeg(-1, "CE", b, lots), mkLeg(1, "CE", b + W, lots)]; },
      bwb_put: () => { const a = strikeByDelta("PE", 0.35), b = strikeByDelta("PE", 0.2), gap = Math.max(st, a - b); return [mkLeg(1, "PE", a, lots), mkLeg(-1, "PE", b, 2 * lots), mkLeg(1, "PE", b - 2 * gap, lots)]; },
      calendar: () => { const ex = expiriesList(), far = ex[Math.min(ex.length - 1, ex.indexOf(exp) + 1)] || exp; return [mkLeg(-1, "CE", atm, lots, exp), mkLeg(1, "CE", atm, lots, far)]; },
      bull_call: () => [mkLeg(1, "CE", atm, lots), mkLeg(-1, "CE", atm + W, lots)],
      bear_put: () => [mkLeg(1, "PE", atm, lots), mkLeg(-1, "PE", atm - W, lots)],
      long_straddle: () => [mkLeg(1, "CE", atm, lots), mkLeg(1, "PE", atm, lots)],
      long_strangle: () => [mkLeg(1, "CE", strikeByDelta("CE", 0.25), lots), mkLeg(1, "PE", strikeByDelta("PE", 0.25), lots)],
      protective_put: () => [mkLeg(1, "PE", roundK(S * 0.97), lots)],
      short_straddle: () => [mkLeg(-1, "CE", atm, lots), mkLeg(-1, "PE", atm, lots)],
      short_strangle: () => [mkLeg(-1, "CE", sC(), lots), mkLeg(-1, "PE", sP(), lots)],
      naked_put: () => [mkLeg(-1, "PE", strikeByDelta("PE", 0.25), lots)],
      naked_call: () => [mkLeg(-1, "CE", strikeByDelta("CE", 0.25), lots)],
    }[name];
    return L ? L() : [];
  }
  const PRESETS = [
    ["Hedged option selling (defined risk)", [["iron_condor", "Iron Condor"], ["iron_fly", "Iron Butterfly"], ["hedged_strangle", "Hedged Short Strangle (wide wings)"], ["bull_put", "Bull Put Spread (credit)"], ["bear_call", "Bear Call Spread (credit)"], ["jade_lizard", "Jade Lizard"], ["bwb_put", "Broken-Wing Put Butterfly"], ["calendar", "Calendar Spread (sell near, buy next)"]]],
    ["Directional / buying", [["bull_call", "Bull Call Spread (debit)"], ["bear_put", "Bear Put Spread (debit)"], ["long_straddle", "Long Straddle"], ["long_strangle", "Long Strangle"], ["protective_put", "Protective Put (portfolio hedge)"]]],
    ["⚠ Naked selling (unlimited / large risk)", [["short_straddle", "Short Straddle"], ["short_strangle", "Short Strangle"], ["naked_put", "Naked Put"], ["naked_call", "Naked Call"]]],
  ];
  const PNAME = Object.fromEntries(PRESETS.flatMap(g => g[1]));

  /* ---------------- suggestions (rules) ---------------- */
  function suggestions() {
    const ix = I(), v = D.vix || {}, pct = v.pct1y ?? 50, dte = daysTo(chain.exp), iv = chain.atmIV * 100, hv = ix.hv20;
    const bull = ix.active.length, bear = ix.warnings.length, tr = ix.trend;
    const bias = tr === "Uptrend" && bear === 0 ? "up" : tr === "Downtrend" && bull === 0 ? "down" : (bull > bear + 1 ? "up" : bear > bull + 1 ? "down" : "flat");
    const out = [], rich = pct >= 60 || iv > hv * 1.15, cheap = pct <= 30 && iv < hv;
    const why = [`India VIX ${f2(v.last, 1)} is at the ${f2(pct, 0)}th percentile of the past year`, `ATM IV ${f2(iv, 1)}% vs ${f2(hv, 1)}% realised (20-day)`, `${ix.name} trend: ${tr}${bull || bear ? ` · ${bull} bullish / ${bear} bearish patterns active` : ""}`, `${f2(dte, 1)} days to expiry`];
    if (rich || (!cheap && bias === "flat")) {
      if (bias === "flat") { out.push(["iron_condor", "Options are " + (rich ? "expensive" : "fairly priced") + " and the index has no clear direction — collect premium on both sides with wings capping the loss."]);
        if (dte <= 4) out.push(["iron_fly", "Close to expiry, an iron fly collects more premium around the current price; the wings keep the loss defined."]); }
      if (bias === "up") { out.push(["bull_put", "Index is trending up and premium is rich — sell a put spread below support."]); out.push(["jade_lizard", "Bullish premium sale with no upside risk when the credit exceeds the call-spread width."]); }
      if (bias === "down") out.push(["bear_call", "Index is trending down and premium is rich — sell a call spread above resistance."]);
      out.push(["hedged_strangle", "~20-delta short strikes with wings 3× wider than a condor: more premium kept, loss still capped."]);
    } else if (cheap) {
      if (bias === "up") out.push(["bull_call", "Options are cheap — buying a call spread in the trend direction risks only the debit."]);
      if (bias === "down") out.push(["bear_put", "Options are cheap — a put spread profits from a fall with a fixed, small risk."]);
      out.push(["calendar", "Cheap volatility favours calendars: you benefit if IV rises and the near option decays."]);
      out.push(["protective_put", "Cheap options are the best time to hedge a stock portfolio with index puts."]);
    } else {
      out.push([bias === "down" ? "bear_call" : "bull_put", "Medium volatility: a credit spread on the side of the trend keeps risk defined."]);
      out.push(["iron_condor", "Neutral income trade with wings — size it so the max loss is a small part of capital."]);
    }
    return {why, bias, list: out.slice(0, 4)};
  }

  /* ---------------- rendering ---------------- */
  const css = document.createElement("style");
  css.textContent = `
  .dv-top{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:20px 0 12px}
  .dv-risk{padding:10px 14px;border-radius:10px;background:#f0564a10;border:1px solid #f0564a40;color:#ffb3ad;font-size:12.5px;margin-bottom:14px}
  .src{display:inline-flex;gap:6px;align-items:center;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700}
  .src.nse{background:#2fbf711a;color:var(--up2)}.src.model{background:#f4b7401a;color:var(--gold2)}
  .ch-tbl td,.ch-tbl th{padding:5px 7px;font-size:12px;text-align:right;border-bottom:1px solid var(--line);white-space:nowrap}
  .ch-tbl th{position:sticky;top:0;background:#0d131c;color:var(--muted);font-size:10.5px;text-transform:uppercase;z-index:1}
  .ch-tbl td.k{text-align:center;font-weight:800;background:#0d131c}
  .ch-tbl tr.atm td{border-top:1px solid var(--gold);border-bottom:1px solid var(--gold)}
  .ch-tbl td.itm{background:#f4b74009}
  .ch-tbl .pb{cursor:pointer;border-radius:5px;padding:2px 5px}.ch-tbl .pb:hover{background:#5aa9ff22;color:#fff}
  .oib{display:inline-block;height:6px;border-radius:3px;vertical-align:middle;margin-left:4px}
  .legs td,.legs th{padding:6px 7px;font-size:12.5px}
  .legs input,.legs select{background:var(--card);color:var(--text);border:1px solid var(--line);border-radius:7px;padding:5px 6px;font:inherit;font-size:12.5px;width:100%}
  .bsb{border:0;border-radius:6px;padding:4px 9px;font-weight:800;cursor:pointer;font-size:11.5px}.bsb.b{background:#2fbf7133;color:var(--up2)}.bsb.s{background:#f0564a33;color:#ffb3ad}
  .metric{display:grid;grid-template-columns:repeat(4,1fr);gap:1px;background:var(--line);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  @media(max-width:900px){.metric{grid-template-columns:repeat(2,1fr)}}
  .metric>div{background:var(--card);padding:11px 13px}.metric .k{color:var(--muted);font-size:11.5px}.metric .v{font-size:18px;font-weight:800;font-family:"JetBrains Mono",monospace;margin-top:2px}
  .sug{border:1px solid var(--line);border-radius:13px;padding:14px;background:linear-gradient(180deg,var(--card2),var(--card))}
  .sug h4{margin:0 0 4px;font-size:14px}.sug p{margin:0 0 10px;color:var(--muted);font-size:12.5px;min-height:34px}
  .sug .m{display:flex;gap:12px;font-size:12px;color:var(--muted);flex-wrap:wrap}.sug .m b{color:var(--text);font-family:"JetBrains Mono",monospace}
  .gauge{height:10px;border-radius:5px;background:linear-gradient(90deg,#2fbf71,#f4b740 55%,#f0564a);position:relative;margin:8px 0 4px}
  .gauge i{position:absolute;top:-4px;width:4px;height:18px;border-radius:2px;background:#fff;transform:translateX(-50%)}
  #dv-pay{position:relative}#dv-tip{position:absolute;pointer-events:none;background:#0b1018ee;border:1px solid var(--line2);border-radius:8px;padding:6px 9px;font-size:12px;display:none;white-space:nowrap}
  .fld .chk{display:flex!important;gap:8px;align-items:center;color:var(--text)!important}.fld .chk input{width:auto!important}
  .guide h4{margin:12px 0 4px}.guide p{margin:0;color:#c3cede;line-height:1.6;font-size:13.5px}`;
  document.head.appendChild(css);

  async function load() {
    try { const r = await fetch("data/deriv.json?t=" + Date.now(), {cache: "no-store"}); if (!r.ok) throw new Error("HTTP " + r.status); D = await r.json(); }
    catch (e) { $$("#page-deriv").innerHTML = `<div class="err" style="margin-top:20px">Derivatives data not available yet (${e.message}). It appears after the next GitHub Actions run.</div>`; return false; }
    return true;
  }
  function ensureChain() {
    const ex = expiriesList();
    if (!expiry || !ex.includes(expiry)) expiry = ex[0];
    chain = buildChain(expiry);
    legs = legs.filter(l => ex.includes(l.exp));
  }

  function render() {
    const el = $$("#page-deriv"); if (!el || !D || !I()) return;
    ensureChain();
    const ix = I(), v = D.vix || {}, ex = expiriesList(), em = chain.S * chain.atmIV * Math.sqrt(chain.T);
    el.innerHTML = `
      <div class="dv-top">
        <div class="seg" id="dv-idx">${Object.keys(D.indices).map(k => `<button data-i="${k}" class="${k === idx ? "on gold" : ""}">${k}</button>`).join("")}</div>
        <select id="dv-exp">${ex.map(e => `<option value="${e}" ${e === expiry ? "selected" : ""}>Expiry ${new Date(e + "T00:00:00").toLocaleDateString("en-IN", {day: "numeric", month: "short", year: "numeric"})} · ${f2(daysTo(e), 1)}d</option>`).join("")}</select>
        <span class="src ${chain.source}">${chain.source === "nse" ? "● NSE option chain · " + esc(chain.time || "") : "◆ Model prices (Black-Scholes from India VIX) — NSE chain unavailable"}</span>
        <span class="meta">Lot ${lotOf()} · strikes every ${stepOf()}</span>
      </div>
      <div class="dv-risk">⚠ Options can lose money fast — SEBI's study found about 9 in 10 individual F&O traders lost money. Naked selling can lose many times the premium received. This page is for learning and planning; it is not advice. Prices are delayed${chain.source === "model" ? " and modelled" : ""}; check your broker before trading.</div>
      <div class="kpis6">
        <div class="k6"><div class="v">${f2(chain.S, 2)}</div><div class="l">${esc(ix.name)} <span class="${sc(ix.chg)}">${ix.chg > 0 ? "+" : ""}${f2(ix.chg)}%</span></div></div>
        <div class="k6"><div class="v">${f2(v.last)} <span style="font-size:12px" class="${sc(-v.chg)}">${v.chg > 0 ? "+" : ""}${f2(v.chg, 1)}%</span></div><div class="l">India VIX · ${f2(v.pct1y, 0)}th pct (1y)</div><div class="gauge"><i style="left:${v.pct1y || 0}%"></i></div></div>
        <div class="k6"><div class="v">${f2(chain.atmIV * 100, 1)}%</div><div class="l">ATM IV · realised ${f2(ix.hv20, 1)}% (20d)</div></div>
        <div class="k6"><div class="v">±${f2(em, 0)}</div><div class="l">Expected move to expiry (1σ) · ${f2(chain.S - em, 0)}–${f2(chain.S + em, 0)}</div></div>
        <div class="k6"><div class="v">${chain.pcr == null ? "–" : f2(chain.pcr)}</div><div class="l">Put/call OI ratio${chain.maxPain ? " · max pain " + f2(chain.maxPain, 0) : ""}</div></div>
        <div class="k6"><div class="v ${ix.trend === "Uptrend" ? "up" : ix.trend === "Downtrend" ? "down" : ""}">${ix.trend}</div><div class="l">RSI ${f2(ix.rsi, 0)} · ${ix.active.length} bullish / ${ix.warnings.length} ⚠ bearish patterns</div></div>
      </div>
      <div class="subtabs seg" id="dv-tabs">${[["build", "🛠 Strategy builder"], ["chain", "⛓ Option chain"], ["hedge", "🛡 Hedging"], ["market", "📈 Market & patterns"], ["pos", "📝 Options paper trades"], ["learn", "📚 Greeks guide"]]
        .map(([k, n]) => `<button data-t="${k}" class="${tab === k ? "on" : ""}">${n}${k === "pos" && OP.positions.length ? ` (${OP.positions.length})` : ""}</button>`).join("")}</div>
      <div id="dv-body"></div><div style="height:70px"></div>`;
    el.querySelector("#dv-idx").onclick = e => { const b = e.target.closest("[data-i]"); if (b && b.dataset.i !== idx) { idx = b.dataset.i; expiry = null; legs = []; render(); } };
    el.querySelector("#dv-exp").onchange = e => { expiry = e.target.value; legs = legs.map(l => l.exp === chain.exp ? {...l, exp: expiry, ...quote(l.type, l.K, expiry)} : l); render(); };
    el.querySelector("#dv-tabs").onclick = e => { const b = e.target.closest("[data-t]"); if (b) { tab = b.dataset.t; render(); } };
    ({build: renderBuild, chain: renderChain, hedge: renderHedge, market: renderMarket, pos: renderPos, learn: renderLearn})[tab]();
  }

  /* ---------- builder ---------- */
  function stratCard(key, text) {
    const L = preset(key), a = analyse(L);
    return `<div class="sug"><h4>${esc(PNAME[key])}</h4><p>${text}</p>
      <div class="m"><span>Max profit <b class="up">${a.maxP === Infinity ? "Unlimited" : inr(a.maxP)}</b></span><span>Max loss <b class="down">${a.maxL === -Infinity ? "Unlimited" : inr(a.maxL)}</b></span>
      <span>POP <b>${f2(a.pop, 0)}%</b></span><span>${a.net >= 0 ? "Credit" : "Debit"} <b>${inr(Math.abs(a.net))}</b></span></div>
      <div class="meta" style="font-size:11.5px;margin:8px 0">${L.map(l => `${l.side > 0 ? "Buy" : "Sell"} ${l.lots > 1 ? l.lots + "× " : ""}${l.K} ${l.type}`).join(" · ")}</div>
      <button class="btn sm gold" data-load="${key}">Load in builder →</button></div>`;
  }
  function renderBuild() {
    const body = $$("#dv-body"), sg = suggestions();
    if (!legs.length) legs = preset(sg.list[0][0]);
    const a = analyse();
    body.innerHTML = `
      <div class="card"><h3>Today's hedged setups for ${esc(I().name)} · ${new Date(chain.exp + "T00:00:00").toLocaleDateString("en-IN", {day: "numeric", month: "short"})} expiry</h3>
        <div class="meta" style="margin-bottom:12px">${sg.why.join(" · ")}. Suggestions are rule-based (volatility, trend, patterns, days to expiry) — a starting point, not a recommendation.</div>
        <div class="mini" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr))">${sg.list.map(([k, t]) => stratCard(k, t)).join("")}</div></div>
      <div class="grid" style="grid-template-columns:minmax(0,1.5fr) minmax(330px,1fr);margin-top:14px" id="dv-bgrid">
        <div class="card">
          <div class="row" style="margin-bottom:10px"><h3 style="margin:0">Payoff</h3><span class="spacer"></span>
            <select id="dv-preset"><option value="">Load a strategy…</option>${PRESETS.map(([g, list]) => `<optgroup label="${g}">${list.map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</optgroup>`).join("")}</select>
            <input id="dv-lots" type="number" min="1" value="${legs[0] ? legs[0].lots : 1}" title="Lots" style="width:70px" class="inp"></div>
          <div id="dv-pay"></div>
          <div class="row" style="margin-top:8px;font-size:12.5px">
            <label class="chk">Days forward <input type="range" id="dv-days" min="0" max="${Math.max(1, Math.floor(daysTo(nearestExp() || chain.exp)))}" step="0.5" value="${whatDays}"> <b id="dv-daysv">${whatDays}</b></label>
            <label class="chk">IV change <input type="range" id="dv-iv" min="-10" max="10" step="0.5" value="${whatIV}"> <b id="dv-ivv">${whatIV > 0 ? "+" : ""}${whatIV}</b> pts</label>
            <span class="meta"><span style="color:#5aa9ff">━</span> today / what-if &nbsp;<span style="color:#ffd27a">━</span> at expiry</span></div>
        </div>
        <div>
          <div class="metric" id="dv-metrics"></div>
          <div class="card" style="margin-top:12px;padding:12px"><h3>Legs</h3><div style="overflow:auto"><table class="legs" style="width:100%"><thead><tr><th></th><th>Type</th><th>Strike</th><th>Expiry</th><th>Lots</th><th>Price</th><th></th></tr></thead><tbody id="dv-legs"></tbody></table></div>
            <div class="row" style="margin-top:8px"><button class="btn sm" id="dv-add">+ Add leg</button><button class="btn sm" id="dv-hedge" title="Buy wings for every uncovered short option">🛡 Hedge it</button><button class="btn sm" id="dv-clear">Clear</button><span class="spacer"></span><button class="btn sm gold" id="dv-paper">📝 Paper trade</button></div>
            <div class="hint" id="dv-note"></div></div>
        </div>
      </div>`;
    if (window.matchMedia("(max-width:1000px)").matches) body.querySelector("#dv-bgrid").style.gridTemplateColumns = "1fr";
    body.querySelectorAll("[data-load]").forEach(b => b.onclick = () => { legs = preset(b.dataset.load, {lots: +$$("#dv-lots").value || 1}); renderBuild(); body.querySelector("#dv-pay").scrollIntoView({behavior: "smooth", block: "center"}); });
    body.querySelector("#dv-preset").onchange = e => { if (e.target.value) { legs = preset(e.target.value, {lots: +$$("#dv-lots").value || 1}); renderBuild(); } };
    body.querySelector("#dv-lots").onchange = e => { const n = Math.max(1, +e.target.value || 1), base = Math.min(...legs.map(l => l.lots)); legs.forEach(l => l.lots = Math.round(l.lots / base * n)); refresh(); };
    body.querySelector("#dv-days").oninput = e => { whatDays = +e.target.value; $$("#dv-daysv").textContent = whatDays; drawPayoff(); };
    body.querySelector("#dv-iv").oninput = e => { whatIV = +e.target.value; $$("#dv-ivv").textContent = (whatIV > 0 ? "+" : "") + whatIV; drawPayoff(); };
    body.querySelector("#dv-add").onclick = () => { legs.push(mkLeg(-1, "CE", chain.atm.K + stepOf() * 4)); refresh(); };
    body.querySelector("#dv-clear").onclick = () => { legs = []; refresh(); };
    body.querySelector("#dv-hedge").onclick = hedgeIt;
    body.querySelector("#dv-paper").onclick = paperTrade;
    refresh();
  }
  function refresh() { drawLegs(); drawMetrics(); drawPayoff(); }
  function drawLegs() {
    const tb = $$("#dv-legs"); if (!tb) return;
    const ex = expiriesList(), strikes = chain.rows.map(r => r.K);
    tb.innerHTML = legs.map((l, i) => `<tr data-i="${i}"><td><button class="bsb ${l.side > 0 ? "b" : "s"}" data-f="side">${l.side > 0 ? "BUY" : "SELL"}</button></td>
      <td><select data-f="type"><option ${l.type === "CE" ? "selected" : ""}>CE</option><option ${l.type === "PE" ? "selected" : ""}>PE</option></select></td>
      <td><select data-f="K">${[...new Set([...strikes, l.K])].sort((a, b) => a - b).map(k => `<option ${k === l.K ? "selected" : ""}>${k}</option>`).join("")}</select></td>
      <td><select data-f="exp">${ex.map(e => `<option value="${e}" ${e === l.exp ? "selected" : ""}>${e.slice(5)}</option>`).join("")}</select></td>
      <td><input data-f="lots" type="number" min="1" value="${l.lots}" style="width:56px"></td>
      <td><input data-f="price" type="number" step="0.05" value="${l.price}" style="width:78px"></td>
      <td><button class="x" data-f="del" style="width:28px;height:28px;font-size:13px">✕</button></td></tr>`).join("") || '<tr><td colspan="7" class="muted" style="padding:14px">No legs. Load a strategy, or click prices in the Option chain tab.</td></tr>';
    tb.querySelectorAll("tr[data-i]").forEach(tr => {
      const l = legs[+tr.dataset.i];
      tr.querySelector('[data-f="side"]').onclick = () => { l.side *= -1; refresh(); };
      tr.querySelector('[data-f="del"]').onclick = () => { legs.splice(+tr.dataset.i, 1); refresh(); };
      tr.querySelectorAll("select,input").forEach(inp => inp.onchange = () => {
        const f = inp.dataset.f;
        if (f === "lots") l.lots = Math.max(1, Math.floor(+inp.value || 1));
        else if (f === "price") l.price = Math.max(0, +inp.value || 0);
        else { l[f] = f === "K" ? +inp.value : inp.value; Object.assign(l, quote(l.type, l.K, l.exp)); }
        refresh();
      });
    });
  }
  function drawMetrics() {
    const m = $$("#dv-metrics"); if (!m) return;
    const a = analyse();
    if (!a) { m.innerHTML = '<div style="grid-column:1/-1" class="muted">Add legs to see max profit, max loss and Greeks.</div>'; $$("#dv-note").textContent = ""; return; }
    const rr = a.maxL === -Infinity || a.maxP === Infinity || !a.maxL ? null : a.maxP / Math.abs(a.maxL);
    m.innerHTML = `
      <div><div class="k">Max profit</div><div class="v up">${a.maxP === Infinity ? "Unlimited" : inr(a.maxP)}</div></div>
      <div><div class="k">Max loss</div><div class="v down">${a.maxL === -Infinity ? "Unlimited ⚠" : inr(a.maxL)}</div></div>
      <div><div class="k">Breakeven${a.be.length > 1 ? "s" : ""}</div><div class="v" style="font-size:14px">${a.be.map(x => f2(x, 0)).join(" · ") || "–"}</div></div>
      <div><div class="k">Prob. of profit</div><div class="v">${f2(a.pop, 0)}%</div></div>
      <div><div class="k">Net ${a.net >= 0 ? "credit" : "debit"}</div><div class="v ${a.net >= 0 ? "up" : ""}">${inr(Math.abs(a.net))}</div></div>
      <div><div class="k">Reward : risk</div><div class="v">${rr == null ? "–" : "1 : " + f2(1 / rr, 1)}</div></div>
      <div><div class="k">Theta / day</div><div class="v ${sc(a.greeks.theta)}">${inr(a.greeks.theta)}</div></div>
      <div><div class="k">Vega / 1% IV</div><div class="v ${sc(a.greeks.vega)}">${inr(a.greeks.vega)}</div></div>
      <div><div class="k">Delta</div><div class="v">${f2(a.greeks.delta, 1)}</div></div>
      <div><div class="k">Gamma</div><div class="v">${f2(a.greeks.gamma, 3)}</div></div>
      <div><div class="k">Capital at risk</div><div class="v" style="font-size:14px">${a.maxL === -Infinity ? "Broker SPAN margin" : inr(Math.abs(a.maxL))}</div></div>
      <div><div class="k">P&L now (at spot)</div><div class="v ${sc(a.now)}">${inr(a.now)}</div></div>`;
    const notes = [];
    if (a.unlimUp) notes.push("⚠ <b>Unlimited loss if the index rises</b> — uncovered short calls. Press <b>🛡 Hedge it</b> to buy call wings.");
    if (a.bigDown) notes.push("⚠ <b>Large loss if the index falls</b> — uncovered short puts (loss grows until the index reaches 0). Press <b>🛡 Hedge it</b>.");
    notes.push(`Delta ${f2(a.greeks.delta, 0)} ≈ ${inr(a.greeks.delta * chain.S * 0.01)} P&L per 1% move in ${idx}.${Math.abs(a.greeks.delta) > lotOf() * 0.3 ? ` To make it delta-neutral, ${a.greeks.delta > 0 ? "sell" : "buy"} about ${f2(Math.abs(a.greeks.delta) / lotOf(), 1)} lot(s) of ${idx} futures or shift the short strikes.` : ""}`);
    notes.push("Max profit/loss are at expiry for the nearest expiry; real margin is set by your broker (SPAN + exposure) — hedged positions usually need far less margin than naked ones.");
    $$("#dv-note").innerHTML = notes.join("<br>");
  }
  function drawPayoff() {
    const box = $$("#dv-pay"); if (!box) return;
    if (!legs.length) { box.innerHTML = '<div class="empty">No position</div>'; return; }
    const a = analyse(), S = chain.S, em = S * chain.atmIV * Math.sqrt(yearsTo(nearestExp()));
    const ks = legs.map(l => l.K), lo = Math.min(S - 2.6 * em, ...ks) - stepOf() * 2, hi = Math.max(S + 2.6 * em, ...ks) + stepOf() * 2;
    const W = 860, H = 340, pl = 70, pr = 16, pt = 16, pb = 34, n = 220;
    const xs = [...Array(n + 1)].map((_, i) => lo + (hi - lo) * i / n);
    const ye = xs.map(x => pnlAt(x, "expiry")), yn = xs.map(x => pnlAt(x, "now", whatDays, whatIV));
    let mx = Math.max(...ye, ...yn, 1), mn = Math.min(...ye, ...yn, -1); const pad = (mx - mn) * 0.08; mx += pad; mn -= pad;
    const X = x => pl + (x - lo) / (hi - lo) * (W - pl - pr), Y = y => pt + (mx - y) / (mx - mn) * (H - pt - pb);
    const path = ys => ys.map((y, i) => `${i ? "L" : "M"}${X(xs[i]).toFixed(1)},${Y(y).toFixed(1)}`).join("");
    const area = (sign) => { let d = ""; ye.forEach((y, i) => { const yy = sign > 0 ? Math.max(0, y) : Math.min(0, y); d += `${i ? "L" : "M"}${X(xs[i]).toFixed(1)},${Y(yy).toFixed(1)}`; }); return d + `L${X(hi)},${Y(0)}L${X(lo)},${Y(0)}Z`; };
    const ticksY = [mn, mn / 2, 0, mx / 2, mx].filter((v, i, arr) => arr.indexOf(v) === i);
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" id="dv-svg">
      <rect x="${X(S - em)}" y="${pt}" width="${X(S + em) - X(S - em)}" height="${H - pt - pb}" fill="#5aa9ff" opacity=".06"/>
      ${ticksY.map(v => `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v === 0 ? "#3a4556" : "#161e2a"}"/><text x="${pl - 6}" y="${Y(v) + 4}" font-size="10.5" fill="#8a97a8" text-anchor="end">${inr(v)}</text>`).join("")}
      <path d="${area(1)}" fill="#2fbf71" opacity=".14"/><path d="${area(-1)}" fill="#f0564a" opacity=".14"/>
      <path d="${path(yn)}" fill="none" stroke="#5aa9ff" stroke-width="1.8" stroke-dasharray="5 4"/>
      <path d="${path(ye)}" fill="none" stroke="#ffd27a" stroke-width="2.4"/>
      <line x1="${X(S)}" x2="${X(S)}" y1="${pt}" y2="${H - pb}" stroke="#e8eef6" stroke-width="1" stroke-dasharray="2 3"/><text x="${X(S)}" y="${H - pb + 14}" font-size="11" fill="#e8eef6" text-anchor="middle">spot ${f2(S, 0)}</text>
      ${a.be.filter(b => b > lo && b < hi).map(b => `<circle cx="${X(b)}" cy="${Y(0)}" r="4" fill="#e8eef6"/><text x="${X(b)}" y="${Y(0) - 8}" font-size="10.5" fill="#c3cede" text-anchor="middle">${f2(b, 0)}</text>`).join("")}
      <text x="${X(S - em)}" y="${H - 6}" font-size="10" fill="#5aa9ff" text-anchor="middle">-1σ ${f2(S - em, 0)}</text><text x="${X(S + em)}" y="${H - 6}" font-size="10" fill="#5aa9ff" text-anchor="middle">+1σ ${f2(S + em, 0)}</text>
      <line id="dv-hl" x1="0" x2="0" y1="${pt}" y2="${H - pb}" stroke="#8a97a8" opacity="0"/>
    </svg><div id="dv-tip"></div>`;
    const svg = box.querySelector("svg"), tip = box.querySelector("#dv-tip"), hl = box.querySelector("#dv-hl");
    svg.addEventListener("mousemove", ev => {
      const rc = svg.getBoundingClientRect(), sx = (ev.clientX - rc.left) / rc.width * W; if (sx < pl || sx > W - pr) { tip.style.display = "none"; hl.setAttribute("opacity", 0); return; }
      const x = lo + (sx - pl) / (W - pl - pr) * (hi - lo), e1 = pnlAt(x, "expiry"), n1 = pnlAt(x, "now", whatDays, whatIV);
      hl.setAttribute("x1", sx); hl.setAttribute("x2", sx); hl.setAttribute("opacity", .6);
      tip.style.display = "block"; tip.style.left = Math.min(rc.width - 190, ev.clientX - rc.left + 12) + "px"; tip.style.top = "10px";
      tip.innerHTML = `${idx} at <b>${f2(x, 0)}</b> (${f2((x / S - 1) * 100, 1)}%)<br>At expiry: <b class="${sc(e1)}">${inr(e1)}</b><br>${whatDays ? "In " + whatDays + "d" : "Today"}${whatIV ? " IV" + (whatIV > 0 ? "+" : "") + whatIV : ""}: <b class="${sc(n1)}">${inr(n1)}</b>`;
    });
    svg.addEventListener("mouseleave", () => { tip.style.display = "none"; hl.setAttribute("opacity", 0); });
  }
  function hedgeIt() {
    if (!legs.length) return;
    const before = analyse(), W = roundK(Math.max(stepOf() * 2, chain.S * (idx === "NIFTY" ? 0.008 : 0.01)));
    const ne = nearestExp(), add = [];
    const net = t => legs.filter(l => l.type === t && l.exp === ne).reduce((a, l) => a + l.side * l.lots, 0);
    const nc = net("CE"), np = net("PE");
    if (nc < 0) { const k = Math.max(...legs.filter(l => l.type === "CE" && l.side < 0).map(l => l.K)); add.push(mkLeg(1, "CE", k + W, -nc, ne)); }
    if (np < 0) { const k = Math.min(...legs.filter(l => l.type === "PE" && l.side < 0).map(l => l.K)); add.push(mkLeg(1, "PE", k - W, -np, ne)); }
    if (!add.length) { toastD("Already hedged: every short option is covered by a long option."); return; }
    legs = legs.concat(add); const after = analyse();
    refresh();
    toastD(`Hedged: max loss ${before.maxL === -Infinity ? "Unlimited" : inr(before.maxL)} → ${inr(after.maxL)} · credit ${inr(before.net)} → ${inr(after.net)}`);
  }
  function toastD(m) { const t = document.createElement("div"); t.className = "toast"; t.innerHTML = m; document.body.appendChild(t); setTimeout(() => t.remove(), 4500); }

  /* ---------- chain ---------- */
  function renderChain() {
    const body = $$("#dv-body"), S = chain.S, maxOI = Math.max(1, ...chain.rows.flatMap(r => [r.CE ? r.CE.oi : 0, r.PE ? r.PE.oi : 0]));
    const near = chain.rows.filter(r => Math.abs(r.K / S - 1) <= (idx === "NIFTY" ? 0.05 : 0.06));
    const hasOI = chain.source === "nse";
    const td = (c, cls = "") => `<td class="${cls}">${c}</td>`;
    const side = (s, type, K, itm) => {
      const i = itm ? "itm" : "";
      if (!s) return td("–", "muted " + i).repeat(6);
      const oi = hasOI ? td(`${f2(s.oi / 1e3, 0)}k<span class="oib" style="width:${s.oi / maxOI * 50}px;background:${type === "CE" ? "#f0564a88" : "#2fbf7188"}"></span>`, i) : td("–", "muted " + i);
      const coi = hasOI ? td(`${f2(s.coi / 1e3, 1)}k`, sc(s.coi) + " " + i) : td("–", "muted " + i);
      const px = td(`<span class="pb" data-add="${type}:${K}" title="Click to sell, shift-click to buy">${f2(s.mid)}</span>`, i);
      const cells = [oi, coi, td(f2(s.iv * 100, 1), i), td(f2(s.g.delta, 2), i), td(f2(s.g.theta, 1), i), px];
      return (type === "CE" ? cells : cells.reverse()).join("");
    };
    body.innerHTML = `<div class="card">
      <div class="row" style="margin-bottom:10px"><h3 style="margin:0">Option chain · ${esc(I().name)} · ${chain.exp}</h3><span class="spacer"></span>
        ${hasOI ? `<span class="meta">Resistance (max call OI): <b class="down">${chain.res || "–"}</b> · Support (max put OI): <b class="up">${chain.sup || "–"}</b> · Max pain <b>${chain.maxPain || "–"}</b> · PCR <b>${chain.pcr == null ? "–" : f2(chain.pcr)}</b></span>` : '<span class="meta">Open interest needs the live NSE chain; prices and Greeks below are modelled from India VIX.</span>'}</div>
      <div style="max-height:620px;overflow:auto"><table class="ch-tbl" style="width:100%"><thead><tr>
        <th>Call OI</th><th>Chg OI</th><th>IV</th><th>Δ</th><th>Θ/day</th><th>Call price</th><th style="text-align:center">Strike</th><th>Put price</th><th>Θ/day</th><th>Δ</th><th>IV</th><th>Chg OI</th><th>Put OI</th></tr></thead><tbody>
        ${near.map(r => `<tr class="${r.K === chain.atm.K ? "atm" : ""}">${side(r.CE, "CE", r.K, r.K < S)}<td class="k">${r.K}</td>${side(r.PE, "PE", r.K, r.K > S)}</tr>`).join("")}
      </tbody></table></div>
      <div class="note">Click a price to add a <b>sell</b> leg to the Strategy builder (shift-click to <b>buy</b>). Greeks are per unit (×${lotOf()} per lot). Shaded = in the money. IV ${chain.source === "nse" ? "from NSE" : "modelled with put skew"}; Θ is the price decay per calendar day.</div></div>`;
    body.onclick = e => { const p = e.target.closest("[data-add]"); if (!p) return; const [t, K] = p.dataset.add.split(":"); legs.push(mkLeg(e.shiftKey ? 1 : -1, t, +K)); toastD(`${e.shiftKey ? "Buy" : "Sell"} ${K} ${t} added — ${legs.length} leg(s) in the builder`); };
  }

  /* ---------- hedging ---------- */
  function portfolioValue() {
    try { const x = JSON.parse(localStorage.getItem("nseRadar.trading.v1")); if (x && x.positions && x.positions.length) return Math.round(x.positions.reduce((a, p) => { const s = (DATA.stocks || []).find(z => z.symbol === p.sym); return a + p.qty * (s ? s.close : p.entry); }, 0)); } catch (e) {}
    return 1000000;
  }
  function renderHedge() {
    const body = $$("#dv-body"), ex = expiriesList(), monthly = ex.filter((e, i) => i === ex.length - 1 || new Date(e).getUTCMonth() !== new Date(ex[i + 1]).getUTCMonth());
    body.innerHTML = `<div class="grid g2">
      <div class="card"><h3>🛡 Hedge a stock portfolio with ${idx} puts</h3>
        <div class="fg">
          <div class="fld"><label>Portfolio value ₹</label><input id="hg-v" type="number" step="10000" value="${portfolioValue()}"></div>
          <div class="fld"><label>Portfolio beta vs ${idx}</label><input id="hg-b" type="number" step="0.05" value="1"></div>
          <div class="fld"><label>Protection starts (% below spot)</label><select id="hg-o">${[0, 2, 3, 5, 8, 10].map(x => `<option value="${x}" ${x === 5 ? "selected" : ""}>${x}% OTM</option>`).join("")}</select></div>
          <div class="fld"><label>Expiry</label><select id="hg-e">${ex.map(e => `<option value="${e}" ${e === (monthly[0] || ex[0]) ? "selected" : ""}>${e} · ${f2(daysTo(e), 0)}d</option>`).join("")}</select></div>
          <div class="fld full"><label class="chk" style="font-size:12.5px"><input type="checkbox" id="hg-c"> Make it a <b>collar</b>: also sell a call to pay for the puts</label></div>
          <div class="fld"><label>Collar call (% above spot)</label><select id="hg-cc">${[3, 5, 8, 10].map(x => `<option value="${x}" ${x === 5 ? "selected" : ""}>${x}% OTM</option>`).join("")}</select></div>
        </div><div id="hg-out" style="margin-top:12px"></div>
        <div class="note">Default portfolio value = your open paper positions (or ₹10 lakh). Beta 1 means the portfolio moves like the index; small/mid-cap portfolios are often 1.1–1.4.</div></div>
      <div class="card guide"><h3>Hedging playbook for option sellers</h3>
        <h4>1. Never sell naked — buy wings</h4><p>Turn a short straddle into an iron fly and a short strangle into an iron condor. The wings cost a little premium but cap the loss and cut broker margin sharply. Use <b>🛡 Hedge it</b> in the builder.</p>
        <h4>2. Size by max loss, not by margin</h4><p>Keep the max loss of one trade to 1–2% of capital. With defined-risk trades the builder shows that number exactly.</p>
        <h4>3. Adjust before it hurts</h4><p>If a short strike's delta goes above ~0.35, or the index touches it, roll the untested side closer (more credit) or roll the tested side out/away. Exit at 2× the credit received as a hard stop.</p>
        <h4>4. Watch delta, gamma and vega</h4><p>Keep net delta near zero for neutral trades; gamma explodes in the last 1–2 days before expiry, so close or hedge by then. Short-vega trades lose when VIX jumps — avoid selling into events (budget, RBI policy, elections, big results).</p>
        <h4>5. Take profits early</h4><p>Closing at 50–70% of max profit removes most of the tail risk for a small part of the reward.</p>
        <h4>6. Delta-neutral hedge</h4><p>Offset net delta with ${idx} futures (1 lot = ${lotOf()} delta) or by buying an option on the threatened side.</p>
      </div></div>`;
    const calc = () => {
      const V = +$$("#hg-v").value || 0, B = +$$("#hg-b").value || 1, otm = +$$("#hg-o").value, exp = $$("#hg-e").value, collar = $$("#hg-c").checked, cc = +$$("#hg-cc").value;
      const c = buildChain(exp), S = c.S, K = Math.round(S * (1 - otm / 100) / stepOf()) * stepOf(), Kc = Math.round(S * (1 + cc / 100) / stepOf()) * stepOf();
      const qp = quote("PE", K, exp), qc = quote("CE", Kc, exp), lots = Math.max(1, Math.ceil(V * B / (S * lotOf()))), units = lots * lotOf();
      const cost = qp.price * units - (collar ? qc.price * units : 0);
      const rows = [-20, -10, -5, 0, 5, 10].map(m => { const S2 = S * (1 + m / 100), port = V * B * m / 100, put = units * Math.max(0, K - S2), call = collar ? -units * Math.max(0, S2 - Kc) : 0, net = port + put + call - cost;
        return `<tr><td>${m > 0 ? "+" : ""}${m}%</td><td class="r num ${sc(port)}">${inr(port)}</td><td class="r num up">${inr(put + call)}</td><td class="r num down">${inr(-cost)}</td><td class="r num ${sc(net)}"><b>${inr(net)}</b></td><td class="r num">${f2(net / V * 100, 1)}%</td></tr>`; }).join("");
      $$("#hg-out").innerHTML = `<div class="metric"><div><div class="k">Buy</div><div class="v" style="font-size:15px">${lots} lot${lots > 1 ? "s" : ""} ${K} PE</div></div><div><div class="k">${collar ? "Sell" : "Put price"}</div><div class="v" style="font-size:15px">${collar ? lots + " × " + Kc + " CE" : "₹" + f2(qp.price)}</div></div>
        <div><div class="k">Net cost</div><div class="v ${cost > 0 ? "down" : "up"}">${inr(cost)}</div></div><div><div class="k">Cost % of portfolio</div><div class="v">${f2(cost / V * 100, 2)}%</div></div></div>
        <table class="ttbl" style="margin-top:10px"><thead><tr><th>${idx} move</th><th class="r">Portfolio</th><th class="r">Hedge payoff</th><th class="r">Cost</th><th class="r">Net</th><th class="r">Net %</th></tr></thead><tbody>${rows}</tbody></table>
        <div class="row" style="margin-top:10px"><button class="btn sm gold" id="hg-load">Load hedge in builder</button></div>`;
      $$("#hg-load").onclick = () => { legs = [{side: 1, type: "PE", K, lots, exp, ...qp}].concat(collar ? [{side: -1, type: "CE", K: Kc, lots, exp, ...qc}] : []); expiry = exp; tab = "build"; render(); };
    };
    body.querySelectorAll("#hg-v,#hg-b,#hg-o,#hg-e,#hg-c,#hg-cc").forEach(i => i.addEventListener("input", calc)); calc();
  }

  /* ---------- market & patterns ---------- */
  let mchart = null, vchart = null;
  function renderMarket() {
    const body = $$("#dv-body"), ix = I(), v = D.vix || {};
    const row = a => `<div class="ck"><span><b>${esc(a.name)}</b> <span class="muted">· ${esc(a.category)} · ${a.date}</span></span><span class="num">${a.win == null ? "–" : f2(a.win, 0) + "%"} · ${a.avgR == null ? "–" : (a.avgR > 0 ? "+" : "") + f2(a.avgR) + "R"} · ${a.n} trades</span></div>`;
    const top = [...ix.stats].filter(s => s.n >= 10).sort((a, b) => (b.avgR ?? -9) - (a.avgR ?? -9));
    body.innerHTML = `<div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(320px,1fr)" id="dv-mgrid">
      <div class="card"><h3>${esc(ix.name)} · daily · 50/200-day averages · pattern signals</h3><div id="dv-mc" style="height:420px;position:relative"></div></div>
      <div><div class="card"><h3>Active on ${esc(ix.name)} now</h3>${ix.active.map(row).join("") || '<div class="muted">No bullish pattern in the last 3 sessions.</div>'}
        ${ix.warnings.length ? `<h3 style="margin-top:14px;color:#ffb3ad">⚠ Bearish warnings</h3>${ix.warnings.map(row).join("")}` : ""}
        <div class="note">Win % / avg R = how that pattern did on ${esc(ix.name)} itself over ~15 years (bearish = short trades).</div></div>
        <div class="card" style="margin-top:12px"><h3>Index stats</h3><div class="stats" style="grid-template-columns:repeat(2,1fr)">
          ${stat("1 week", pct(ix.ret["1w"], 2))}${stat("1 month", pct(ix.ret["1m"], 2))}${stat("3 months", pct(ix.ret["3m"], 2))}${stat("1 year", pct(ix.ret["1y"], 2))}
          ${stat("52-week range", f2(ix.lo52, 0) + " – " + f2(ix.hi52, 0))}${stat("ATR (daily)", f2(ix.atr, 0) + " pts")}${stat("Realised vol 20d / 60d", f2(ix.hv20, 1) + "% / " + f2(ix.hv60, 1) + "%")}${stat("RSI (14)", f2(ix.rsi, 0))}</div></div></div></div>
      <div class="grid g2" style="margin-top:14px">
        <div class="card"><h3>India VIX · last 2 years</h3><div id="dv-vc" style="height:260px"></div>
          <div class="note">Now ${f2(v.last)} · 1-year range ${f2(v.min1y)}–${f2(v.max1y)} · median ${f2(v.med1y)} · 5-year average ${f2(v.avg5y)}. High VIX = expensive options (better for hedged selling); low VIX = cheap options (better for buying protection and debit spreads).</div></div>
        <div class="card"><h3>Best patterns on ${esc(ix.name)} (15 years, ≥10 trades)</h3><div style="max-height:300px;overflow:auto"><table class="ttbl"><thead><tr><th>Pattern</th><th class="r">Trades</th><th class="r">Win %</th><th class="r">Avg R</th></tr></thead><tbody>
          ${top.map(s => `<tr><td>${s.dir === "bear" ? '<span class="down">⚠</span> ' : ""}${esc(s.name)}</td><td class="r num">${s.n}</td><td class="r num">${f2(s.win, 0)}</td><td class="r num ${sc(s.avgR)}">${(s.avgR > 0 ? "+" : "") + f2(s.avgR)}</td></tr>`).join("") || '<tr><td colspan="4" class="muted">Not enough history</td></tr>'}</tbody></table></div></div></div>`;
    if (window.matchMedia("(max-width:1000px)").matches) body.querySelector("#dv-mgrid").style.gridTemplateColumns = "1fr";
    if (!window.LightweightCharts) return;
    mchart = LightweightCharts.createChart($$("#dv-mc"), {autoSize: true, layout: {background: {color: "#0f151f"}, textColor: "#8a97a8", fontFamily: "Inter"}, grid: {vertLines: {color: "#151d29"}, horzLines: {color: "#151d29"}}, rightPriceScale: {borderColor: "#1e2835"}, timeScale: {borderColor: "#1e2835"}});
    const cs = mchart.addCandlestickSeries({upColor: "#2fbf71", downColor: "#f0564a", borderVisible: false, wickUpColor: "#2fbf71", wickDownColor: "#f0564a"});
    cs.setData(ix.candles.map(k => ({time: k[0], open: k[1], high: k[2], low: k[3], close: k[4]})));
    const l50 = mchart.addLineSeries({color: "#f4b740", lineWidth: 2, priceLineVisible: false, lastValueVisible: false}), l200 = mchart.addLineSeries({color: "#a98bff", lineWidth: 2, priceLineVisible: false, lastValueVisible: false});
    l50.setData(ix.candles.map((k, i) => ({time: k[0], value: ix.sma50s[i]})).filter(x => x.value != null)); l200.setData(ix.candles.map((k, i) => ({time: k[0], value: ix.sma200s[i]})).filter(x => x.value != null));
    const dir = Object.fromEntries(ix.stats.map(s => [s.key, s.dir])), cat = Object.fromEntries(ix.stats.map(s => [s.key, s.category])), by = {};
    ix.markers.filter(m => ["Chart Pattern", "Base Breakout", "Divergence"].includes(cat[m.k])).forEach(m => (by[m.t] = by[m.t] || []).push(m));
    const last = Object.keys(by).sort().at(-1), mk = [];
    Object.keys(by).sort().forEach(t => { const bu = by[t].filter(m => dir[m.k] !== "bear"), be = by[t].filter(m => dir[m.k] === "bear");
      if (bu.length) mk.push({time: t, position: "belowBar", shape: "arrowUp", color: "#5aa9ff", text: t === last ? bu.map(m => m.name).join(" + ") : ""});
      if (be.length) mk.push({time: t, position: "aboveBar", shape: "arrowDown", color: "#f0564a", text: t === last ? be.map(m => m.name).join(" + ") : ""}); });
    cs.setMarkers(mk); mchart.timeScale().setVisibleLogicalRange({from: ix.candles.length - 220, to: ix.candles.length + 3});
    if (v.series) {
      vchart = LightweightCharts.createChart($$("#dv-vc"), {autoSize: true, layout: {background: {color: "#0f151f"}, textColor: "#8a97a8", fontFamily: "Inter"}, grid: {vertLines: {color: "#151d29"}, horzLines: {color: "#151d29"}}, rightPriceScale: {borderColor: "#1e2835"}, timeScale: {borderColor: "#1e2835"}});
      const as = vchart.addAreaSeries({lineColor: "#f4b740", topColor: "#f4b74044", bottomColor: "#f4b74005", lineWidth: 2});
      as.setData(v.series.map(([t, x]) => ({time: t, value: x}))); vchart.timeScale().fitContent();
    }
  }

  /* ---------- options paper trades ---------- */
  function legsNow(L, idxKey) {
    const saveIdx = idx, saveChain = chain; idx = idxKey; const out = L.map(l => { const c = buildChain(expiriesList().includes(l.exp) ? l.exp : expiriesList()[0]); const row = c.rows.find(r => r.K === l.K);
      const expired = Date.now() > Date.parse(l.exp + "T10:00:00Z");
      const px = expired ? (l.type === "CE" ? Math.max(0, c.S - l.K) : Math.max(0, l.K - c.S)) : row && row[l.type] ? row[l.type].mid : bs(c.S, l.K, yearsTo(l.exp), l.iv, l.type).price;
      return {...l, now: px, S: c.S}; }); idx = saveIdx; chain = saveChain; return out;
  }
  function paperTrade() {
    if (!legs.length) { toastD("Build a strategy first"); return; }
    const a = analyse();
    OP.positions.push({id: Math.random().toString(36).slice(2, 9), idx, name: legsName(), opened: new Date(Date.now() + 19800000).toISOString().slice(0, 10), spot: chain.S, lot: lotOf(),
                       legs: legs.map(l => ({...l})), maxP: isFinite(a.maxP) ? a.maxP : null, maxL: isFinite(a.maxL) ? a.maxL : null, credit: a.net});
    saveOP(); toastD("Options paper trade opened — see the <b>📝 Options paper trades</b> tab"); tab = "pos"; render();
  }
  function legsName() {
    const key = Object.keys(PNAME).find(k => { try { const p = preset(k, {lots: legs[0].lots}); return p.length === legs.length && p.every((l, i) => l.type === legs[i].type && l.side === legs[i].side && l.K === legs[i].K); } catch (e) { return false; } });
    return `${idx} ${key ? PNAME[key] : "custom " + legs.length + "-leg"} (${legs.map(l => (l.side > 0 ? "+" : "-") + l.K + l.type).join(" ")})`;
  }
  function renderPos() {
    const body = $$("#dv-body");
    const rows = OP.positions.map(p => { const L = legsNow(p.legs, p.idx), pnl = L.reduce((a, l) => a + l.side * l.lots * p.lot * (l.now - l.price), 0);
      const prog = p.maxL && p.maxP ? Math.max(0, Math.min(100, (pnl - p.maxL) / (p.maxP - p.maxL) * 100)) : 50;
      return `<tr><td><b>${esc(p.name)}</b><div class="meta" style="font-size:11px">opened ${p.opened} · spot then ${f2(p.spot, 0)} · now ${f2(L[0] ? L[0].S : 0, 0)}</div></td>
        <td class="r num ${p.credit >= 0 ? "up" : ""}">${inr(p.credit)}</td><td class="r num ${sc(pnl)}"><b>${inr(pnl)}</b></td>
        <td style="min-width:150px"><div class="prog"><i style="left:${prog}%"></i></div><div class="meta" style="font-size:11px;display:flex;justify-content:space-between"><span>${p.maxL == null ? "unlimited" : inr(p.maxL)}</span><span>${p.maxP == null ? "unlimited" : inr(p.maxP)}</span></div></td>
        <td class="r"><button class="btn sm" data-view="${p.id}">Open in builder</button> <button class="btn sm red" data-exit="${p.id}" data-pnl="${pnl.toFixed(2)}">Exit</button></td></tr>`; }).join("");
    body.innerHTML = `<div class="card"><h3>Options paper positions (${OP.positions.length})</h3>${OP.positions.length ? `<div style="overflow:auto"><table class="ttbl"><thead><tr><th>Strategy</th><th class="r">Credit / debit</th><th class="r">P&L now</th><th>Max loss → max profit</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="about">No options paper trades. Build a strategy and press <b>📝 Paper trade</b>.</div>'}
      <div class="note">P&L uses the latest ${D.chains[idx] ? "NSE" : "modelled"} prices (mid of bid/ask when available), refreshed every ~15 minutes in market hours. Expired legs settle at intrinsic value. On exit the trade goes to your <a href="#journal">Journal</a>.</div></div>`;
    body.onclick = e => {
      const v = e.target.closest("[data-view]"); if (v) { const p = OP.positions.find(x => x.id === v.dataset.view); idx = p.idx; expiry = null; ensureChainFor(p); legs = p.legs.map(l => ({...l})); tab = "build"; render(); return; }
      const x = e.target.closest("[data-exit]"); if (!x) return;
      const p = OP.positions.find(z => z.id === x.dataset.exit), pnl = +x.dataset.pnl;
      OP.positions = OP.positions.filter(z => z.id !== p.id); saveOP();
      if (window.Trading && Trading.addJournal) Trading.addJournal({mode: "paper", sym: p.idx, name: p.name, side: "long", qty: 1, entry: 0, exit: 0, pnl, capital: p.maxL ? Math.abs(p.maxL) : null, riskAmt: p.maxL ? Math.abs(p.maxL) : null,
        entryDate: p.opened, exitDate: new Date(Date.now() + 19800000).toISOString().slice(0, 10), setup: p.name.replace(/ \(.*\)$/, ""), reason: "Manual", notes: "Options: " + p.legs.map(l => `${l.side > 0 ? "Buy" : "Sell"} ${l.lots}×${l.K}${l.type} ${l.exp} @${l.price}`).join(", ")});
      toastD(`Closed: ${inr(pnl)} · added to your Journal`); render();
    };
  }
  function ensureChainFor(p) { const ex = expiriesList(); expiry = ex.includes(p.legs[0].exp) ? p.legs[0].exp : ex[0]; chain = buildChain(expiry); }

  /* ---------- guide ---------- */
  function renderLearn() {
    $$("#dv-body").innerHTML = `<div class="grid g2"><div class="card guide"><h3>The Greeks, for option sellers</h3>
      <h4>Delta (Δ)</h4><p>How much the option price moves for a 1-point move in the index. A 0.16-delta short option is roughly a 16% chance of finishing in the money. Net delta of a position = directional exposure; ×${lotOf()} per lot.</p>
      <h4>Gamma (Γ)</h4><p>How fast delta changes. Short options are short gamma: losses accelerate when the index moves sharply, especially in the last days before expiry.</p>
      <h4>Theta (Θ)</h4><p>Daily time decay in ₹. Sellers earn theta every day the index stays inside their range; it speeds up near expiry.</p>
      <h4>Vega (ν)</h4><p>P&L for a 1-point change in implied volatility. Sellers are short vega — a VIX spike hurts even if the index does not move.</p>
      <h4>IV vs India VIX</h4><p>India VIX is the market's 30-day expected NIFTY volatility. ATM IV of a specific expiry can differ. Selling is more attractive when IV is above realised volatility.</p></div>
      <div class="card guide"><h3>How this page calculates</h3>
      <h4>Prices & Greeks</h4><p>Black-Scholes with r = ${R * 100}% and dividend yield ${Q * 100}%. With the NSE chain, IV comes from NSE (or is solved from the price); without it, IV = India VIX with a put skew${idx === "BANKNIFTY" ? ", scaled by BANKNIFTY/NIFTY realised volatility" : ""}.</p>
      <h4>Max profit / loss</h4><p>Evaluated at the nearest expiry from 0 to +40% of spot; later-expiry legs are valued with Black-Scholes. "Unlimited" = net short calls.</p>
      <h4>Probability of profit</h4><p>Risk-neutral lognormal distribution using ATM IV to the nearest expiry. It is an estimate; real moves have fatter tails.</p>
      <h4>Margin</h4><p>Not calculated — brokers use NSE SPAN + exposure margin. Hedged (defined-risk) positions typically need much less margin than naked ones.</p>
      <h4>Lots & expiries</h4><p>NIFTY lot 65, BANKNIFTY lot 30 (from Jan 2026). NIFTY weekly options expire on Tuesdays; NIFTY and BANKNIFTY monthly options on the last Tuesday (previous trading day if it is a holiday). Without the NSE chain, holiday shifts are not applied.</p></div></div>`;
  }

  /* ---------- wiring ---------- */
  let loaded = false, page = "screener";
  window.Deriv = {
    async show(pg) { page = pg; if (pg !== "deriv") return; if (!loaded) { loaded = await load(); } if (loaded) render(); },
    async reload() { if (!loaded) return; loaded = await load(); if (loaded && page === "deriv" && tab !== "build") render(); },
  };
  setInterval(() => window.Deriv.reload(), 5 * 60 * 1000);
  if ((location.hash || "").slice(1) === "deriv") window.Deriv.show("deriv");
})();
