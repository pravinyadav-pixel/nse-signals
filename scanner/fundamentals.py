"""
Fundamentals for the multibagger screen.

Pulls quarterly + annual statements from Yahoo Finance for each stock and
computes growth / balance-sheet / quality metrics. Results are cached in
cache/fundamentals.json; each run refreshes only the stalest stocks (results
change once a quarter), so a 2,000-stock universe is covered over a few days
without hammering Yahoo.

Run:  python scanner/fundamentals.py --max 700
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE_DIR = os.path.join(ROOT, "cache")
FUND_FILE = os.path.join(CACHE_DIR, "fundamentals.json")
UNIVERSE_FILE = os.path.join(CACHE_DIR, "universe.json")
STALE_DAYS = 7         # refresh stocks that have data about once a week
RETRY_DAYS = 1         # retry stocks whose last attempt failed (e.g. Yahoo rate limit) next day
PAUSE_S = 0.6          # pause per stock per worker, to stay under Yahoo's rate limit
STOP_AFTER_FAILS = 40  # consecutive failures => Yahoo is rate-limiting; stop, continue next run

# ------------------------------------------------------------ screen rules
# The "multibagger pass" needs EVERY rule below. Edit to taste.
RULES = {
    "sales_yoy": ("Sales growth YoY ≥ 20%", lambda m: _ge(m["sales_yoy"], 20)),
    "profit_yoy": ("Profit growth YoY ≥ 20%", lambda m: _ge(m["profit_yoy"], 20)),
    "sales_qoq": ("Sales growth QoQ > 0", lambda m: _gt(m["sales_qoq"], 0)),
    "profit_qoq": ("Profit growth QoQ > 0", lambda m: _gt(m["profit_qoq"], 0)),
    "de": ("Debt / Equity < 0.5", lambda m: m["de"] is not None and m["de"] < 0.5),
    "roe": ("ROE ≥ 15%", lambda m: _ge(m["roe"], 15)),
}
# Extra quality checks: add to the fundamental score, not required for "pass".
BONUS = {
    "roce": ("ROCE ≥ 15%", lambda m: _ge(m["roce"], 15)),
    "ocf": ("Operating cash flow positive", lambda m: m["ocf"] is not None and m["ocf"] > 0),
    "peg": ("PEG < 1.5", lambda m: m["peg"] is not None and 0 < m["peg"] < 1.5),
    "margin": ("Net margin improving YoY", lambda m: m["margin"] is not None and m["margin_prev"] is not None
               and m["margin"] > m["margin_prev"]),
}
WEIGHTS = {"sales_yoy": 18, "profit_yoy": 18, "sales_qoq": 10, "profit_qoq": 10, "de": 14, "roe": 10,
           "roce": 6, "ocf": 6, "peg": 4, "margin": 4}


def _ok(x):
    return x is not None and not (isinstance(x, float) and math.isnan(x))


def _ge(x, v):
    return _ok(x) and x >= v


def _gt(x, v):
    return _ok(x) and x > v


def _row(df: pd.DataFrame | None, names: list[str]) -> pd.Series | None:
    if df is None or df.empty:
        return None
    for n in names:
        if n in df.index:
            s = pd.to_numeric(df.loc[n], errors="coerce")
            s.index = pd.to_datetime(s.index)
            s = s.dropna().sort_index(ascending=False)  # newest first
            if len(s):
                return s
    return None


def _growth(cur, base):
    """% growth. None when the base is zero/negative (growth is meaningless)."""
    if not (_ok(cur) and _ok(base)) or base <= 0:
        return None
    return round((cur / base - 1) * 100, 1)


def _r(x, d=2):
    return round(float(x), d) if _ok(x) else None


REV = ["Total Revenue", "Operating Revenue"]
NI = ["Net Income", "Net Income Common Stockholders", "Net Income From Continuing Operation Net Minority Interest"]
EBIT = ["EBIT", "Operating Income"]
DEBT = ["Total Debt"]
EQ = ["Stockholders Equity", "Common Stock Equity", "Total Equity Gross Minority Interest"]
ASSETS = ["Total Assets"]
CUR_LIAB = ["Current Liabilities"]
OCF = ["Operating Cash Flow", "Cash Flow From Continuing Operating Activities"]


def compute_metrics(q_inc, a_inc, q_bs, a_bs, a_cf, mcap) -> dict:
    """Pure function: statements in Yahoo's layout (rows = items, cols = period dates)."""
    m = {k: None for k in ("sales_yoy", "profit_yoy", "sales_qoq", "profit_qoq", "de", "roe", "roce",
                           "ocf", "pe", "peg", "margin", "margin_prev", "mcap_cr", "sales_cr", "profit_cr",
                           "turnaround")}
    m["basis"] = None
    m["quarter"] = None
    qr, qn = _row(q_inc, REV), _row(q_inc, NI)
    ar, an = _row(a_inc, REV), _row(a_inc, NI)

    # Growth: latest quarter vs same quarter last year; fall back to annual if <5 quarters
    if qr is not None and len(qr) >= 2:
        m["quarter"] = qr.index[0].strftime("%b %Y")
        m["sales_qoq"] = _growth(qr.iloc[0], qr.iloc[1])
        m["sales_cr"] = _r(qr.iloc[0] / 1e7, 1)
    if qn is not None and len(qn) >= 2:
        m["profit_qoq"] = _growth(qn.iloc[0], qn.iloc[1])
        m["profit_cr"] = _r(qn.iloc[0] / 1e7, 1)

    def yoy(series_q, series_a):
        if series_q is not None and len(series_q) >= 5:
            same = series_q[(series_q.index <= series_q.index[0] - pd.Timedelta(days=330))
                            & (series_q.index >= series_q.index[0] - pd.Timedelta(days=400))]
            if len(same):
                return series_q.iloc[0], same.iloc[0], "quarter"
        if series_a is not None and len(series_a) >= 2:
            return series_a.iloc[0], series_a.iloc[1], "annual"
        return None, None, None

    cur, base, b1 = yoy(qr, ar)
    m["sales_yoy"] = _growth(cur, base)
    cur_p, base_p, b2 = yoy(qn, an)
    m["profit_yoy"] = _growth(cur_p, base_p)
    m["turnaround"] = bool(_ok(cur_p) and _ok(base_p) and base_p <= 0 < cur_p)
    m["basis"] = b1 or b2
    if _ok(cur) and _ok(base) and _ok(cur_p) and _ok(base_p) and cur and base:
        m["margin"], m["margin_prev"] = _r(cur_p / cur * 100, 1), _r(base_p / base * 100, 1)

    # Balance sheet: latest available (quarterly if Yahoo has it, else annual)
    debt = _row(q_bs, DEBT) if _row(q_bs, EQ) is not None else None
    eq = _row(q_bs, EQ)
    if eq is None:
        debt, eq = _row(a_bs, DEBT), _row(a_bs, EQ)
    if eq is not None and eq.iloc[0] > 0:
        m["de"] = _r((debt.iloc[0] if debt is not None else 0.0) / eq.iloc[0], 2)

    # ROE / ROCE on the latest financial year
    a_eq = _row(a_bs, EQ)
    if an is not None and a_eq is not None and a_eq.iloc[0] > 0:
        avg_eq = a_eq.iloc[:2].mean()
        m["roe"] = _r(an.iloc[0] / avg_eq * 100, 1)
    ebit, assets, cl = _row(a_inc, EBIT), _row(a_bs, ASSETS), _row(a_bs, CUR_LIAB)
    if ebit is not None and assets is not None and cl is not None:
        ce = assets.iloc[0] - cl.iloc[0]
        if ce > 0:
            m["roce"] = _r(ebit.iloc[0] / ce * 100, 1)
    ocf = _row(a_cf, OCF)
    if ocf is not None:
        m["ocf"] = _r(ocf.iloc[0] / 1e7, 1)

    # Valuation
    if _ok(mcap) and mcap > 0:
        m["mcap_cr"] = _r(mcap / 1e7, 0)
        ttm = qn.iloc[:4].sum() if qn is not None and len(qn) >= 4 else (an.iloc[0] if an is not None else None)
        if _ok(ttm) and ttm > 0:
            m["pe"] = _r(mcap / ttm, 1)
            if _ok(m["profit_yoy"]) and m["profit_yoy"] > 0:
                m["peg"] = _r(m["pe"] / m["profit_yoy"], 2)
    return m


def evaluate(m: dict) -> dict:
    checks = {k: bool(f(m)) for k, (_, f) in {**RULES, **BONUS}.items()}
    score = sum(WEIGHTS[k] for k, v in checks.items() if v)
    available = sum(1 for k in RULES if m.get(k) is not None)
    return {"checks": checks, "pass": all(checks[k] for k in RULES), "score": score,
            "complete": available == len(RULES)}


def fetch_one(ticker: str) -> dict | None:
    import yfinance as yf

    time.sleep(PAUSE_S)
    for attempt in range(2):
        try:
            t = yf.Ticker(ticker)
            q_inc = t.quarterly_income_stmt
            a_inc = t.income_stmt
            q_bs = t.quarterly_balance_sheet
            a_bs = t.balance_sheet
            a_cf = t.cashflow
            try:
                mcap = t.fast_info["marketCap"]
            except Exception:
                mcap = None
            if (q_inc is None or q_inc.empty) and (a_inc is None or a_inc.empty):
                return None
            m = compute_metrics(q_inc, a_inc, q_bs, a_bs, a_cf, mcap)
            return {**m, **evaluate(m), "fetched": dt.date.today().isoformat()}
        except Exception as e:
            print(f"  {ticker}: {e}", file=sys.stderr)
            time.sleep(3 * (attempt + 1))
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--max", type=int, default=int(os.environ.get("FUND_MAX", "700")),
                    help="max stocks to refresh this run (stalest first)")
    ap.add_argument("--workers", type=int, default=2)
    args = ap.parse_args()

    if not os.path.exists(UNIVERSE_FILE):
        print("No cache/universe.json yet - run scan.py once first.")
        return
    with open(UNIVERSE_FILE) as f:
        universe = list(json.load(f))
    cache = {}
    if os.path.exists(FUND_FILE):
        with open(FUND_FILE) as f:
            cache = json.load(f)

    today = dt.date.today()

    def has_data(t):
        return "checks" in cache.get(t, {})

    def age(t):
        e = cache.get(t, {})
        d = e.get("fetched") if has_data(t) else e.get("failed")   # no-data entries: last failed try
        return (today - dt.date.fromisoformat(d)).days if d else 10**6

    def due(t):
        return age(t) >= (STALE_DAYS if has_data(t) else RETRY_DAYS)

    # stocks with no data first, then the stalest
    todo = sorted((t for t in universe if due(t)), key=lambda t: (has_data(t), -age(t)))[:args.max]
    print(f"Fundamentals: {len(todo)} to refresh "
          f"({sum(map(has_data, universe))} of {len(universe)} have data)")

    done = ok = streak = 0
    stopped = False
    with ThreadPoolExecutor(args.workers) as ex:
        futs = {ex.submit(fetch_one, t): t for t in todo}
        for fut in as_completed(futs):
            t = futs[fut]
            res = None if stopped else fut.result()
            if stopped:
                continue
            if res:
                cache[t] = res
                ok += 1
                streak = 0
            else:  # retry tomorrow; keep any older good data
                cache.setdefault(t, {})["failed"] = today.isoformat()
                streak += 1
                if streak >= STOP_AFTER_FAILS:
                    print(f"  {streak} failures in a row - Yahoo is probably rate-limiting. "
                          f"Stopping; the rest will be fetched on the next run.")
                    stopped = True
                    for f_ in futs:
                        f_.cancel()
                    continue
            done += 1
            if done % 100 == 0:
                print(f"  {done}/{len(todo)} ({ok} ok)")
                with open(FUND_FILE, "w") as f:
                    json.dump(cache, f)
    os.makedirs(CACHE_DIR, exist_ok=True)
    with open(FUND_FILE, "w") as f:
        json.dump(cache, f)
    passed = sum(1 for v in cache.values() if v.get("pass"))
    print(f"Done. {ok} fetched this run; {sum(map(has_data, universe))} of {len(universe)} stocks "
          f"have fundamentals; {passed} pass the multibagger screen.")


if __name__ == "__main__":
    main()
