# NSE Multibagger + Buy-Signal Dashboard

GitHub Pages par chalne wala dashboard. Yeh **NSE par listed har equity** (EQ/BE series, ~2,000+ stocks) ko do tarah se check karta hai:

**1. Fundamentals (multibagger screen)** – latest quarterly/annual results (Yahoo Finance) se:

| Zaroori shart (sab pass honi chahiye) | Bonus (score badhati hain) |
|---|---|
| Sales growth YoY ≥ 20% | ROCE ≥ 15% |
| Profit growth YoY ≥ 20% | Operating cash flow positive |
| Sales growth QoQ > 0 | PEG < 1.5 |
| Profit growth QoQ > 0 | Net margin YoY improve hua |
| Debt / Equity < 0.5 | |
| ROE ≥ 15% | |

**2. Technical (15 saal ka data)** – 9 candlestick patterns, 5 price-action setups, 4 chart patterns. Har pattern ka us stock ki apni 15-saal history par backtest hota hai, aur BUY / STRONG BUY label sirf tab milta hai jab pattern ne pehle sach mein kaam kiya ho.

**⭐ Multibagger pick** = saari zaroori fundamental shartein pass **aur** technical BUY/STRONG BUY. Dashboard default mein yahi list dikhata hai. Filters: market cap (small/mid/large, "multibagger zone" ₹500–20,000 Cr), liquidity, pattern type, 200-SMA.

> ⚠️ Educational/research tool, investment advice nahi. Backtest aur screens future returns ki guarantee nahi dete.

---

## Setup (≈10 minute + pehla run)

1. GitHub par **public** repo banayein, jaise `nse-signals`. Free plan par Pages aur unlimited Actions minutes public repos ko hi milte hain.
2. Files push karein:
   ```bash
   cd nse-signals
   git init && git add . && git commit -m "NSE multibagger dashboard"
   git branch -M main
   git remote add origin https://github.com/<username>/nse-signals.git
   git push -u origin main
   ```
3. **Settings → Pages → Source: GitHub Actions** chunein.
4. **Actions** tab → workflows enable karein → **Update signals → Run workflow** (mode: `full`).
   Pehla run lamba hai: 2,000+ stocks ka 15 saal ka data aur sabke fundamentals aate hain. Isme **~30–90 minute** lag sakte hain.
5. Dashboard: `https://<username>.github.io/nse-signals/`

## Yeh apne aap kaise chalta hai

| Kab (IST) | Mode | Kya hota hai |
|---|---|---|
| Mon–Fri 09:15, phir har 15 min 15:30 tak | `live` | Sirf pichle 5 din ka data aata hai, aaj ki candle par patterns dobara check hote hain. Purana 15-saal ka backtest cache se reuse hota hai. |
| Mon–Fri 16:45 | `eod` | Din ki final candle, poora backtest dobara, aur ~700 stocks ke fundamentals refresh (sabse purane pehle). Har stock ~har hafte refresh hota hai. |
| Saturday 07:00 | `full` | 15 saal ka data dobara download hota hai, taaki split/bonus adjustments sahi rahein. |

Data GitHub Actions cache mein rehta hai (`cache/` folder; git mein commit nahi hota). Dashboard browser mein har 5 min refresh hota hai.

## Customise

- **Shartein badlein:** `scanner/fundamentals.py` mein `RULES` (zaroori) aur `BONUS`.
- **Sirf apni list scan karein:** workflow mein `UNIVERSE: file` karein aur `scanner/symbols.txt` edit karein.
- **Yahoo rate-limit kare to:** workflow mein `LIVE_MIN_TURNOVER_CR: "1"` (ya `"5"`) karein. Live refresh sirf utne traded value wale stocks ka hoga; baaki ka data EOD par update hota rahega.
- **Technical rules:** `scanner/scan.py` ke top par settings, aur `score_stock`.

## Local run

```bash
pip install -r requirements.txt
python scanner/scan.py --mode full --universe file   # quick test on symbols.txt
python scanner/fundamentals.py --max 100
python scanner/scan.py --mode rescore
cd docs && python -m http.server 8000                # http://localhost:8000
```

## Limits (zaroor padhein)

- **"Live" ~15 min ka hai, tick-by-tick nahi.** GitHub ke scheduled runs busy time mein 5–20 min late ho sakte hain, aur Yahoo ka NSE data bhi kuch minute peeche ho sakta hai. Asli real-time ke liye broker API (Zerodha Kite, Upstox, Angel One, Dhan) aur 24×7 chalne wala server chahiye.
- **Fundamentals Yahoo Finance se:** chhoti companies ke liye data kabhi missing ya galat ho sakta hai. Kai stocks ke liye Yahoo sirf 4 quarter deta hai; tab YoY annual basis par calculate hota hai (checklist mein likha aata hai). Buy karne se pehle annual report ya NSE filings se numbers verify karein.
- **Shamil nahi:** promoter holding aur pledge (Yahoo par bharosemand data nahi), aur brokerage/slippage/tax (backtest mein).
- Pehle hafte fundamentals ka data dheere-dheere bharta hai. Har EOD run ~700 stocks refresh karta hai; `full` mode ka pehla run sab try karta hai.
- Agar repo mein 60 din tak koi commit na ho, to GitHub scheduled workflows band kar deta hai. Kabhi-kabhi ek chhota commit kar dein.
