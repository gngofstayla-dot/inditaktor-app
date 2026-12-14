"""Builds gold_macro.json for the app's Altın tab: data a browser cannot fetch itself (no CORS).
Runs on GitHub Actions every 30 minutes. Public sources only, no keys. A failed source is written
as an error, never as an invented value."""
import calendar
import csv
import email.utils
import io
import json
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime

import requests

UA = {"User-Agent": "Mozilla/5.0"}
OUT = {"built": int(time.time()), "quotes": {}, "news": [], "calendar": [], "cot": None, "errors": {}}


def get(url, params=None, ua=UA, timeout=30):
    for i in range(3):
        try:
            r = requests.get(url, params=params, headers=ua, timeout=timeout)
            if r.status_code == 429 or r.status_code >= 500:
                time.sleep(2 + 3 * i)
                continue
            r.raise_for_status()
            return r
        except requests.RequestException:
            if i == 2:
                raise
            time.sleep(2 + 3 * i)
    raise RuntimeError("HTTP 429/5xx")


def yahoo(key, ticker, name, inst):
    d = get(f"https://query2.finance.yahoo.com/v8/finance/chart/{ticker}", {"range": "5d", "interval": "1d"}).json()
    m = d["chart"]["result"][0]["meta"]
    OUT["quotes"][key] = dict(name=name, inst=inst, source="Yahoo Finance (gecikmeli)", price=m["regularMarketPrice"],
                              prev=m.get("chartPreviousClose"), ts=m["regularMarketTime"])


def fred(key, series, name, inst):
    since = time.strftime("%Y-%m-%d", time.gmtime(time.time() - 60 * 86400))
    txt = get("https://fred.stlouisfed.org/graph/fredgraph.csv", {"id": series, "cosd": since},
              ua={"User-Agent": "curl/8.0"}, timeout=60).text
    rows = [r for r in csv.reader(io.StringIO(txt))][1:]
    rows = [r for r in rows if len(r) == 2 and r[1] not in ("", ".")]
    OUT["quotes"][key] = dict(name=name, inst=inst, source="FRED (günlük kapanış)", price=float(rows[-1][1]),
                              prev=float(rows[-2][1]), ts=calendar.timegm(time.strptime(rows[-1][0], "%Y-%m-%d")))


def attempt(label, fn, *a):
    try:
        fn(*a)
    except Exception as e:
        OUT["errors"][label] = str(e)[:160]


attempt("comex_gc", yahoo, "comex_gc", "GC=F", "COMEX altın", "GC=F ön ay vadeli")
attempt("comex_si", yahoo, "comex_si", "SI=F", "COMEX gümüş", "SI=F ön ay vadeli")
attempt("dxy", yahoo, "dxy", "DX-Y.NYB", "DXY", "ICE dolar endeksi")
attempt("vix", yahoo, "vix", "^VIX", "VIX", "CBOE volatilite endeksi")
attempt("us10y", yahoo, "us10y", "^TNX", "ABD 10Y", "10 yıllık faiz, %")
attempt("us2y", fred, "us2y", "DGS2", "ABD 2Y", "2 yıllık faiz, %")
attempt("us10y_real", fred, "us10y_real", "DFII10", "ABD 10Y reel", "TIPS reel faiz, %")
if "us10y" not in OUT["quotes"]:
    attempt("us10y_fred", fred, "us10y", "DGS10", "ABD 10Y", "10 yıllık faiz, %")
if "vix" not in OUT["quotes"]:
    attempt("vix_fred", fred, "vix", "VIXCLS", "VIX", "CBOE volatilite endeksi")

# ---------------------------------------------------------------- news
TAGS = [("Fed / faiz", r"\b(fed|fomc|powell|rate cut|rate hike|interest rate)\b"), ("Enflasyon", r"\b(cpi|pce|inflation|ppi)\b"),
        ("İstihdam", r"\b(payroll|nfp|jobless|unemployment)\b"), ("Dolar", r"\b(dollar|dxy|greenback)\b"),
        ("Jeopolitik", r"\b(war|missile|attack|sanction|conflict|ceasefire|tariff)\b"),
        ("Merkez bankası", r"\b(central bank|pboc|reserves)\b"), ("ETF", r"\b(etf|spdr|gld)\b")]
FEEDS = [("Google News", "https://news.google.com/rss/search?q=gold+price+OR+XAUUSD+OR+%22gold+futures%22+when:2d&hl=en-US&gl=US&ceid=US:en"),
         ("Investing.com", "https://www.investing.com/rss/news_11.rss"),
         ("Federal Reserve", "https://www.federalreserve.gov/feeds/press_all.xml")]
items = []
for name, url in FEEDS:
    try:
        root = ET.fromstring(get(url).content.lstrip(b"\xef\xbb\xbf \r\n"))
        got = []
        for it in root.iter("item"):
            title = (it.findtext("title") or "").strip()
            pub = it.findtext("pubDate")
            try:
                t = calendar.timegm(email.utils.parsedate_to_datetime(pub).utctimetuple())
            except Exception:
                t = None
            got.append(dict(title=title, link=(it.findtext("link") or "").strip(), t=t, source=(it.findtext("source") or name).strip(),
                            tags=[n for n, rx in TAGS if re.search(rx, title.lower())]))
        if name == "Federal Reserve":
            got = got[:6]
        if name == "Investing.com":
            got = [x for x in got if re.search(r"gold|fed|dollar", x["title"].lower())]
        items += got
    except Exception as e:
        OUT["errors"]["news_" + name] = str(e)[:160]
seen = set()
for x in sorted(items, key=lambda x: -(x["t"] or 0)):
    k = re.sub(r"\W+", "", x["title"].lower())[:70]
    if k not in seen:
        seen.add(k)
        OUT["news"].append(x)
OUT["news"] = OUT["news"][:60]

# ---------------------------------------------------------------- calendar
try:
    for r in get("https://nfs.faireconomy.media/ff_calendar_thisweek.json").json():
        OUT["calendar"].append(dict(t=int(datetime.fromisoformat(r["date"]).timestamp()), title=r.get("title"), country=r.get("country"),
                                    impact=r.get("impact"), forecast=r.get("forecast") or None, previous=r.get("previous") or None,
                                    actual=r.get("actual") or None))
    OUT["calendar"].sort(key=lambda x: x["t"])
except Exception as e:
    OUT["errors"]["calendar"] = str(e)[:160]

# ---------------------------------------------------------------- CFTC COT
try:
    rows = get("https://publicreporting.cftc.gov/resource/6dca-aqww.json",
               {"$where": "cftc_contract_market_code='088691'", "$order": "report_date_as_yyyy_mm_dd DESC", "$limit": "156"}).json()
    hist = [dict(date=r["report_date_as_yyyy_mm_dd"][:10],
                 net=float(r["noncomm_positions_long_all"]) - float(r["noncomm_positions_short_all"]),
                 comm=float(r["comm_positions_long_all"]) - float(r["comm_positions_short_all"]),
                 oi=float(r["open_interest_all"])) for r in rows]
    nets = [h["net"] for h in hist]
    OUT["cot"] = dict(latest=hist[0], change=hist[0]["net"] - hist[1]["net"], pct_oi=hist[0]["net"] / hist[0]["oi"] * 100,
                      index_3y=(hist[0]["net"] - min(nets)) / (max(nets) - min(nets)) * 100, history=hist[:8])
except Exception as e:
    OUT["errors"]["cot"] = str(e)[:160]

# a source that failed this run keeps its last good value (marked with its own timestamp / built time)
try:
    with open("gold_macro.json", encoding="utf-8") as f:
        prev = json.load(f)
    for k, v in prev.get("quotes", {}).items():
        OUT["quotes"].setdefault(k, v)
    for k in ("news", "calendar"):
        if not OUT[k] and prev.get(k):
            OUT[k] = prev[k]
            OUT["stale_" + k] = prev.get("stale_" + k) or prev.get("built")
    if OUT["cot"] is None and prev.get("cot"):
        OUT["cot"] = prev["cot"]
except Exception:
    pass

with open("gold_macro.json", "w", encoding="utf-8") as f:
    json.dump(OUT, f, ensure_ascii=False, separators=(",", ":"))
print("quotes", list(OUT["quotes"]), "news", len(OUT["news"]), "cal", len(OUT["calendar"]), "errors", OUT["errors"])
