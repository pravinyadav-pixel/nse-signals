"""
Who owns what: NSE bulk / block deals and quarterly shareholding patterns.

- Bulk & block deals (last 12 months, then appended daily) from NSE.
- Latest shareholding pattern per company from NSE: promoter / public split and, from the
  XBRL filing, every shareholder that owns 1% or more (SEBI requires these names), plus
  promoter pledge when it is reported.
- Famous ("ace") investors are matched by name using scanner/investors.json.

Results go to cache/deals.json and cache/shp.json; scan.py merges them into the dashboard.
Run:  python scanner/holdings.py --max 300
"""
from __future__ import annotations

import argparse
import datetime as dt
import io
import json
import os
import re
import sys
import time
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "cache")
DEALS_FILE = os.path.join(CACHE, "deals.json")
SHP_FILE = os.path.join(CACHE, "shp.json")
UNIVERSE_FILE = os.path.join(CACHE, "universe.json")
STALE_DAYS = 20          # re-check a company's shareholding filing list this often
KEEP_DAYS = 400          # deals history kept


def session():
    import requests
    s = requests.Session()
    s.headers.update({
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        "Accept": "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9",
        "Referer": "https://www.nseindia.com/",
    })
    s.get("https://www.nseindia.com/", timeout=15)
    return s


def load(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def save(path, obj):
    os.makedirs(CACHE, exist_ok=True)
    with open(path, "w") as f:
        json.dump(obj, f, separators=(",", ":"))


def _num(x):
    try:
        return float(str(x).replace(",", "").strip())
    except (TypeError, ValueError):
        return None


def _date(x):
    for f in ("%d-%b-%Y", "%d-%m-%Y", "%d-%B-%Y", "%Y-%m-%d", "%d %b %Y"):
        try:
            return dt.datetime.strptime(str(x).strip().title() if "%b" in f or "%B" in f else str(x).strip(), f).date().isoformat()
        except ValueError:
            pass
    return None


# ------------------------------------------------------------------ deals
def _pick(d: dict, *needles):
    for k, v in d.items():
        ku = k.upper()
        if all(n in ku for n in needles):
            return v
    return None


def _deal(d: dict, kind: str):
    date = _date(_pick(d, "DATE") or _pick(d, "DT"))
    sym = _pick(d, "SYMBOL")
    client = _pick(d, "CLIENT")
    side = str(_pick(d, "BUY") or "").strip().upper()
    qty = _num(_pick(d, "QTY") or _pick(d, "QUANTITY"))
    px = _num(_pick(d, "WATP") or _pick(d, "PRICE") or _pick(d, "TP"))
    if not (date and sym and client and qty and px):
        return None
    return [date, str(sym).strip().upper(), str(client).strip().upper(), "B" if side.startswith("B") else "S", int(qty), round(px, 2), kind]


def fetch_deals(s, start: dt.date, end: dt.date) -> list:
    out = []
    for kind, ep in (("bulk", "bulk-deals"), ("block", "block-deals")):
        a = start
        while a <= end:
            b = min(end, a + dt.timedelta(days=30))
            url = f"https://www.nseindia.com/api/historical/{ep}?from={a:%d-%m-%Y}&to={b:%d-%m-%Y}"
            try:
                r = s.get(url, timeout=25)
                j = r.json() if r.ok and r.text.lstrip()[:1] in "{[" else {}
                rows = j.get("data", j) if isinstance(j, dict) else j
                if out == [] and rows:
                    print(f"  sample {kind} keys: {list(rows[0].keys())[:12]}")
                for d in rows or []:
                    x = _deal(d, kind) if isinstance(d, dict) else None
                    if x:
                        out.append(x)
            except Exception as e:
                print(f"  {kind} {a}..{b}: {e}", file=sys.stderr)
            a = b + dt.timedelta(days=1)
            time.sleep(0.6)
    if not out:   # fallback: today's CSV files from the NSE archive
        for kind in ("bulk", "block"):
            try:
                import csv
                r = s.get(f"https://archives.nseindia.com/content/equities/{kind}.csv", timeout=20)
                for d in csv.DictReader(io.StringIO(r.text)):
                    x = _deal({k.strip(): v for k, v in d.items() if k}, kind)
                    if x:
                        out.append(x)
            except Exception as e:
                print(f"  {kind}.csv: {e}", file=sys.stderr)
    return out


def update_deals(s):
    deals = load(DEALS_FILE, [])
    today = dt.date.today()
    last = max((d[0] for d in deals), default=None)
    start = (dt.date.fromisoformat(last) - dt.timedelta(days=4)) if last else today - dt.timedelta(days=365)
    new = fetch_deals(s, start, today)
    seen = {tuple(d) for d in deals}
    added = [d for d in new if tuple(d) not in seen]
    cutoff = (today - dt.timedelta(days=KEEP_DAYS)).isoformat()
    deals = sorted([d for d in deals + added if d[0] >= cutoff], key=lambda d: d[0])
    save(DEALS_FILE, deals)
    print(f"Deals: {len(added)} new, {len(deals)} kept (from {deals[0][0] if deals else '-'})")


# ------------------------------------------------------------------ shareholding
CATS = [("Promoter", "PROMOTER"), ("Mutual fund", "MUTUALFUND"), ("FPI / foreign", "FOREIGNPORTFOLIO"),
        ("FPI / foreign", "FOREIGNINSTITUTIONAL"), ("FPI / foreign", "FPI"), ("Insurance", "INSURANCE"),
        ("Bank / FI", "FINANCIALINSTITUTION"), ("Bank / FI", "BANK"), ("AIF", "ALTERNATEINVESTMENT"),
        ("Individual", "INDIVIDUAL"), ("Corporate", "BODIESCORPORATE"), ("Corporate", "BODYCORPORATE"),
        ("Trust", "TRUST"), ("Other", "")]


def _cat(s: str) -> str:
    u = re.sub(r"[^A-Z]", "", s.upper())
    for name, key in CATS:
        if key in u:
            return name
    return "Other"


def parse_xbrl(text: bytes) -> dict:
    """Generic SEBI shareholding-pattern XBRL reader: shareholder names, % and categories."""
    root = ET.fromstring(text)
    local = lambda t: t.rsplit("}", 1)[-1]
    ctx_desc = {}
    for el in root.iter():
        if local(el.tag) == "context":
            cid = el.get("id")
            members = " ".join((m.text or "") + " " + (m.get("dimension") or "") for m in el.iter() if local(m.tag) in ("explicitMember", "typedMember"))
            ctx_desc[cid] = (cid or "") + " " + members
    by_ctx = {}
    for el in root.iter():
        c = el.get("contextRef")
        if c is None or el.text is None:
            continue
        by_ctx.setdefault(c, {})[local(el.tag)] = el.text.strip()
    holders, pledge = [], None
    for c, vals in by_ctx.items():
        name = next((v for k, v in vals.items() if "NameOf" in k and "Shareholder" in k), None)
        pct = next((_num(v) for k, v in vals.items() if "AsAPercentageOfTotalNumberOfShares" in k and "Pledged" not in k and "Encumbered" not in k), None)
        if name and pct is not None and not re.match(r"(?i)^(total|nil|na|-)$", name.strip()):
            holders.append({"name": re.sub(r"\s+", " ", name).strip().upper(), "pct": pct, "cat": _cat(ctx_desc.get(c, c) + " " + " ".join(vals))})
        desc = (ctx_desc.get(c, c) or "").upper()
        if "PROMOTER" in re.sub(r"[^A-Z]", "", desc):
            for k, v in vals.items():
                if ("Pledged" in k or "Encumbered" in k) and "Percentage" in k:
                    p = _num(v)
                    if p is not None:
                        pledge = max(pledge or 0, p)
    if holders and max(h["pct"] for h in holders) <= 1.0:      # fractions -> percent
        for h in holders:
            h["pct"] *= 100
        pledge = pledge * 100 if pledge is not None and pledge <= 1 else pledge
    merged = {}
    for h in holders:
        if h["pct"] >= 1.0:
            k = (h["name"], h["cat"])
            merged[k] = max(merged.get(k, 0), round(h["pct"], 2))
    return {"holders": sorted(({"name": k[0], "cat": k[1], "pct": v} for k, v in merged.items()), key=lambda x: -x["pct"])[:40],
            "pledge": round(pledge, 2) if pledge is not None else None}


def update_shp(s, symbols: list[str], max_n: int):
    shp = load(SHP_FILE, {})
    today = dt.date.today()
    age = lambda sym: (today - dt.date.fromisoformat(shp[sym]["checked"])).days if sym in shp and shp[sym].get("checked") else 10**6
    todo = sorted((x for x in symbols if age(x) >= STALE_DAYS), key=lambda x: -age(x))[:max_n]
    print(f"Shareholding: {len(todo)} to check ({len(shp)} cached)")
    ok = fails = streak = 0
    for i, sym in enumerate(todo):
        try:
            r = s.get(f"https://www.nseindia.com/api/corporate-share-holdings-master?index=equities&symbol={sym}", timeout=20)
            j = r.json() if r.ok and r.text.lstrip()[:1] in "[{" else []
            rows = j if isinstance(j, list) else j.get("data", [])
            if i < 2 and rows:
                print(f"  sample shareholding keys ({sym}): {list(rows[0].keys())[:14]}")
            if not rows:
                raise ValueError("no filings")
            latest = max(rows, key=lambda x: _date(x.get("date") or x.get("asOnDate") or "") or "")
            fdate = _date(latest.get("date") or latest.get("asOnDate") or "")
            entry = shp.get(sym, {})
            entry.update({"checked": today.isoformat(), "date": fdate,
                          "promoter": _num(latest.get("pr_and_prgrp") or latest.get("promoter")),
                          "public": _num(latest.get("public_val") or latest.get("public"))})
            if entry.get("xbrl_date") != fdate:
                url = next((v for k, v in latest.items() if isinstance(v, str) and v.lower().endswith(".xml")), None)
                if url:
                    x = s.get(url, timeout=25)
                    if x.ok:
                        entry.update(parse_xbrl(x.content)); entry["xbrl_date"] = fdate
                        if i < 2:
                            print(f"  {sym}: {len(entry.get('holders', []))} holders ≥1% parsed, pledge {entry.get('pledge')}")
            shp[sym] = entry
            ok += 1; streak = 0
        except Exception as e:
            fails += 1; streak += 1
            shp.setdefault(sym, {})["checked"] = today.isoformat()
            if streak <= 3:
                print(f"  {sym}: {e}", file=sys.stderr)
            if streak >= 25:
                print("  Too many failures in a row (NSE blocking?) - stopping; the rest next run.")
                break
        if (i + 1) % 50 == 0:
            save(SHP_FILE, shp); print(f"  {i + 1}/{len(todo)}")
        time.sleep(0.5)
    save(SHP_FILE, shp)
    print(f"Shareholding: {ok} updated, {fails} failed, {sum(1 for v in shp.values() if v.get('holders'))} companies with named holders")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max", type=int, default=int(os.environ.get("SHP_MAX", "300")))
    args = ap.parse_args()
    uni = load(UNIVERSE_FILE, {})
    if not uni:
        print("No universe yet - run scan.py first"); return
    try:
        s = session()
    except Exception as e:
        print(f"NSE not reachable: {e}"); return
    update_deals(s)
    # liquid / fundamentally interesting stocks first
    stats = load(os.path.join(CACHE, "stats.json"), {})
    fund = load(os.path.join(CACHE, "fundamentals.json"), {})
    to = stats.get("turnover", {})
    order = sorted(uni, key=lambda t: (not (fund.get(t) or {}).get("pass"), -to.get(t, 0)))
    update_shp(s, [t.replace(".NS", "") for t in order], args.max)


if __name__ == "__main__":
    main()
