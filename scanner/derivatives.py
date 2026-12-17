"""
Index derivatives data for the dashboard's Derivatives tab.

- NIFTY 50, NIFTY BANK and India VIX daily history (Yahoo Finance, ~15 years)
- every pattern from scan.py run on the two indices, with a 15-year backtest on the index itself
- realised volatility, returns, 52-week range
- NSE option chain (OI, change in OI, IV, prices) when NSE answers; NSE often blocks cloud
  servers, so the dashboard falls back to Black-Scholes prices from India VIX and says so.

Writes docs/data/deriv.json.   Run:  python scanner/derivatives.py
"""
from __future__ import annotations

import datetime as dt
import json
import math
import os
import sys
import time

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scan  # noqa: E402

OUT = os.path.join(scan.OUT_DIR, "deriv.json")
INDICES = {
    "NIFTY": {"yahoo": "^NSEI", "name": "NIFTY 50", "lot": 65, "step": 50},
    "BANKNIFTY": {"yahoo": "^NSEBANK", "name": "NIFTY BANK", "lot": 30, "step": 100},
}
VIX = "^INDIAVIX"
STRIKE_RANGE = 0.12   # keep strikes within ±12% of spot
MAX_EXPIRIES = 5


def r(x, d=2):
    return scan.r(x, d)


def history(ticker: str) -> pd.DataFrame | None:
    start = (dt.date.today() - dt.timedelta(days=int(scan.YEARS * 365.25) + 10)).isoformat()
    got = scan.download_batch([ticker], start=start)
    df = got.get(ticker)
    return df if df is not None and len(df) > 260 else None


def index_block(key: str, df: pd.DataFrame) -> dict:
    df = scan.add_indicators(df.copy())
    pats = scan.detect_all(df)
    stats = {k: scan.summarize(scan.backtest(df, s, short=k in scan.BEAR)) for k, s in pats.items()}
    last, prev = df.iloc[-1], df.iloc[-2]
    active, warnings = [], []
    for k, s in pats.items():
        rec = s.iloc[-scan.ACTIVE_BARS:]
        if rec.any():
            d = rec[rec].index[-1]
            name, cat, desc = scan.PATTERNS[k]
            item = {"key": k, "name": name, "category": cat, "desc": desc, "date": d.strftime("%Y-%m-%d"), **stats[k]}
            (warnings if k in scan.BEAR else active).append(item)
    logret = np.log(df["Close"]).diff()
    hv = lambda n: r(logret.iloc[-n:].std() * math.sqrt(252) * 100, 1)
    closes = df["Close"]
    ret = {}
    for k, bars in (("1d", 1), ("1w", 5), ("1m", 21), ("3m", 63), ("6m", 126), ("1y", 252), ("3y", 756), ("5y", 1260)):
        if len(closes) > bars:
            ret[k] = r((closes.iloc[-1] / closes.iloc[-1 - bars] - 1) * 100, 2)
    yr = df.iloc[-252:]
    tail = df.iloc[-scan.CHART_BARS:]
    markers = []
    for k, s in pats.items():
        for d in s.iloc[-scan.CHART_BARS:][lambda x: x].index:
            markers.append({"t": d.strftime("%Y-%m-%d"), "k": k, "name": scan.PATTERNS[k][0]})
    trend = ("Uptrend" if last["SMA50"] > last["SMA200"] and last["Close"] > last["SMA50"]
             else "Downtrend" if last["SMA50"] < last["SMA200"] and last["Close"] < last["SMA50"] else "Sideways")
    return {
        "name": INDICES[key]["name"], "lot": INDICES[key]["lot"], "step": INDICES[key]["step"],
        "date": df.index[-1].strftime("%Y-%m-%d"), "spot": r(last["Close"]), "prev": r(prev["Close"]),
        "chg": r((last["Close"] / prev["Close"] - 1) * 100), "rsi": r(last["RSI"], 1), "atr": r(last["ATR"]),
        "sma50": r(last["SMA50"]), "sma200": r(last["SMA200"]), "trend": trend,
        "hv20": hv(20), "hv60": hv(60), "hi52": r(yr["High"].max()), "lo52": r(yr["Low"].min()), "ret": ret,
        "active": sorted(active, key=lambda a: -(a["avgR"] or -9)), "warnings": sorted(warnings, key=lambda a: -(a["avgR"] or -9)),
        "stats": [{"key": k, "name": scan.PATTERNS[k][0], "category": scan.PATTERNS[k][1],
                   "dir": "bear" if k in scan.BEAR else "bull", **stats[k]} for k in scan.PATTERNS],
        "candles": [[d.strftime("%Y-%m-%d"), r(o), r(h), r(l), r(c)] for d, o, h, l, c in
                    zip(tail.index, tail.Open, tail.High, tail.Low, tail.Close)],
        "sma50s": [r(x) for x in tail["SMA50"]], "sma200s": [r(x) for x in tail["SMA200"]],
        "markers": sorted(markers, key=lambda m: m["t"]),
    }


def vix_block(df: pd.DataFrame) -> dict:
    c = df["Close"]
    y1 = c.iloc[-252:]
    last = float(c.iloc[-1])
    return {"date": df.index[-1].strftime("%Y-%m-%d"), "last": r(last), "chg": r((last / c.iloc[-2] - 1) * 100),
            "pct1y": r((y1 <= last).mean() * 100, 0), "min1y": r(y1.min()), "max1y": r(y1.max()), "med1y": r(y1.median()),
            "avg5y": r(c.iloc[-1260:].mean()),
            "series": [[d.strftime("%Y-%m-%d"), r(v)] for d, v in zip(df.index[-500:], c.iloc[-500:])]}


# ------------------------------------------------------------------ NSE option chain
def _nse_session():
    import requests
    s = requests.Session()
    s.headers.update({
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        "Accept": "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9",
        "Referer": "https://www.nseindia.com/option-chain",
    })
    s.get("https://www.nseindia.com/option-chain", timeout=15)
    return s


def _iso(d: str) -> str | None:
    for f in ("%d-%b-%Y", "%d-%B-%Y", "%Y-%m-%d"):
        try:
            return dt.datetime.strptime(d.strip(), f).date().isoformat()
        except (ValueError, AttributeError):
            pass
    return None


def _side(x: dict | None):
    if not x:
        return None
    g = lambda *ks: next((x[k] for k in ks if x.get(k) not in (None, "", "-")), None)
    vals = [g("lastPrice"), g("impliedVolatility"), g("openInterest"), g("changeinOpenInterest"),
            g("totalTradedVolume"), g("bidprice", "buyPrice1"), g("askPrice", "sellPrice1")]
    try:
        return [r(float(v), 2) if v is not None else None for v in vals]
    except (TypeError, ValueError):
        return None


def _parse(rows: list, underlying, stamp) -> dict | None:
    by = {}
    for x in rows:
        e = x.get("expiryDate") or x.get("expiryDates")
        e = _iso(e) if isinstance(e, str) else None
        if not e or "strikePrice" not in x:
            continue
        by.setdefault(e, []).append([float(x["strikePrice"]), _side(x.get("CE")), _side(x.get("PE"))])
    if not by or not underlying:
        return None
    ul = float(underlying)
    exps = []
    for e in sorted(by)[:MAX_EXPIRIES]:
        rows_ = sorted((row for row in by[e] if abs(row[0] / ul - 1) <= STRIKE_RANGE), key=lambda z: z[0])
        if rows_:
            exps.append({"date": e, "rows": rows_})
    return {"source": "nse", "time": stamp, "underlying": r(ul), "expiries": exps} if exps else None


def nse_chain(symbol: str) -> dict | None:
    try:
        s = _nse_session()
    except Exception as e:
        print(f"  NSE session failed: {e}", file=sys.stderr)
        return None
    try:   # classic endpoint
        resp = s.get(f"https://www.nseindia.com/api/option-chain-indices?symbol={symbol}", timeout=20)
        if resp.ok and resp.text.lstrip().startswith("{"):
            recs = resp.json().get("records") or {}
            got = _parse(recs.get("data") or [], recs.get("underlyingValue"), recs.get("timestamp"))
            if got:
                return got
    except Exception as e:
        print(f"  NSE classic chain failed: {e}", file=sys.stderr)
    try:   # newer per-expiry endpoint
        info = s.get(f"https://www.nseindia.com/api/option-chain-contract-info?symbol={symbol}", timeout=20).json()
        rows, ul, stamp = [], None, None
        for e in (info.get("expiryDates") or [])[:MAX_EXPIRIES]:
            resp = s.get(f"https://www.nseindia.com/api/option-chain-v3?type=Indices&symbol={symbol}&expiry={e}", timeout=20)
            recs = resp.json().get("records") or {}
            for x in recs.get("data") or []:
                x.setdefault("expiryDate", e)
                rows.append(x)
            ul, stamp = recs.get("underlyingValue") or ul, recs.get("timestamp") or stamp
            time.sleep(0.8)
        return _parse(rows, ul, stamp)
    except Exception as e:
        print(f"  NSE v3 chain failed: {e}", file=sys.stderr)
    return None


def main() -> None:
    os.makedirs(scan.OUT_DIR, exist_ok=True)
    now = dt.datetime.now(scan.IST)
    out = {"generated_at": now.isoformat(timespec="seconds"), "market_status": scan.market_status(now),
           "indices": {}, "chains": {}, "vix": None}
    for key, meta in INDICES.items():
        df = history(meta["yahoo"])
        if df is None:
            print(f"{key}: no data"); continue
        out["indices"][key] = index_block(key, df)
        print(f"{key}: spot {out['indices'][key]['spot']}, {len(out['indices'][key]['active'])} bullish / "
              f"{len(out['indices'][key]['warnings'])} bearish patterns active")
        chain = nse_chain(key)
        out["chains"][key] = chain
        print(f"  option chain: {'NSE ' + str(len(chain['expiries'])) + ' expiries' if chain else 'not available (model prices on dashboard)'}")
    vdf = history(VIX)
    if vdf is not None:
        out["vix"] = vix_block(vdf)
        print(f"India VIX {out['vix']['last']} ({out['vix']['pct1y']}th percentile of 1 year)")
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))


if __name__ == "__main__":
    main()
