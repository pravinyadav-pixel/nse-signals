# NSE Multibagger + Buy-Signal Dashboard

A dashboard hosted on GitHub Pages that checks **every equity listed on NSE** (EQ/BE series, ~2,000+ stocks) in two ways:

**1. Fundamentals (multibagger screen)**, from the latest quarterly/annual results (Yahoo Finance):

| Required (all must pass) | Bonus (adds to the score) |
|---|---|
| Sales growth YoY ≥ 20% | ROCE ≥ 15% |
| Profit growth YoY ≥ 20% | Positive operating cash flow |
| Sales growth QoQ > 0 | PEG < 1.5 |
| Profit growth QoQ > 0 | Net margin improving YoY |
| Debt / Equity < 0.5 | |
| ROE ≥ 15% | |

**2. Technicals (15 years of data)**: 62 patterns from the classic candlestick and trading cheat sheets.

| Type | Bullish (buy signals) | Bearish (⚠ warnings) |
|---|---|---|
| Chart patterns | Inverse Head & Shoulders, Cup & Handle, Rounding Bottom (saucer), Double Bottom, Triple Bottom, Ascending Triangle, Symmetrical Triangle, Falling Wedge, Wedge Continuation, Channel Breakout, Bull Flag, VCP, Rectangle breakout, Trendline breakout, Golden Cross | Head & Shoulders, Double Top, Triple Top |
| Bases (trading cheat sheet) | Flat Base, Square Box, Ascending Base, High Tight Flag, 3 Tight Closes | |
| Price action | 52-week high breakout, 20-day breakout on volume, pullback to 21-EMA, support bounce, inside-bar breakout | |
| Candlesticks | Hammer, Inverted Hammer, Dragonfly Doji, Bullish Spinning Top, Bullish Kicker, Bullish Engulfing, Bullish Harami, Piercing Line, Tweezer Bottom, Morning Star, Morning Doji Star, Bullish Abandoned Baby, Three White Soldiers, Three Line Strike, Three Outside Up, Three Inside Up, Bullish Marubozu | Hanging Man, Shooting Star, Gravestone Doji, Bearish Spinning Top, Bearish Kicker, Bearish Engulfing, Bearish Harami, Dark Cloud Cover, Tweezer Top, Evening Star, Evening Doji Star, Bearish Abandoned Baby, Three Black Crows |
| Divergence (RSI) | Regular bullish, Hidden bullish | Regular bearish, Hidden bearish |

Bearish patterns are backtested as short trades ("did the price fall?"), shown as ⚠ warnings, and lower a stock's buy score.

Swing highs/lows are only used once confirmed, and every chart pattern fires on the first close that breaks out, so the backtest never looks into the future. Every pattern is backtested on that stock's own 15-year history. A stock gets a BUY / STRONG BUY label only when its pattern has actually worked before.

**3. Company page** (click any stock): auto-generated pros & cons, key numbers (P/E, PEG, P/B, ROE, ROCE, D/E, margins, dividend yield, promoter/institution holding, analyst target), business description, profit & sales for 3 months / 6 months / 1 year / 2 years / 3 years / all available years with growth, quarterly and yearly charts, price returns from 1 week to 15 years, live candlestick chart with pattern markers, and the 15-year backtest. Stocks can be filtered by sector and industry, with a sector heatmap on top.

**4. Paper trading, backtesting and journal** (tabs at the top):
- **Paper trading**: virtual capital (default ₹10 lakh) on live prices, risk-based position size, automatic stop/target exits, P&L and equity curve.
- **Backtest → Bar replay**: replay any stock's last ~2 years candle by candle without seeing the future, buy/exit yourself, stops and targets trigger automatically.
- **Backtest → Strategy lab**: pick patterns and a group of stocks; it simulates every signal and reports win rate, profit factor, drawdown and an equity curve.
- **Journal**: every paper/replay/lab trade plus your real trades, with setup, emotion, mistake, rating and notes; stats by setup, emotion and mistake; monthly P&L; CSV export; backup/restore.
- **Pattern library**: all 62 patterns with their 15-year results and where they are active now.

**5. Derivatives (NIFTY & BANKNIFTY)** — focused on hedged option selling:
- Live snapshot: spot, India VIX with its 1-year percentile, ATM IV vs realised volatility, expected move (±1σ), put/call ratio, max pain, trend and active index patterns (all 62 patterns run on both indices with a 15-year backtest).
- Option chain with OI, change in OI, IV, delta, theta; click a price to add a leg. Uses the NSE option chain when NSE answers the GitHub server; otherwise prices and Greeks are modelled with Black-Scholes from India VIX (the page says which).
- Strategy builder: Iron Condor, Iron Butterfly, hedged strangle, credit spreads, Jade Lizard, broken-wing butterfly, calendar, debit spreads, straddles/strangles and naked sales (flagged). Payoff at expiry and today, what-if sliders (days, IV), **max profit, max loss (incl. "Unlimited"), breakevens, probability of profit**, net Greeks, reward:risk.
- 🛡 Hedge it: adds wings to uncovered short options and shows max loss before/after. Portfolio hedge calculator with index puts or a collar. Delta-neutral suggestion and an adjustment playbook.
- Rule-based "today's hedged setups" from VIX level, IV vs realised volatility, trend/patterns and days to expiry.
- Options paper trading with live P&L; exits go to the Journal.
- Lot sizes: NIFTY 65, BANKNIFTY 30 (from January 2026). NIFTY weekly expiry Tuesday; NIFTY/BANKNIFTY monthly on the last Tuesday.

**6. Investors & big deals**
- Company page → **Investors & deals**: promoter/public split, promoter pledge, every shareholder with 1% or more (from the latest NSE shareholding pattern), and the last 12 months of NSE bulk and block deals with buyer/seller, shares, price, value and % of equity.
- **Investors** page: famous investors (Jhunjhunwala family, Ashish Kacholia, Vijay Kedia, Dolly Khanna, Mukul Agrawal, Radhakishan Damani, Sunil Singhania, Porinju Veliyath and more) with their ≥1% holdings and recent bulk/block buys and sells; most-bought / most-sold stocks; a filterable bulk/block deal feed.
- Screener filters: "⭐ Famous investor holds / bought", "bought in last 90 days", "bulk/block buying".
- Edit the investor list in `scanner/investors.json` (names as they appear in NSE filings). Matching is by name, so a similar name can occasionally be someone else. Holdings under 1% are not disclosed by companies, so they cannot be shown.

Paper trades and the journal are stored **in your browser** (GitHub Pages has no server). Use Journal → Backup to keep a copy or move to another device.

**⭐ Multibagger pick** = passes every required fundamental rule **and** has a technical BUY/STRONG BUY. The dashboard shows this list by default. You can also filter by market cap (small/mid/large, or the ₹500–20,000 Cr "multibagger zone"), liquidity, pattern type and 200-SMA.

> ⚠️ Educational/research tool, not investment advice. Backtests and screens do not guarantee future returns.

---

## Setup

1. **Settings → Pages → Source: GitHub Actions**
2. **Actions → Update signals → Run workflow** (mode: `full`).
   The first run downloads 15 years of data and the fundamentals for 2,000+ stocks, so it can take **~30–90 minutes**.
3. Dashboard: `https://<username>.github.io/nse-signals/`

## Automatic schedule

| When (IST) | Mode | What happens |
|---|---|---|
| Mon–Fri from 09:15, then every 15 min until 15:30 | `live` | Downloads only the last 5 days and re-checks patterns on today's candle. The 15-year backtest is reused from the cache. |
| Mon–Fri 16:45 | `eod` | Adds the day's final candle, re-runs the full backtest, and refreshes fundamentals for ~700 stocks (oldest first). Each stock is refreshed about once a week. |
| Saturday 07:00 | `full` | Re-downloads all 15 years of data so that split/bonus adjustments stay correct. |

The data is kept in the GitHub Actions cache (the `cache/` folder) and is not committed to git. The dashboard refreshes itself in the browser every 5 minutes.

## Customise

- **Change the rules:** edit `RULES` (required) and `BONUS` in `scanner/fundamentals.py`.
- **Scan only your own list:** set `UNIVERSE: file` in the workflow and edit `scanner/symbols.txt`.
- **If Yahoo starts rate-limiting:** set `LIVE_MIN_TURNOVER_CR: "1"` (or `"5"`) in the workflow. Live refresh then covers only stocks with at least that much daily traded value. The other stocks still update at end of day.
- **Technical rules:** the settings at the top of `scanner/scan.py`, and `score_stock`.

## Run locally

```bash
pip install -r requirements.txt
python scanner/scan.py --mode full --universe file   # quick test on symbols.txt
python scanner/fundamentals.py --max 100
python scanner/scan.py --mode rescore
cd docs && python -m http.server 8000                # http://localhost:8000
```

## Limits (please read)

- **"Live" means about every 15 minutes, not tick-by-tick.** GitHub's scheduled runs can start 5–20 minutes late when GitHub is busy, and Yahoo's NSE data can lag by a few minutes. True real-time needs a broker API (Zerodha Kite, Upstox, Angel One, Dhan) and a server that runs 24×7.
- **Fundamentals come from Yahoo Finance.** Data for small companies can be missing or wrong. For many stocks Yahoo gives only 4 quarters; YoY is then calculated on an annual basis, and the checklist says so. Verify the numbers against the annual report or NSE filings before you buy.
- **Not included:** promoter holding and pledge data (Yahoo's data for Indian stocks is unreliable), and brokerage, slippage and taxes in the backtest.
- In the first week, fundamentals data fills in gradually: each EOD run refreshes ~700 stocks, and the first `full` run attempts all of them.
- GitHub disables scheduled workflows after 60 days with no commits to the repo. Make a small commit now and then.
