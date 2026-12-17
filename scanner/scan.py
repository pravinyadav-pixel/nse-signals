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
    "marubozu": ("Bullish Marubozu", "Candlestick", "Big green candle with almost no wicks after a decline"),
    "three_inside_up": ("Three Inside Up", "Candlestick", "Bullish harami confirmed by a close above the first candle"),
    "kicker": ("Bullish Kicker", "Candlestick", "Red candle followed by a gap-up green candle opening above it"),
    "spinning_bull": ("Bullish Spinning Top", "Candlestick", "Small body with long wicks on both sides after a decline"),
    "abandoned_bull": ("Bullish Abandoned Baby", "Candlestick", "Red candle, gapped-down doji, gapped-up green candle"),
    "three_line_strike": ("Three Line Strike", "Candlestick", "Three falling red candles, then one green candle that wipes them out"),
    "morning_doji": ("Morning Doji Star", "Candlestick", "Red candle, doji, strong green candle"),
    "three_outside_up": ("Three Outside Up", "Candlestick", "Bullish engulfing confirmed by a higher close"),
    "hanging_man": ("Hanging Man", "Candlestick", "Hammer shape after a rise - selling pressure appearing"),
    "shooting_star": ("Shooting Star", "Candlestick", "Long upper wick after a rise - buyers rejected"),
    "gravestone": ("Gravestone Doji", "Candlestick", "Open = close at the low with a long upper wick after a rise"),
    "spinning_bear": ("Bearish Spinning Top", "Candlestick", "Small body with long wicks after a rise - indecision at the top"),
    "bear_kicker": ("Bearish Kicker", "Candlestick", "Green candle followed by a gap-down red candle"),
    "bear_engulf": ("Bearish Engulfing", "Candlestick", "Red body fully covers the previous green body"),
    "bear_harami": ("Bearish Harami", "Candlestick", "Small red body inside a large green body after a rise"),
    "dark_cloud": ("Dark Cloud Cover", "Candlestick", "Opens above prior close, closes below the middle of the prior green body"),
    "tweezer_top": ("Tweezer Top", "Candlestick", "Two candles with matching highs, green then red"),
    "abandoned_bear": ("Bearish Abandoned Baby", "Candlestick", "Green candle, gapped-up doji, gapped-down red candle"),
    "three_crows": ("Three Black Crows", "Candlestick", "Three strong red candles with lower closes after a rise"),
    "evening_star": ("Evening Star", "Candlestick", "Green candle, small indecision candle, strong red candle"),
    "evening_doji": ("Evening Doji Star", "Candlestick", "Green candle, doji, strong red candle"),
    "breakout_52w": ("52-Week High Breakout", "Price Action", "Close above the 52-week high on 1.5x volume"),
    "breakout_20d": ("20-Day Breakout", "Price Action", "Close above the 20-day high on 1.5x volume, above 50-SMA"),
    "ema_pullback": ("Pullback to 21-EMA", "Price Action", "Uptrend stock dips to the 21-EMA and closes green above it"),
    "support_bounce": ("Support Bounce", "Price Action", "Green close off the 60-day support zone with RSI < 45"),
    "inside_breakout": ("Inside-Bar Breakout", "Price Action", "Close above the high of an inside bar"),
    "golden_cross": ("Golden Cross", "Chart Pattern", "50-SMA crosses above 200-SMA"),
    "double_bottom": ("Double Bottom", "Chart Pattern", "Two similar swing lows, close breaks the neckline"),
    "asc_triangle": ("Ascending Triangle", "Chart Pattern", "Flat swing highs + rising swing lows, close breaks resistance"),
    "rsi_divergence": ("Regular Bullish Divergence", "Divergence", "Price makes a lower low, RSI makes a higher low"),
    "hidden_bull_div": ("Hidden Bullish Divergence", "Divergence", "Uptrend: price makes a higher low, RSI a lower low"),
    "bear_div": ("Regular Bearish Divergence", "Divergence", "Price makes a higher high, RSI a lower high"),
    "hidden_bear_div": ("Hidden Bearish Divergence", "Divergence", "Downtrend: price makes a lower high, RSI a higher high"),
    "channel_breakout": ("Channel Breakout", "Chart Pattern", "Parallel falling channel, close breaks above the upper line"),
    "wedge_cont": ("Wedge Continuation", "Chart Pattern", "Falling wedge inside an uptrend, close breaks the upper line"),
    "head_shoulders": ("Head & Shoulders", "Chart Pattern", "Three highs with the middle one highest; close breaks below the neckline"),
    "double_top": ("Double Top", "Chart Pattern", "Two highs at the same level; close breaks below the low between them"),
    "triple_top": ("Triple Top", "Chart Pattern", "Three highs at the same level; close breaks below the neckline"),
    "flat_base": ("Flat Base", "Base Breakout", "After a 20%+ rise, 5-13 weeks within 15%; breakout on volume"),
    "square_box": ("Square Box", "Base Breakout", "4-7 week box within 12% in an uptrend; breakout on volume"),
    "asc_base": ("Ascending Base", "Base Breakout", "Three 8-25% pullbacks, each low higher; breakout above the last high"),
    "high_tight_flag": ("High Tight Flag", "Base Breakout", "90%+ run in 8 weeks, 10-25% pullback, breakout"),
    "tight_closes": ("3 Tight Closes", "Base Breakout", "Three weekly closes within 1.5% in an uptrend (accumulation)"),
    "inv_hs": ("Inverse Head & Shoulders", "Chart Pattern", "Three lows with the middle one deepest; close breaks the neckline"),
    "cup_handle": ("Cup & Handle", "Chart Pattern", "U-shaped 12-45% base, shallow handle, close breaks the handle high"),
    "rounding_bottom": ("Rounding Bottom", "Chart Pattern", "Gradual U-shaped base, close back above the left rim"),
    "triple_bottom": ("Triple Bottom", "Chart Pattern", "Three lows at the same level, close breaks the neckline"),
    "bull_flag": ("Bull Flag", "Chart Pattern", "15%+ rally (pole), tight pullback (flag), breakout on volume"),
    "falling_wedge": ("Falling Wedge", "Chart Pattern", "Converging falling highs and lows, close breaks the upper line"),
    "sym_triangle": ("Symmetrical Triangle", "Chart Pattern", "Lower highs + higher lows, close breaks the upper line"),
    "trendline_break": ("Trendline Breakout", "Chart Pattern", "Three falling swing highs on one line, close breaks above it"),
    "range_breakout": ("Rectangle Breakout", "Chart Pattern", "40-day range within 12%, close above it on 1.5x volume"),
    "vcp": ("VCP (Volatility Contraction)", "Chart Pattern", "Three ever-shallower pullbacks in an uptrend, breakout on volume"),
}
# Bearish patterns: shown as warnings, backtested as short trades, and they lower the buy score
BEAR = {"hanging_man", "shooting_star", "gravestone", "spinning_bear", "bear_kicker", "bear_engulf", "bear_harami",
        "dark_cloud", "tweezer_top", "abandoned_bear", "three_crows", "evening_star", "evening_doji",
        "head_shoulders", "double_top", "triple_top", "bear_div", "hidden_bear_div"}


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
    avg_body = body.rolling(20).mean().shift(1)
    p["marubozu"] = down & green & (body >= 0.9 * rng) & (body > 1.5 * avg_body)
    # yesterday a bullish harami inside a big red candle from two days ago
    harami1 = red2 & (body2 > 0.5 * rng.shift(2)) & (c1 > o1) & (o1 > c2) & (c1 < o2) & (body1 < 0.6 * body2)
    p["three_inside_up"] = (down.shift(1).fillna(False).astype(bool)) & harami1 & green & (c > o2)
    p["kicker"] = red1 & (body1 > 0.5 * rng1) & green & (o > o1) & (body > 0.5 * rng) & (c1 < df["SMA20"].shift(1))

    # --- more bullish
    h2, l2 = h.shift(2), l.shift(2)
    spin = (body <= 0.3 * rng) & (upper >= 0.3 * rng) & (lower >= 0.3 * rng) & (body >= 0.03 * rng)
    doji1 = body1 <= 0.1 * rng1
    down1 = down.shift(1, fill_value=False).astype(bool)
    p["spinning_bull"] = down & spin
    p["abandoned_bull"] = down1 & red2 & (body2 > 0.5 * rng.shift(2)) & doji1 & (h1 < l2) & green & (l > h1)
    r3 = (c.shift(3) < o.shift(3)) & red2 & red1 & (c.shift(3) > c2) & (c2 > c1)
    p["three_line_strike"] = r3 & green & (o <= c1) & (c > o.shift(3))
    p["morning_doji"] = down & red2 & (body2 > 0.5 * rng.shift(2)) & doji1 & green & (c > (o2 + c2) / 2)
    engulf1 = red2 & (c1 > o1) & (o1 <= c2) & (c1 >= o2) & (body1 > body2)
    p["three_outside_up"] = down1 & engulf1 & green & (c > c1)

    # --- bearish (after a short-term rise)
    up = (c1 > c.shift(6)) & (c1 > df["SMA20"].shift(1))
    up1 = up.shift(1, fill_value=False).astype(bool)
    red, green1, green2 = c < o, c1 > o1, c2 > o2
    p["hanging_man"] = up & (lower >= 2 * body) & (upper <= 0.3 * rng) & (body >= 0.05 * rng)
    p["shooting_star"] = up & (upper >= 2 * body) & (lower <= 0.3 * rng) & (body >= 0.05 * rng)
    p["gravestone"] = up & (body <= 0.1 * rng) & (lower <= 0.1 * rng) & (upper >= 0.6 * rng)
    p["spinning_bear"] = up & spin
    p["bear_kicker"] = green1 & (body1 > 0.5 * rng1) & red & (o < o1) & (body > 0.5 * rng) & (c1 > df["SMA20"].shift(1))
    p["bear_engulf"] = up & green1 & red & (o >= c1) & (c <= o1) & (body > body1)
    p["bear_harami"] = up & green1 & (body1 > 0.5 * rng1) & red & (o < c1) & (c > o1) & (body < 0.6 * body1)
    p["dark_cloud"] = up & green1 & (body1 > 0.5 * rng1) & red & (o > c1) & (c < (o1 + c1) / 2) & (c > o1)
    p["tweezer_top"] = up & green1 & red & ((h - h1).abs() <= 0.002 * c)
    p["abandoned_bear"] = up1 & green2 & (body2 > 0.5 * rng.shift(2)) & doji1 & (l1 > h2) & red & (h < l1)
    rr = red & red1 & red2
    p["three_crows"] = (rr & (c < c1) & (c1 < c2) & (o < o1) & (o > c1) & (o1 < o2) & (o1 > c2)
                        & (body > 0.5 * rng) & (body1 > 0.5 * rng1) & (body2 > 0.5 * rng.shift(2))
                        & (c.shift(3) > df["SMA20"].shift(3)))
    p["evening_star"] = up & green2 & (body2 > 0.5 * rng.shift(2)) & (body1 < 0.3 * body2) & red & (c < (o2 + c2) / 2)
    p["evening_doji"] = up & green2 & (body2 > 0.5 * rng.shift(2)) & doji1 & red & (c < (o2 + c2) / 2)
    return p


def base_patterns(df: pd.DataFrame) -> dict[str, pd.Series]:
    """Bases from the trading cheat sheet (O'Neil / Minervini style), on daily bars."""
    h, l, c, v = df["High"], df["Low"], df["Close"], df["Volume"]
    vol_ok = v > 1.3 * df["VOL20"]
    uptrend = (c > df["SMA50"]) & (df["SMA50"] > df["SMA200"])
    flat = pd.Series(False, index=df.index)
    box = pd.Series(False, index=df.index)
    for w in (25, 40, 55, 65):              # 5-13 week flat base after a 20%+ advance
        top, bot = h.rolling(w).max().shift(1), l.rolling(w).min().shift(1)
        prior_low = l.shift(w + 1).rolling(60).min()
        flat |= ((top - bot) / top <= 0.15) & (top >= 1.2 * prior_low) & (c > top) & (c.shift(1) <= top) & vol_ok
    for w in (20, 28, 35):                  # 4-7 week square box inside an uptrend
        top, bot = h.rolling(w).max().shift(1), l.rolling(w).min().shift(1)
        box |= (((top - bot) / top <= 0.12) & ((top - bot) / top >= 0.05) & (c > top) & (c.shift(1) <= top)
                & vol_ok & (df["SMA50"] > df["SMA200"]))
    wk = pd.concat([c, c.shift(5), c.shift(10)], axis=1)
    tight = ((wk.max(axis=1) - wk.min(axis=1)) / wk.min(axis=1) <= 0.015) & uptrend & (c >= 0.9 * h.rolling(60).max())
    tight = tight.fillna(False).astype(bool)
    return {"flat_base": flat.fillna(False), "square_box": box.fillna(False),
            "tight_closes": tight & ~tight.shift(1, fill_value=False)}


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


def _line(i1: int, v1: float, i2: int, v2: float, t: int) -> float:
    return v1 + (v2 - v1) * (t - i1) / (i2 - i1)


def chart_patterns(df: pd.DataFrame) -> dict[str, pd.Series]:
    """Swing-based chart patterns. Pivots are used only once confirmed (PIVOT_K bars later),
    and every pattern fires on the first close that breaks out, so nothing peeks ahead."""
    n = len(df)
    h, l, c, o, v = (df[x].to_numpy() for x in ("High", "Low", "Close", "Open", "Volume"))
    rsi = df["RSI"].to_numpy()
    s50, s200 = df["SMA50"].to_numpy(), df["SMA200"].to_numpy()
    vol20 = df["VOL20"].to_numpy()
    lows = confirmed_pivots(l, PIVOT_K, "low")
    highs = confirmed_pivots(h, PIVOT_K, "high")
    # cheap gate: every breakout pattern needs a close above the last 5 bars' highs
    hi5 = pd.Series(h).rolling(5).max().shift(1).to_numpy()
    lo5 = pd.Series(l).rolling(5).min().shift(1).to_numpy()

    keys = ["double_bottom", "asc_triangle", "rsi_divergence", "inv_hs", "cup_handle", "rounding_bottom",
            "triple_bottom", "bull_flag", "falling_wedge", "sym_triangle", "trendline_break", "vcp",
            "hidden_bull_div", "bear_div", "hidden_bear_div", "channel_breakout", "wedge_cont",
            "head_shoulders", "double_top", "triple_top", "asc_base", "high_tight_flag"]
    out = {k: np.zeros(n, bool) for k in keys}

    li = hi = 0
    KL: list[int] = []   # confirmed pivot-low indices
    KH: list[int] = []   # confirmed pivot-high indices
    for t in range(1, n):
        while li < len(lows) and lows[li][1] <= t:
            KL.append(lows[li][0]); li += 1
        while hi < len(highs) and highs[hi][1] <= t:
            KH.append(highs[hi][0]); hi += 1

        # ---- RSI divergence: on the bar that confirms the second low
        if len(KL) >= 2:
            a, b = KL[-2], KL[-1]
            if t == b + PIVOT_K and 5 <= b - a <= 60 and l[b] < l[a] \
                    and not np.isnan(rsi[a]) and rsi[a] < 40 and rsi[b] > rsi[a] + 2 and c[t] > o[t]:
                out["rsi_divergence"][t] = True

            # hidden bullish: uptrend, higher low in price, lower low in RSI
            if t == b + PIVOT_K and 5 <= b - a <= 60 and l[b] > l[a] and not np.isnan(s200[t]) and c[t] > s200[t] \
                    and not np.isnan(rsi[a]) and rsi[b] < rsi[a] - 3 and c[t] > o[t]:
                out["hidden_bull_div"][t] = True
        if len(KH) >= 2:
            a, b = KH[-2], KH[-1]
            if t == b + PIVOT_K and 5 <= b - a <= 60 and not np.isnan(rsi[a]):
                if h[b] > h[a] and rsi[a] > 60 and rsi[b] < rsi[a] - 3 and c[t] < o[t]:
                    out["bear_div"][t] = True
                if h[b] < h[a] and not np.isnan(s200[t]) and c[t] < s200[t] and rsi[b] > rsi[a] + 3 and c[t] < o[t]:
                    out["hidden_bear_div"][t] = True

        # ---- bearish breakdowns (gate: close below the last 5 bars' lows)
        if c[t] < lo5[t]:
            def down_cross(level, level_prev=None):
                return c[t] < level and c[t - 1] >= (level if level_prev is None else level_prev)
            if len(KH) >= 2:
                a, b = KH[-2], KH[-1]
                if 10 <= b - a <= 120 and t - b <= 40 and abs(h[b] - h[a]) / h[a] <= 0.03:
                    neck = l[a:b + 1].min()
                    if neck <= 0.95 * max(h[a], h[b]) and down_cross(neck):
                        out["double_top"][t] = True
            if len(KH) >= 3:
                a, b, d = KH[-3], KH[-2], KH[-1]
                hv = [h[a], h[b], h[d]]
                if 20 <= d - a <= 250 and t - d <= 40 and (max(hv) - min(hv)) / max(hv) <= 0.04 and min(b - a, d - b) >= 5:
                    neck = l[a:d + 1].min()
                    if neck <= 0.94 * max(hv) and down_cross(neck):
                        out["triple_top"][t] = True
                ls_, hd, rs = h[a], h[b], h[d]
                if (5 <= b - a <= 80 and 5 <= d - b <= 80 and t - d <= 30 and hd > 1.03 * max(ls_, rs)
                        and abs(ls_ - rs) / max(ls_, rs) <= 0.06):
                    p1 = a + int(np.argmin(l[a:b + 1])); p2 = b + int(np.argmin(l[b:d + 1]))
                    if p2 > p1:
                        nt, np_ = _line(p1, l[p1], p2, l[p2], t), _line(p1, l[p1], p2, l[p2], t - 1)
                        if down_cross(nt, np_) and nt < 0.96 * hd:
                            out["head_shoulders"][t] = True

        if not (c[t] > hi5[t]):      # no breakout today -> skip the rest
            continue
        cross = lambda level, level_prev=None: c[t] > level and c[t - 1] <= (level if level_prev is None else level_prev)

        # ---- Double bottom
        if len(KL) >= 2:
            a, b = KL[-2], KL[-1]
            if 10 <= b - a <= 120 and t - b <= 40 and abs(l[b] - l[a]) / l[a] <= 0.03:
                neck = h[a:b + 1].max()
                if neck >= 1.05 * min(l[a], l[b]) and cross(neck):
                    out["double_bottom"][t] = True

        # ---- Triple bottom: three lows within 4%, neckline = highest high between them
        if len(KL) >= 3:
            a, b, d = KL[-3], KL[-2], KL[-1]
            lv = [l[a], l[b], l[d]]
            if 20 <= d - a <= 250 and t - d <= 40 and (max(lv) - min(lv)) / min(lv) <= 0.04 and min(b - a, d - b) >= 5:
                neck = h[a:d + 1].max()
                if neck >= 1.06 * min(lv) and cross(neck):
                    out["triple_bottom"][t] = True

        # ---- Inverse head & shoulders: L-shoulder, lower head, R-shoulder; break of the neckline
        if len(KL) >= 3:
            a, b, d = KL[-3], KL[-2], KL[-1]
            ls_, hd, rs = l[a], l[b], l[d]
            if (5 <= b - a <= 80 and 5 <= d - b <= 80 and t - d <= 30 and hd < 0.97 * min(ls_, rs)
                    and abs(ls_ - rs) / min(ls_, rs) <= 0.06):
                p1 = a + int(np.argmax(h[a:b + 1])); p2 = b + int(np.argmax(h[b:d + 1]))
                if p2 > p1:
                    neck_t, neck_p = _line(p1, h[p1], p2, h[p2], t), _line(p1, h[p1], p2, h[p2], t - 1)
                    if cross(neck_t, neck_p) and neck_t > 1.04 * hd:
                        out["inv_hs"][t] = True

        # ---- Ascending triangle: flat highs + rising lows
        hs3 = [x for x in KH[-3:] if t - x <= 120]
        ls3 = [x for x in KL[-3:] if t - x <= 120]
        if len(hs3) >= 2 and len(ls3) >= 2:
            res = max(h[x] for x in hs3)
            flat = (res - min(h[x] for x in hs3)) / res <= 0.02
            rising = all(l[ls3[i + 1]] > l[ls3[i]] * 1.01 for i in range(len(ls3) - 1))
            if flat and rising and cross(res):
                out["asc_triangle"][t] = True

        # ---- Wedge / symmetrical triangle / trendline (lines through the last two swing highs & lows)
        if len(KH) >= 2 and len(KL) >= 2:
            h1, h2, l1, l2 = KH[-2], KH[-1], KL[-2], KL[-1]
            if t - min(h1, l1) <= 150 and h2 - h1 >= 5 and l2 - l1 >= 5:
                up_t, up_p = _line(h1, h[h1], h2, h[h2], t), _line(h1, h[h1], h2, h[h2], t - 1)
                sh = (h[h2] - h[h1]) / h[h1] / (h2 - h1)       # % slope per bar
                sl = (l[l2] - l[l1]) / l[l1] / (l2 - l1)
                if cross(up_t, up_p) and t - h2 <= 40:
                    in_up = not np.isnan(s200[t]) and c[t] > s200[t]
                    if sh < 0 and sl < 0 and sh < sl * 1.2:
                        out["wedge_cont" if in_up else "falling_wedge"][t] = True   # both falling, highs faster
                    elif sh < -0.0005 and sl > 0.0005:
                        out["sym_triangle"][t] = True             # lower highs + higher lows
                    elif sh < -0.0003 and sl < -0.0003 and 0.7 <= sh / sl <= 1.4:
                        out["channel_breakout"][t] = True         # parallel falling channel
            # descending trendline across 3 swing highs (each lower), broken upward
            if len(KH) >= 3:
                a, b, d = KH[-3], KH[-2], KH[-1]
                if h[a] > h[b] > h[d] and h[a] > 1.08 * h[d] and 30 <= d - a <= 250 and t - d <= 40:
                    lt, lp = _line(a, h[a], d, h[d], t), _line(a, h[a], d, h[d], t - 1)
                    mid_ok = h[b] <= _line(a, h[a], d, h[d], b) * 1.02
                    if mid_ok and cross(lt, lp):
                        out["trendline_break"][t] = True

        # ---- Cup & handle and rounding bottom (cup without handle)
        if KH:
            for i1 in reversed(KH[-8:]):
                if t - i1 > 260:
                    break
                if t - i1 < 35:
                    continue
                rim = h[i1]
                seg = l[i1:t]
                bi = i1 + int(np.argmin(seg)); bottom = l[bi]
                depth = (rim - bottom) / rim
                if not (0.12 <= depth <= 0.45):
                    continue
                # U-shape: bottom in the middle 60% of the cup, not a V
                # prior uptrend: left rim at least 25% above the low of the 120 bars before it
                if i1 < 120 or rim < 1.25 * l[i1 - 120:i1].min():
                    continue
                later_rims = [x for x in KH[-6:] if bi < x < t and 0.95 * rim <= h[x] <= 1.05 * rim]
                if later_rims:   # cup + handle: right rim, then a shallow pullback, then break the handle high
                    i2 = later_rims[-1]
                    cup_len = i2 - i1
                    if 30 <= cup_len <= 250 and 0.2 <= (bi - i1) / cup_len <= 0.8 and 5 <= t - i2 <= 30:
                        handle_low = l[i2:t].min()
                        handle_high = h[i2:t].max()
                        if handle_low >= bottom + (h[i2] - bottom) * 2 / 3 and handle_low >= h[i2] * 0.88 \
                                and v[t] > vol20[t] \
                                and cross(handle_high, h[i2:t - 1].max() if t - 1 > i2 else handle_high):
                            out["cup_handle"][t] = True
                            break
                else:            # rounding bottom: first close back above the left rim
                    cup_len = t - i1
                    if 40 <= cup_len <= 250 and 0.25 <= (bi - i1) / cup_len <= 0.75 and cross(rim) and v[t] > vol20[t]:
                        # gradual: no single bar makes up more than a third of the recovery
                        if np.max(np.diff(c[bi:t + 1])) < (rim - bottom) / 3:
                            out["rounding_bottom"][t] = True
                            break

        # ---- Bull flag: >=15% pole in <=15 bars to a swing high, tight pullback, breakout
        if KH:
            i = KH[-1]
            if 4 <= t - i <= 20 and i >= 15:
                pole_low = l[i - 15:i].min()
                pole = h[i] - pole_low
                if pole / pole_low >= 0.15:
                    pull_low = l[i:t].min()
                    flag_hi = h[i:t].max()
                    if pull_low >= h[i] - 0.5 * pole and cross(flag_hi, h[i:t - 1].max() if t - 1 > i else flag_hi) \
                            and v[t] > vol20[t]:
                        out["bull_flag"][t] = True

        # ---- VCP: 3 successive pullbacks, each shallower, last < 10%, in an uptrend; break of last high
        if len(KH) >= 3 and not np.isnan(s200[t]) and c[t] > s50[t] > s200[t]:
            hs = KH[-3:]
            if t - hs[0] <= 130 and t - hs[-1] <= 25:
                depths = []
                for j, x in enumerate(hs):
                    end = hs[j + 1] if j + 1 < len(hs) else t
                    if end - x < 2:
                        depths = []; break
                    depths.append((h[x] - l[x:end].min()) / h[x])
                if len(depths) == 3 and depths[0] > depths[1] > depths[2] and depths[2] <= 0.10 and depths[0] <= 0.35 \
                        and cross(h[hs[-1]]) and v[t] > 1.2 * vol20[t]:
                    out["vcp"][t] = True

        # ---- Ascending base: three 8-25% pullbacks with higher lows, break above the last high
        if len(KH) >= 3:
            hs = KH[-3:]
            if 40 <= t - hs[0] <= 110 and t - hs[-1] <= 25:
                lows_ = []
                for j, x in enumerate(hs):
                    end = hs[j + 1] if j + 1 < len(hs) else t
                    lows_.append(l[x:end].min() if end > x else np.nan)
                depths = [(h[x] - lw) / h[x] for x, lw in zip(hs, lows_)]
                if all(0.08 <= d_ <= 0.25 for d_ in depths) and lows_[0] < lows_[1] < lows_[2] \
                        and h[hs[0]] < h[hs[1]] * 1.03 and cross(max(h[x] for x in hs)):
                    out["asc_base"][t] = True
        # ---- High tight flag: 90%+ in <= 40 bars into a swing high, 10-25% pullback, breakout
        if KH:
            i = KH[-1]
            if 8 <= t - i <= 30 and i >= 40 and h[i] >= 1.9 * l[i - 40:i].min():
                pb = l[i:t].min()
                if 0.75 * h[i] <= pb <= 0.92 * h[i] and cross(h[i:t].max(), h[i:t - 1].max() if t - 1 > i else h[i]):
                    out["high_tight_flag"][t] = True

    idx = df.index
    res = {k: pd.Series(a, idx) for k, a in out.items()}
    res["golden_cross"] = (df["SMA50"] > df["SMA200"]) & (df["SMA50"].shift(1) <= df["SMA200"].shift(1))
    # Rectangle / range breakout: 40-day range within 12%, close above it on 1.5x volume
    hh, ll = df["High"].rolling(40).max().shift(1), df["Low"].rolling(40).min().shift(1)
    res["range_breakout"] = ((hh - ll) / ll <= 0.12) & (df["Close"] > hh) & (df["Volume"] > 1.5 * df["VOL20"])
    return res


def detect_all(df: pd.DataFrame) -> dict[str, pd.Series]:
    p = {}
    p.update(candle_patterns(df))
    p.update(price_action(df))
    p.update(base_patterns(df))
    p.update(chart_patterns(df))
    return {k: v.fillna(False).astype(bool) for k, v in p.items()}


# ---------------------------------------------------------------- backtest
def backtest(df: pd.DataFrame, sig: pd.Series, short: bool = False) -> list[float]:
    """R-multiple of each historical trade. Entry next day's open,
    stop 1.5 ATR, target 3 ATR (2R), else exit at close after HORIZON days.
    If stop and target are touched the same day, the stop is assumed.
    short=True mirrors this for bearish patterns ("did the price fall?")."""
    o, h, l, c, atr = (df[x].to_numpy() for x in ("Open", "High", "Low", "Close", "ATR"))
    n = len(df)
    hits = np.flatnonzero(sig.to_numpy())
    res, last = [], -10**9
    for t in hits:
        if t - last < DEDUPE_BARS or t + HORIZON >= n or np.isnan(atr[t]) or t < 200:
            continue
        last = t
        entry, risk = o[t + 1], STOP_ATR * atr[t]
        sgn = -1 if short else 1
        stop, target = entry - sgn * risk, entry + sgn * TARGET_ATR * atr[t]
        r = None
        for j in range(t + 1, t + 1 + HORIZON):
            if (h[j] >= stop) if short else (l[j] <= stop):
                r = -1.0; break
            if (l[j] <= target) if short else (h[j] >= target):
                r = TARGET_ATR / STOP_ATR; break
        if r is None:
            r = sgn * (c[t + HORIZON] - entry) / risk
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


def score_stock(active: list[dict], last, warnings: list[dict] | None = None) -> tuple[int, str]:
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
    strong_warn = [w for w in (warnings or []) if w["quality"] >= 55]
    if strong_warn:
        s -= 8 + min(12, 4 * (len(strong_warn) - 1))   # a reliable bearish pattern is active too
    s = int(round(max(0, min(100, s))))
    # A label needs real historical edge in the best pattern, not just trend bonuses.
    if s >= 78 and qs[0] >= 65 and not strong_warn:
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
        rs = {k: backtest(work, s, short=k in BEAR) for k, s in pats.items()}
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
    closes = df["Close"]
    ret = {}
    for key, bars in (("1w", 5), ("1m", 21), ("3m", 63), ("6m", 126), ("1y", 252), ("2y", 504),
                      ("3y", 756), ("5y", 1260), ("10y", 2520)):
        if len(closes) > bars:
            ret[key] = r((closes.iloc[-1] / closes.iloc[-1 - bars] - 1) * 100, 1)
    yrs_all = (df.index[-1] - df.index[0]).days / 365.25
    ret["all"] = r((closes.iloc[-1] / closes.iloc[0] - 1) * 100, 1)
    ret["all_cagr"] = r(((closes.iloc[-1] / closes.iloc[0]) ** (1 / yrs_all) - 1) * 100, 1) if yrs_all >= 1 else None
    ret["all_since"] = df.index[0].strftime("%b %Y")
    yr = df.iloc[-252:]
    hi52, lo52 = float(yr["High"].max()), float(yr["Low"].min())
    light = {
        "last": {c: float(last[c]) for c in ("Close", "SMA50", "SMA200", "RSI", "ATR", "Volume", "VOL20")},
        "prev_close": float(prev["Close"]), "date": work.index[-1].date(), "fired": fired,
        "years": round((df.index[-1] - df.index[0]).days / 365.25, 1), "turnover": turnover,
        "ret": ret, "hi52": hi52, "lo52": lo52,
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
    if mode in ("live", "rescore"):
        try:
            with open(STATS_FILE) as f:
                missing = set(PATTERNS) - set(json.load(f).get("pooled", {}))
        except (OSError, ValueError):
            missing = {"no cache"}
        if missing:
            mode = "eod"   # no cached backtest yet, or new patterns were added -> re-run the backtest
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

    # ---- ownership: bulk/block deals + shareholding (cache filled by holdings.py)
    def _load(path, default):
        try:
            with open(path) as f:
                return json.load(f)
        except (OSError, ValueError):
            return default
    deals_all = _load(os.path.join(CACHE_DIR, "deals.json"), [])
    shp = _load(os.path.join(CACHE_DIR, "shp.json"), {})
    ace_map = {k: v for k, v in _load(os.path.join(ROOT, "scanner", "investors.json"), {}).items() if not k.startswith("_")}
    def ace_of(name: str):
        u = (name or "").upper()
        return next((disp for disp, frags in ace_map.items() if any(f in u for f in frags)), None)
    d365 = (now.date() - dt.timedelta(days=365)).isoformat()
    d90 = (now.date() - dt.timedelta(days=90)).isoformat()
    deals_by: dict[str, list] = {}
    for dd in deals_all:
        if dd[0] >= d365:
            deals_by.setdefault(dd[1], []).append(dd)
    aces: dict[str, dict] = {}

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
        warnings = sorted((a for a in active if a["key"] in BEAR), key=lambda a: -a["quality"])
        active = sorted((a for a in active if a["key"] not in BEAR), key=lambda a: -a["quality"])
        score, label = score_stock(active, last, warnings)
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
            "score": score, "label": label, "active": active, "warnings": warnings,
            "stop": r(last["Close"] - STOP_ATR * last["ATR"]), "target": r(last["Close"] + TARGET_ATR * last["ATR"]),
            "years": light["years"], "ret": light["ret"],
            "hi52": r(light["hi52"]), "lo52": r(light["lo52"]),
            "off_hi": r((last["Close"] / light["hi52"] - 1) * 100, 1),
        })
        fd = fund.get(t)
        prof = (fd or {}).get("profile") or {}
        stocks_out[-1]["sector"] = prof.get("sector") or None
        stocks_out[-1]["industry"] = prof.get("industry") or None
        if fd and "checks" in fd:
            stocks_out[-1]["fund"] = {k: fd.get(k) for k in (
                "sales_yoy", "profit_yoy", "sales_qoq", "profit_qoq", "de", "roe", "roce", "ocf", "pe",
                "peg", "mcap_cr", "sales_cr", "profit_cr", "quarter", "basis", "turnaround",
                "checks", "pass", "score", "complete", "fetched")}
        stocks_out[-1]["pick"] = bool(fd and fd.get("pass") and label in ("BUY", "STRONG BUY"))
        # ownership
        sh = shp.get(sym) or {}
        mcap = (fd or {}).get("mcap_cr")
        shares = mcap * 1e7 / last["Close"] if mcap and last["Close"] else None
        dl = sorted(deals_by.get(sym, []), key=lambda x: x[0], reverse=True)
        deals_out = [[x[0], x[2], x[3], x[4], x[5], x[6], ace_of(x[2]), r(x[4] / shares * 100, 3) if shares else None] for x in dl[:60]]
        holders = [{**h, "ace": ace_of(h["name"])} for h in (sh.get("holders") or [])]
        inv = {}
        if sh.get("date"):
            inv.update({"date": sh["date"], "promoter": sh.get("promoter"), "public": sh.get("public"), "pledge": sh.get("pledge")})
        ace_hold = sorted({h["ace"] for h in holders if h["ace"]})
        ace_buy = sorted({x[6] for x in deals_out if x[6] and x[2] == "B" and x[0] >= d90})
        if ace_hold: inv["aceHold"] = ace_hold
        if ace_buy: inv["aceBuy90"] = ace_buy
        b90 = [x for x in deals_out if x[0] >= d90]
        if b90:
            inv["buy90"] = sum(1 for x in b90 if x[2] == "B"); inv["sell90"] = sum(1 for x in b90 if x[2] == "S")
        if inv:
            stocks_out[-1]["inv"] = inv
        for h in holders:
            if h["ace"]:
                aces.setdefault(h["ace"], {"holdings": [], "deals": []})["holdings"].append(
                    {"sym": sym, "name": universe.get(t, sym), "pct": h["pct"], "date": sh.get("date"), "label": label, "pick": stocks_out[-1]["pick"]})
        for x in deals_out:
            if x[6]:
                aces.setdefault(x[6], {"holdings": [], "deals": []})["deals"].append(
                    {"date": x[0], "sym": sym, "side": x[2], "qty": x[3], "price": x[4], "kind": x[5], "pctEq": x[7], "client": x[1]})
        company = None
        if fd and "checks" in fd:
            company = {k: fd.get(k) for k in ("profile", "q_series", "a_series", "profit_w", "sales_w",
                                               "margin", "margin_prev", "pe", "peg", "roce", "ocf", "fetched")}
        chart = {"symbol": sym, "name": universe.get(t, sym), "provisional": provisional, **light["chart"],
                 "own": {"holders": holders, "deals": deals_out, **({k: inv.get(k) for k in ("date", "promoter", "public", "pledge")} if inv.get("date") else {})},
                 "company": company,
                 "stats": [{"key": k, "name": PATTERNS[k][0], "category": PATTERNS[k][1],
                            **stats.get(k, {"n": 0, "win": None, "avgR": None})} for k in PATTERNS]}
        with open(os.path.join(CHART_DIR, f"{sym}.json"), "w") as f:
            json.dump(chart, f, separators=(",", ":"))

    stocks_out.sort(key=lambda s: (not s["pick"], -s["score"], s["symbol"]))
    names = {s["symbol"]: s["name"] for s in stocks_out}
    d60 = (now.date() - dt.timedelta(days=60)).isoformat()
    feed = [[x[0], x[1], x[2], x[3], x[4], x[5], x[6], ace_of(x[2])] for x in sorted(deals_all, key=lambda z: z[0], reverse=True) if x[0] >= d60][:6000]
    with open(os.path.join(OUT_DIR, "investors.json"), "w") as f:
        json.dump({"updated": now.isoformat(timespec="seconds"), "aces": aces, "feed": feed, "names": {x[1]: names.get(x[1], x[1]) for x in feed},
                   "coverage": {"deals": len(deals_all), "dealsFrom": deals_all[0][0] if deals_all else None,
                                "shp": sum(1 for v in shp.values() if v.get("date")), "shpNamed": sum(1 for v in shp.values() if v.get("holders"))}},
                  f, separators=(",", ":"))
    out = {
        "generated_at": now.isoformat(timespec="seconds"), "market_status": status, "mode": mode,
        "stats_date": now.date().isoformat() if recompute else cache.get("date"),
        "settings": {"years": YEARS, "horizon": HORIZON, "stop_atr": STOP_ATR, "target_atr": TARGET_ATR,
                     "active_bars": ACTIVE_BARS, "min_samples": MIN_SAMPLES},
        "patterns": [{"key": k, "name": v[0], "category": v[1], "desc": v[2], "dir": "bear" if k in BEAR else "bull",
                      **pooled_stats[k]}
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
