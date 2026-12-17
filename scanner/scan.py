"""
NSE Buy-Signal Scanner
----------------------
Reads ~15 years of daily OHLCV for every symbol in symbols.txt, detects
candlestick patterns, price-action setups and chart patterns, backtests every
pattern on that stock's own 15-year history, and scores today's signals by how
well that pattern has actually worked before.

Modes:  --mode full | eod | live | auto   (see README)
Universe: every NSE-listed equity (EQ/BE series) by default, or scanner/symbols.txt.

Outputs (read by docs/index.html):
  docs/data/signals.json          - summary + scored signals for every stock
  docs/data/charts/<SYMBOL>.json  - last ~2 years of candles, markers, stats

Run:  python scanner/scan.py
Educational tool only - not investment advice.
"""
from __future__ import annotations

import datetime as dt
import json
import math
import os
import sys
import time
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

# ---------------------------------------------------------------- settings
YEARS = 15            # history used for detection + backtest
HORIZON = 20          # trading days a backtested trade is held at most
STOP_ATR = 1.5        # stop = entry - 1.5 x ATR
TARGET_ATR = 3.0      # target = entry + 3 x ATR  (2R)
ACTIVE_BARS = 3       # a pattern counts as "active" if it fired in the last N sessions
MIN_SAMPLES = 8       # below this, use pooled (all-stock) stats instead of stock stats
PRIOR_N = 20          # stock stats are blended with pooled stats as if pooled had 20 trades
CHART_BARS = 500      # candles exported for the dashboard chart
PIVOT_K = 5           # bars on each side that confirm a swing high/low
DEDUPE_BARS = 5       # ignore repeat fires of the same pattern within N bars (backtest)

IST = ZoneInfo("Asia/Kolkata")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "docs", "data")
CHART_DIR = os.path.join(OUT_DIR, "charts")

PATTERNS = {
    # key: (label, category, short description)
    "hammer": ("Hammer", "Candlestick", "Long lower wick after a decline - buyers rejected lower prices"),
    "inv_hammer": ("Inverted Hammer", "Candlestick", "Long upper wick after a decline - early buying attempt"),
    "bull_engulf": ("Bullish Engulfing", "Candlestick", "Green body fully covers previous red body"),
    "piercing": ("Piercing Line", "Candlestick", "Opens below prior close, closes above midpoint of prior red body"),
    "morning_star": ("Morning Star", "Candlestick", "Red candle, small indecision candle, strong green candle"),
    "three_soldiers": ("Three White Soldiers", "Candlestick", "Three strong green candles with higher closes"),
    "bull_harami": ("Bullish Harami", "Candlestick", "Small green body inside a large red body"),
    "dragonfly": ("Dragonfly Doji", "Candlestick", "Open = close near the high with a long lower wick"),
    "tweezer_bottom": ("Tweezer Bottom", "Candlestick", "Two candles with matching lows, red then green"),
    "breakout_52w": ("52-Week High Breakout", "Price Action", "Close above the 52-week high on 1.5x volume"),
    "breakout_20d": ("20-Day Breakout", "Price Action", "Close above the 20-day high on 1.5x volume, above 50-SMA"),
    "ema_pullback": ("Pullback to 21-EMA", "Price Action", "Uptrend stock dips to the 21-EMA and closes green above it"),
    "support_bounce": ("Support Bounce", "Price Action", "Green close off the 60-day support zone with RSI < 45"),
    "inside_breakout": ("Inside-Bar Breakout", "Price Action", "Close above the high of an inside bar"),
    "golden_cross": ("Golden Cross", "Chart Pattern", "50-SMA crosses above 200-SMA"),
    "double_bottom": ("Double Bottom", "Chart Pattern", "Two similar swing lows, close breaks the neckline"),
    "asc_triangle": ("Ascending Triangle", "Chart Pattern", "Flat swing highs + rising swing lows, close breaks resistance"),
    "rsi_divergence": ("RSI Bullish Divergence", "Chart Pattern", "Price makes a lower low, RSI makes a higher low"),
}


# ---------------------------------------------------------------- data
NSE_EQUITY_LIST = "https://archives.nseindia.com/content/equities/EQUITY_L.csv"
CACHE_DIR = os.path.join(ROOT, "cache")
HIST_DIR = os.path.join(CACHE_DIR, "history")
STATS_FILE = os.path.join(CACHE_DIR, "stats.json")
UNIVERSE_FILE = os.path.join(CACHE_DIR, "universe.json")
BATCH = 80            # tickers per Yahoo request batch
LIVE_TAIL = 600       # bars re-analysed in live mode (enough for 200-SMA / 52-week high)
# Live mode refreshes only stocks whose 20-day avg traded value >= this (₹ crore).
# 0 = refresh every stock. Raise it (e.g. 1 or 5) if Yahoo starts rate-limiting.
LIVE_MIN_TURNOVER_CR = float(os.environ.get("LIVE_MIN_TURNOVER_CR", "0"))


def load_symbols(path: str) -> list[str]:
    with open(path, encoding="utf-8") as f:
        return [s.strip() for s in f if s.strip() and not s.lstrip().startswith("#")]


def load_universe(source: str) -> dict[str, str]:
    """ticker -> company name. source 'nse' = every NSE-listed equity (EQ/BE series),
    'file' = scanner/symbols.txt."""
    if source == "nse":
        try:
            import io
            import urllib.request
            req = urllib.request.Request(NSE_EQUITY_LIST, headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                              "(KHTML, like Gecko) Chrome/124.0 Safari/537.36",
                "Accept": "text/csv,*/*", "Referer": "https://www.nseindia.com/"})
            raw = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
            df = pd.read_csv(io.StringIO(raw))
            df.columns = [c.strip() for c in df.columns]
            df = df[df["SERIES"].astype(str).str.strip().isin(["EQ", "BE"])]
            u = {f"{str(s).strip()}.NS": str(n).strip() for s, n in zip(df["SYMBOL"], df["NAME OF COMPANY"])}
            if len(u) > 500:
                os.makedirs(CACHE_DIR, exist_ok=True)
                with open(UNIVERSE_FILE, "w") as f:
                    json.dump(u, f)
                print(f"Universe: {len(u)} NSE equities from NSE list")
                return u
        except Exception as e:
            print(f"NSE list download failed ({e}); trying cached list", file=sys.stderr)
        if os.path.exists(UNIVERSE_FILE):
            with open(UNIVERSE_FILE) as f:
                u = json.load(f)
            print(f"Universe: {len(u)} NSE equities from cache")
            return u
        print("No NSE list available, falling back to symbols.txt", file=sys.stderr)
    syms = load_symbols(os.path.join(ROOT, "scanner", "symbols.txt"))
    return {s: s.replace(".NS", "") for s in syms}


def _clean(df: pd.DataFrame) -> pd.DataFrame:
    df = df[["Open", "High", "Low", "Close", "Volume"]].dropna()
    df = df[df["High"] > 0]
    df.index = pd.to_datetime(df.index).tz_localize(None)
    return df[~df.index.duplicated(keep="last")].sort_index()


def download_batch(tickers: list[str], **kw) -> dict[str, pd.DataFrame]:
    """One Yahoo request batch. Returns only tickers that came back with data."""
    import yfinance as yf

    raw = None
    for attempt in range(3):
        try:
            raw = yf.download(tickers, interval="1d", auto_adjust=True, progress=False,
                              threads=True, group_by="ticker", **kw)
            break
        except Exception as e:
            print(f"  batch attempt {attempt + 1} failed: {e}", file=sys.stderr)
            time.sleep(5 * (attempt + 1))
    out = {}
    if raw is None or raw.empty:
        return out
    for t in tickers:
        try:
            df = raw[t] if isinstance(raw.columns, pd.MultiIndex) else raw
            df = _clean(df)
        except (KeyError, ValueError):
            continue
        if len(df):
            out[t] = df
    return out


def download_many(tickers: list[str], label: str, **kw) -> dict[str, pd.DataFrame]:
    out = {}
    for i in range(0, len(tickers), BATCH):
        chunk = tickers[i:i + BATCH]
        out.update(download_batch(chunk, **kw))
        print(f"  {label}: {min(i + BATCH, len(tickers))}/{len(tickers)} requested, {len(out)} ok")
        time.sleep(1.5)
    return out


def _hist_path(t: str) -> str:
    return os.path.join(HIST_DIR, "".join(ch if ch.isalnum() or ch in "-._" else f"_{ord(ch)}_" for ch in t) + ".pkl")


def update_history(tickers: list[str], full: bool, live: bool) -> dict[str, str]:
    """Bring the on-disk 15-year history up to date. Returns ticker -> pickle path.
    full: re-download everything. Otherwise: download the last 5 sessions and append,
    re-downloading in full any stock that is new or whose old prices changed
    (split / bonus / dividend adjustment)."""
    os.makedirs(HIST_DIR, exist_ok=True)
    start = (dt.date.today() - dt.timedelta(days=int(YEARS * 365.25) + 10)).isoformat()
    cutoff = pd.Timestamp(dt.date.today() - dt.timedelta(days=int(YEARS * 365.25) + 10))
    have = {t for t in tickers if os.path.exists(_hist_path(t))}
    need_full = list(tickers) if full else [t for t in tickers if t not in have]

    if not full:
        refresh = sorted(have)
        if live and LIVE_MIN_TURNOVER_CR > 0 and os.path.exists(STATS_FILE):
            with open(STATS_FILE) as f:
                to = json.load(f).get("turnover", {})
            refresh = [t for t in refresh if to.get(t, 0) >= LIVE_MIN_TURNOVER_CR]
        print(f"Recent update for {len(refresh)} stocks")
        recent = download_many(refresh, "recent", period="5d")
        for t, new in recent.items():
            old = pd.read_pickle(_hist_path(t))
            common = old.index.intersection(new.index[:-1])
            if len(common) and abs(old.loc[common[0], "Close"] / new.loc[common[0], "Close"] - 1) > 0.01:
                need_full.append(t)          # history was re-adjusted -> fetch it all again
                continue
            merged = pd.concat([old[old.index < new.index[0]], new])
            merged[merged.index >= cutoff].to_pickle(_hist_path(t))

    if need_full:
        print(f"Full 15-year download for {len(need_full)} stocks")
        for t, df in download_many(need_full, "full", start=start).items():
            df.to_pickle(_hist_path(t))

    return {t: _hist_path(t) for t in tickers if os.path.exists(_hist_path(t))}


def market_status(now: dt.datetime) -> str:
    if now.weekday() >= 5:
        return "closed"
    t = now.time()
    if dt.time(9, 15) <= t < dt.time(15, 30):
        return "open"
    return "pre-open" if t < dt.time(9, 15) else "closed"


# ---------------------------------------------------------------- indicators
def add_indicators(df: pd.DataFrame) -> pd.DataFrame:
    c = df["Close"]
    df["SMA20"] = c.rolling(20).mean()
    df["SMA50"] = c.rolling(50).mean()
    df["SMA200"] = c.rolling(200).mean()
    df["EMA21"] = c.ewm(span=21, adjust=False).mean()
    d = c.diff()
    up = d.clip(lower=0).ewm(alpha=1 / 14, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / 14, adjust=False).mean()
    df["RSI"] = 100 - 100 / (1 + up / dn.replace(0, np.nan))
    tr = pd.concat([df["High"] - df["Low"], (df["High"] - c.shift()).abs(),
                    (df["Low"] - c.shift()).abs()], axis=1).max(axis=1)
    df["ATR"] = tr.ewm(alpha=1 / 14, adjust=False).mean()
    df["VOL20"] = df["Volume"].rolling(20).mean()
    return df


# ---------------------------------------------------------------- patterns
def candle_patterns(df: pd.DataFrame) -> dict[str, pd.Series]:
    o, h, l, c = df["Open"], df["High"], df["Low"], df["Close"]
    o1, h1, l1, c1 = o.shift(1), h.shift(1), l.shift(1), c.shift(1)
    o2, c2 = o.shift(2), c.shift(2)
    body = (c - o).abs()
    rng = (h - l).replace(0, np.nan)
    upper = h - np.maximum(o, c)
    lower = np.minimum(o, c) - l
    body1, rng1 = body.shift(1), rng.shift(1)
    body2 = body.shift(2)
    green, red1, red2 = c > o, c1 < o1, c2 < o2
    # short-term decline into the candle (needed for reversal patterns)
    down = (c1 < c.shift(6)) & (c1 < df["SMA20"].shift(1))

    p = {}
    p["hammer"] = down & (lower >= 2 * body) & (upper <= 0.3 * rng) & (body >= 0.05 * rng)
    p["inv_hammer"] = down & (upper >= 2 * body) & (lower <= 0.3 * rng) & (body >= 0.05 * rng)
    p["bull_engulf"] = down & red1 & green & (o <= c1) & (c >= o1) & (body > body1)
    p["piercing"] = (down & red1 & green & (body1 > 0.5 * rng1) & (o < c1)
                     & (c > (o1 + c1) / 2) & (c < o1))
    p["morning_star"] = (down & red2 & (body2 > 0.5 * rng.shift(2)) & (body1 < 0.3 * body2)
                         & green & (c > (o2 + c2) / 2))
    g = c > o
    p["three_soldiers"] = (g & g.shift(1) & g.shift(2) & (c > c1) & (c1 > c2)
                           & (o > o1) & (o < c1) & (o1 > o2) & (o1 < c2)
                           & (body > 0.5 * rng) & (body1 > 0.5 * rng1)
                           & (body2 > 0.5 * rng.shift(2)) & (c.shift(3) < df["SMA20"].shift(3)))
    p["bull_harami"] = (down & red1 & (body1 > 0.5 * rng1) & green
                        & (o > c1) & (c < o1) & (body < 0.6 * body1))
    p["dragonfly"] = down & (body <= 0.1 * rng) & (upper <= 0.1 * rng) & (lower >= 0.6 * rng)
    p["tweezer_bottom"] = down & red1 & green & ((l - l1).abs() <= 0.002 * c)
    return p


def price_action(df: pd.DataFrame) -> dict[str, pd.Series]:
    o, h, l, c, v = df["Open"], df["High"], df["Low"], df["Close"], df["Volume"]
    vol_ok = v > 1.5 * df["VOL20"]
    p = {}
    p["breakout_52w"] = (c > h.rolling(252).max().shift(1)) & vol_ok
    p["breakout_20d"] = (c > h.rolling(20).max().shift(1)) & vol_ok & (c > df["SMA50"])
    p["ema_pullback"] = ((df["SMA50"] > df["SMA200"]) & (c > df["SMA50"])
                         & (l <= df["EMA21"] * 1.01) & (c > df["EMA21"]) & (c > o))
    support = l.shift(5).rolling(55).min()          # lows of bars 5..60 sessions ago
    p["support_bounce"] = ((l <= support * 1.02) & (c > support) & (c > o)
                           & (df["RSI"] < 45))
    inside1 = (h.shift(1) < h.shift(2)) & (l.shift(1) > l.shift(2))
    p["inside_breakout"] = inside1 & (c > h.shift(1)) & (c > df["SMA50"])
    return p


def confirmed_pivots(series: np.ndarray, k: int, kind: str) -> list[tuple[int, int]]:
    """(pivot_index, confirmation_index) pairs. A pivot is known only k bars
    later, so signals never peek into the future."""
    out = []
    n = len(series)
    for i in range(k, n - k):
        win = series[i - k:i + k + 1]
        if (kind == "low" and series[i] == win.min()) or (kind == "high" and series[i] == win.max()):
            if not out or out[-1][0] < i - 1:
                out.append((i, i + k))
    return out


def chart_patterns(df: pd.DataFrame) -> dict[str, pd.Series]:
    n = len(df)
    h, l, c, o = (df[x].to_numpy() for x in ("High", "Low", "Close", "Open"))
    rsi = df["RSI"].to_numpy()
    lows = confirmed_pivots(l, PIVOT_K, "low")
    highs = confirmed_pivots(h, PIVOT_K, "high")

    dbl = np.zeros(n, bool)
    tri = np.zeros(n, bool)
    div = np.zeros(n, bool)

    li = hi = 0
    known_lows: list[int] = []
    known_highs: list[int] = []
    for t in range(1, n):
        while li < len(lows) and lows[li][1] <= t:
            known_lows.append(lows[li][0]); li += 1
        while hi < len(highs) and highs[hi][1] <= t:
            known_highs.append(highs[hi][0]); hi += 1

        if len(known_lows) >= 2:
            a, b = known_lows[-2], known_lows[-1]
            # Double bottom: two lows within 3%, 10-120 bars apart, neckline break
            if 10 <= b - a <= 120 and t - b <= 40:
                L1, L2 = l[a], l[b]
                if abs(L2 - L1) / L1 <= 0.03:
                    neck = h[a:b + 1].max()
                    if neck >= 1.05 * min(L1, L2) and c[t] > neck >= c[t - 1]:
                        dbl[t] = True
            # RSI divergence, signalled on the bar that confirms the second low
            if t == b + PIVOT_K and 5 <= b - a <= 60 and l[b] < l[a] \
                    and not np.isnan(rsi[a]) and rsi[a] < 40 and rsi[b] > rsi[a] + 2 and c[t] > o[t]:
                div[t] = True

        # Ascending triangle: last 2+ swing highs within 2%, rising lows, break
        if len(known_highs) >= 2 and len(known_lows) >= 2:
            hs = [x for x in known_highs[-3:] if t - x <= 120]
            ls = [x for x in known_lows[-3:] if t - x <= 120]
            if len(hs) >= 2 and len(ls) >= 2:
                res = max(h[x] for x in hs)
                flat = (res - min(h[x] for x in hs)) / res <= 0.02
                rising = all(l[ls[i + 1]] > l[ls[i]] * 1.01 for i in range(len(ls) - 1))
                if flat and rising and c[t] > res >= c[t - 1]:
                    tri[t] = True

    idx = df.index
    s50, s200 = df["SMA50"], df["SMA200"]
    return {
        "golden_cross": (s50 > s200) & (s50.shift(1) <= s200.shift(1)),
        "double_bottom": pd.Series(dbl, idx),
        "asc_triangle": pd.Series(tri, idx),
        "rsi_divergence": pd.Series(div, idx),
    }


def detect_all(df: pd.DataFrame) -> dict[str, pd.Series]:
    p = {}
    p.update(candle_patterns(df))
    p.update(price_action(df))
    p.update(chart_patterns(df))
    return {k: v.fillna(False).astype(bool) for k, v in p.items()}


# ---------------------------------------------------------------- backtest
def backtest(df: pd.DataFrame, sig: pd.Series) -> list[float]:
    """R-multiple of each historical trade. Entry next day's open,
    stop 1.5 ATR, target 3 ATR (2R), else exit at close after HORIZON days.
    If stop and target are touched the same day, the stop is assumed."""
    o, h, l, c, atr = (df[x].to_numpy() for x in ("Open", "High", "Low", "Close", "ATR"))
    n = len(df)
    hits = np.flatnonzero(sig.to_numpy())
    res, last = [], -10**9
    for t in hits:
        if t - last < DEDUPE_BARS or t + HORIZON >= n or np.isnan(atr[t]) or t < 200:
            continue
        last = t
        entry, risk = o[t + 1], STOP_ATR * atr[t]
        stop, target = entry - risk, entry + TARGET_ATR * atr[t]
        r = None
        for j in range(t + 1, t + 1 + HORIZON):
            if l[j] <= stop:
                r = -1.0; break
            if h[j] >= target:
                r = TARGET_ATR / STOP_ATR; break
        if r is None:
            r = (c[t + HORIZON] - entry) / risk
        res.append(float(r))
    return res


def summarize(rs: list[float]) -> dict:
    if not rs:
        return {"n": 0, "win": None, "avgR": None}
    a = np.array(rs)
    return {"n": int(len(a)), "win": round(float((a > 0).mean() * 100), 1),
            "avgR": round(float(a.mean()), 2)}


# ---------------------------------------------------------------- scoring
def quality(stats: dict) -> float:
    """0-100: 50 = coin-flip with zero edge."""
    return max(0.0, min(100.0, 50 + (stats["win"] - 50) + stats["avgR"] * 40))


def score_stock(active: list[dict], last) -> tuple[int, str]:
    if not active:
        return 0, "NONE"
    qs = sorted((a["quality"] for a in active), reverse=True)
    s = qs[0] + min(10, 5 * (len(qs) - 1))       # confluence of patterns
    if last["Close"] > last["SMA200"]:
        s += 4
    if last["SMA50"] > last["SMA200"]:
        s += 4
    if last["Volume"] > 1.5 * last["VOL20"]:
        s += 4
    if last["RSI"] > 75:
        s -= 10   # stretched
    s = int(round(max(0, min(100, s))))
    # A label needs real historical edge in the best pattern, not just trend bonuses.
    if s >= 78 and qs[0] >= 65:
        label = "STRONG BUY"
    elif s >= 62 and qs[0] >= 55:
        label = "BUY"
    else:
        label = "WATCH"
    return s, label


def r(x, d=2):
    return None if x is None or (isinstance(x, float) and math.isnan(x)) else round(float(x), d)


# ---------------------------------------------------------------- main
def analyse_stock(t: str, df: pd.DataFrame, recompute: bool, cached: dict | None):
    """Returns (stats, r_lists or None, light record) for one stock."""
    if recompute:
        work = add_indicators(df.copy())
        pats = detect_all(work)
        rs = {k: backtest(work, s) for k, s in pats.items()}
        stats = {k: summarize(v) for k, v in rs.items()}
    else:  # live: only re-detect on the recent tail, reuse 15-year stats
        work = add_indicators(df.iloc[-LIVE_TAIL:].copy())
        pats = detect_all(work)
        rs = None
        stats = cached or {k: summarize([]) for k in PATTERNS}
    last, prev = work.iloc[-1], work.iloc[-2]
    fired = {}
    for k, s in pats.items():
        recent = s.iloc[-ACTIVE_BARS:]
        if recent.any():
            d = recent[recent].index[-1]
            fired[k] = (d.strftime("%Y-%m-%d"), d == work.index[-1])
    tail = work.iloc[-CHART_BARS:]
    markers = []
    for k, s in pats.items():
        for d in s.iloc[-CHART_BARS:][lambda x: x].index:
            markers.append({"t": d.strftime("%Y-%m-%d"), "k": k, "name": PATTERNS[k][0]})
    turnover = float((work["Close"] * work["Volume"]).iloc[-20:].mean() / 1e7)
    light = {
        "last": {c: float(last[c]) for c in ("Close", "SMA50", "SMA200", "RSI", "ATR", "Volume", "VOL20")},
        "prev_close": float(prev["Close"]), "date": work.index[-1].date(), "fired": fired,
        "years": round((df.index[-1] - df.index[0]).days / 365.25, 1), "turnover": turnover,
        "chart": {
            "candles": [[d.strftime("%Y-%m-%d"), r(o), r(h), r(l), r(c), int(v)]
                        for d, o, h, l, c, v in zip(tail.index, tail.Open, tail.High, tail.Low,
                                                    tail.Close, tail.Volume)],
            "sma50": [r(x) for x in tail["SMA50"]], "sma200": [r(x) for x in tail["SMA200"]],
            "markers": sorted(markers, key=lambda m: m["t"]),
        },
    }
    return stats, rs, light


def main() -> None:
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["auto", "full", "eod", "live", "rescore"], default="auto",
                    help="full = re-download 15y + backtest; eod = append new days + backtest; "
                         "live = append new days, re-detect only, reuse cached backtest; "
                         "rescore = no download, just re-score (e.g. after new fundamentals)")
    ap.add_argument("--universe", choices=["nse", "file"], default=os.environ.get("UNIVERSE", "nse"))
    args = ap.parse_args()

    now = dt.datetime.now(IST)
    status = market_status(now)
    mode = args.mode if args.mode != "auto" else ("live" if status == "open" else "eod")
    if mode in ("live", "rescore") and not os.path.exists(STATS_FILE):
        mode = "eod"   # no cached backtest yet
    print(f"Mode {mode} | market {status} | {now:%Y-%m-%d %H:%M} IST")

    universe = load_universe(args.universe)
    os.makedirs(CACHE_DIR, exist_ok=True)
    with open(UNIVERSE_FILE, "w") as f:      # fundamentals.py reads this
        json.dump(universe, f)
    if mode == "rescore":
        paths = {t: _hist_path(t) for t in universe if os.path.exists(_hist_path(t))}
    else:
        paths = update_history(list(universe), full=(mode == "full"), live=(mode == "live"))
    recompute = mode in ("full", "eod")
    cache = {}
    if not recompute:
        with open(STATS_FILE) as f:
            cache = json.load(f)

    os.makedirs(CHART_DIR, exist_ok=True)
    per_stats, lights, pooled, skipped = {}, {}, {k: [] for k in PATTERNS}, []
    t0 = time.time()
    for i, (t, p) in enumerate(paths.items(), 1):
        try:
            df = pd.read_pickle(p)
            if len(df) < 260:
                skipped.append(t); continue
            stats, rs, light = analyse_stock(t, df, recompute, cache.get("per_stock", {}).get(t))
        except Exception as e:
            print(f"  {t}: error {e}", file=sys.stderr); skipped.append(t); continue
        per_stats[t], lights[t] = stats, light
        if rs:
            for k, v in rs.items():
                pooled[k].extend(v)
        if i % 200 == 0:
            print(f"  analysed {i}/{len(paths)} ({time.time() - t0:.0f}s)")
    failed = sorted(set(universe) - set(paths))

    pooled_stats = {k: summarize(v) for k, v in pooled.items()} if recompute else cache["pooled"]
    if recompute:
        with open(STATS_FILE, "w") as f:
            json.dump({"date": now.date().isoformat(), "pooled": pooled_stats, "per_stock": per_stats,
                       "turnover": {t: round(l["turnover"], 2) for t, l in lights.items()}}, f)

    fund = {}
    fund_file = os.path.join(CACHE_DIR, "fundamentals.json")
    if os.path.exists(fund_file):
        with open(fund_file) as f:
            fund = json.load(f)
    from fundamentals import RULES, BONUS

    stocks_out = []
    for t, light in lights.items():
        stats, last = per_stats[t], light["last"]
        provisional = status == "open" and light["date"] == now.date()
        active = []
        for k, (fdate, today) in light["fired"].items():
            own, pool = stats.get(k, {"n": 0}), pooled_stats[k]
            if pool["n"] == 0:
                continue
            if own["n"] >= MIN_SAMPLES:
                w = own["n"] / (own["n"] + PRIOR_N)   # shrink small samples toward pooled
                use = {"n": own["n"], "win": round(w * own["win"] + (1 - w) * pool["win"], 1),
                       "avgR": round(w * own["avgR"] + (1 - w) * pool["avgR"], 2)}
                src = "stock"
            else:
                use, src = pool, "all stocks"
            label, cat, _ = PATTERNS[k]
            active.append({"key": k, "name": label, "category": cat, "date": fdate, "today": bool(today),
                           "n": use["n"], "win": use["win"], "avgR": use["avgR"], "source": src,
                           "quality": round(quality(use), 1)})
        active.sort(key=lambda a: -a["quality"])
        score, label = score_stock(active, last)
        sym = t.replace(".NS", "")
        stocks_out.append({
            "symbol": sym, "name": universe.get(t, sym), "ticker": t,
            "date": light["date"].isoformat(), "provisional": provisional,
            "close": r(last["Close"]), "chg": r((last["Close"] / light["prev_close"] - 1) * 100),
            "rsi": r(last["RSI"], 1), "volx": r(last["Volume"] / last["VOL20"], 2) if last["VOL20"] else None,
            "turnover": r(light["turnover"], 2),
            "above200": bool(last["Close"] > last["SMA200"]),
            "trend": ("Uptrend" if last["SMA50"] > last["SMA200"] and last["Close"] > last["SMA50"]
                      else "Downtrend" if last["SMA50"] < last["SMA200"] and last["Close"] < last["SMA50"]
                      else "Sideways"),
            "score": score, "label": label, "active": active,
            "stop": r(last["Close"] - STOP_ATR * last["ATR"]), "target": r(last["Close"] + TARGET_ATR * last["ATR"]),
            "years": light["years"],
        })
        fd = fund.get(t)
        if fd and "checks" in fd:
            stocks_out[-1]["fund"] = {k: fd.get(k) for k in (
                "sales_yoy", "profit_yoy", "sales_qoq", "profit_qoq", "de", "roe", "roce", "ocf", "pe",
                "peg", "mcap_cr", "sales_cr", "profit_cr", "quarter", "basis", "turnaround",
                "checks", "pass", "score", "complete", "fetched")}
        stocks_out[-1]["pick"] = bool(fd and fd.get("pass") and label in ("BUY", "STRONG BUY"))
        chart = {"symbol": sym, "provisional": provisional, **light["chart"],
                 "stats": [{"key": k, "name": PATTERNS[k][0], "category": PATTERNS[k][1],
                            **stats.get(k, {"n": 0, "win": None, "avgR": None})} for k in PATTERNS]}
        with open(os.path.join(CHART_DIR, f"{sym}.json"), "w") as f:
            json.dump(chart, f, separators=(",", ":"))

    stocks_out.sort(key=lambda s: (not s["pick"], -s["score"], s["symbol"]))
    out = {
        "generated_at": now.isoformat(timespec="seconds"), "market_status": status, "mode": mode,
        "stats_date": now.date().isoformat() if recompute else cache.get("date"),
        "settings": {"years": YEARS, "horizon": HORIZON, "stop_atr": STOP_ATR, "target_atr": TARGET_ATR,
                     "active_bars": ACTIVE_BARS, "min_samples": MIN_SAMPLES},
        "patterns": [{"key": k, "name": v[0], "category": v[1], "desc": v[2], **pooled_stats[k]}
                     for k, v in PATTERNS.items()],
        "fund_rules": [{"key": k, "label": v[0], "required": True} for k, v in RULES.items()]
                      + [{"key": k, "label": v[0], "required": False} for k, v in BONUS.items()],
        "fund_coverage": sum(1 for s in stocks_out if "fund" in s),
        "stocks": stocks_out,
        "universe": len(universe), "failed": failed[:300], "failed_count": len(failed),
        "skipped_short_history": len(skipped),
    }
    with open(os.path.join(OUT_DIR, "signals.json"), "w") as f:
        json.dump(out, f, separators=(",", ":"))
    n_sig = sum(s["label"] != "NONE" for s in stocks_out)
    print(f"Multibagger picks (fundamentals pass + buy signal): {sum(s['pick'] for s in stocks_out)}")
    print(f"Done: {len(stocks_out)}/{len(universe)} stocks analysed, {n_sig} with active signals, "
          f"{len(failed)} no data, {len(skipped)} too little history")


if __name__ == "__main__":
    main()
