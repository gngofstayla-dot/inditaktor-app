// İNDİTAKTÖR · Altın masası (XAU). Runs in the browser on public exchange APIs plus gold_macro.json,
// which a GitHub Actions job refreshes every 30 minutes with data a browser cannot fetch (Yahoo, FRED,
// news, calendar, CFTC). Nothing here places orders. A source that fails is shown as failed, never filled in.

const OKX = "XAU-USDT-SWAP";
const G = {
  sub: localStorage.getItem("inditaktor:goldSub") || "masa",
  q: {}, flow: null, macro: null, c: {}, root: null, timers: [], chart: null, tf: localStorage.getItem("inditaktor:goldTf") || "1H",
};
const SUBS = [["masa", "Masa"], ["grafik", "Grafik"], ["setup", "Setup"], ["akis", "Order flow"], ["haber", "Haberler"], ["takvim", "Takvim"], ["hafta", "Haftalık"]];
// History test of the setup below (OKX 1H, Apr 2025 – Dec 2026, run on the PC with ORDERFLOW, 2R target, fees included).
const BT = { date: "14.12.2026", n: 122, win: 29.5, avgR: -0.43, pf: 0.54, placeboMed: -0.10, p: 0.99, passed: false };

// ---------------------------------------------------------------- helpers
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const f = (v, d = 2) => v == null || !Number.isFinite(+v) ? "–" : (+v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const sg = (v, d = 2) => v == null || !Number.isFinite(v) ? "–" : (v >= 0 ? "+" : "−") + f(Math.abs(v), d);
const cl = v => v == null ? "" : v >= 0 ? "pos" : "negc";
const big = v => v == null ? "–" : Math.abs(v) >= 1e6 ? f(v / 1e6, 2) + " M" : Math.abs(v) >= 1e3 ? f(v / 1e3, 1) + " B" : f(v, 0);
const age = s => s == null ? "–" : s < 90 ? Math.round(s) + " sn" : s < 5400 ? Math.round(s / 60) + " dk" : s < 172800 ? Math.round(s / 3600) + " sa" : Math.round(s / 86400) + " gün";
const trT = t => new Date(t * 1000).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const sideC = s => s === "LONG" ? "pos" : s === "SHORT" ? "negc" : "";
const state = (ts, stale) => ts == null ? "hata" : (Date.now() / 1000 - ts > stale ? "eski" : "canlı");
const pill = st => `<span class="g-pill g-${st}">${st}</span>`;
async function j(url) { const r = await fetch(url, { cache: "no-store" }); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }

// ---------------------------------------------------------------- data
const QSRC = [
  ["okx", "OKX XAU/USDT", "Sürekli vadeli · XAU-USDT-SWAP", 30, async () => {
    const [t, fr] = await Promise.all([j(`https://www.okx.com/api/v5/market/ticker?instId=${OKX}`), j(`https://www.okx.com/api/v5/public/funding-rate?instId=${OKX}`).catch(() => null)]);
    const x = t.data[0];
    return { price: +x.last, bid: +x.bidPx, ask: +x.askPx, ts: +x.ts / 1000, open: +x.sodUtc0, funding: fr ? +fr.data[0].fundingRate : null };
  }],
  ["binance", "Binance XAU/USDT", "USDⓈ-M sürekli vadeli · XAUUSDT", 30, async () => {
    const [b, p] = await Promise.all([j("https://fapi.binance.com/fapi/v1/ticker/bookTicker?symbol=XAUUSDT"), j("https://fapi.binance.com/fapi/v1/premiumIndex?symbol=XAUUSDT")]);
    return { price: (+b.bidPrice + +b.askPrice) / 2, bid: +b.bidPrice, ask: +b.askPrice, ts: b.time / 1000, funding: +p.lastFundingRate };
  }],
  ["bybit", "Bybit XAU/USDT", "Lineer sürekli vadeli · XAUUSDT", 30, () => bybit("XAUUSDT")],
  ["spot", "XAU/USD spot", "OTC ons altın · gold-api.com", 300, async () => {
    const d = await j("https://api.gold-api.com/price/XAU");
    return { price: d.price, ts: Date.parse(d.updatedAt) / 1000 };
  }],
  ["paxg", "PAXG/USDT", "Altın tokenı · Binance spot", 30, async () => {
    const b = await j("https://api.binance.com/api/v3/ticker/bookTicker?symbol=PAXGUSDT");
    return { price: (+b.bidPrice + +b.askPrice) / 2, bid: +b.bidPrice, ask: +b.askPrice, ts: Date.now() / 1000 };
  }],
  ["xaut", "XAUT/USDT", "Tether Gold · Bybit vadeli", 30, () => bybit("XAUTUSDT")],
  ["xag", "XAG/USD spot", "OTC ons gümüş · gold-api.com", 300, async () => {
    const d = await j("https://api.gold-api.com/price/XAG");
    return { price: d.price, ts: Date.parse(d.updatedAt) / 1000 };
  }],
];
async function bybit(sym) {
  const d = await j(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${sym}`);
  const x = d.result.list[0];
  return { price: +x.lastPrice, bid: +x.bid1Price, ask: +x.ask1Price, ts: d.time / 1000, funding: +x.fundingRate };
}
async function loadQuotes() {
  await Promise.all(QSRC.map(async ([k, name, inst, stale, fn]) => {
    try { G.q[k] = { ...(await fn()), name, inst, stale, err: null }; }
    catch (e) { G.q[k] = { ...(G.q[k] || {}), name, inst, stale, err: String(e.message || e) }; }
  }));
}
async function loadFlow() {
  const B = "https://fapi.binance.com/futures/data";
  try {
    const [tk, oi, ls, bk] = await Promise.all([
      j(`${B}/takerlongshortRatio?symbol=XAUUSDT&period=1h&limit=24`), j(`${B}/openInterestHist?symbol=XAUUSDT&period=1h&limit=25`),
      j(`${B}/globalLongShortAccountRatio?symbol=XAUUSDT&period=1h&limit=24`), j(`https://www.okx.com/api/v5/market/books?instId=${OKX}&sz=400`)]);
    const win = n => { const h = tk.slice(-n); const b = h.reduce((a, x) => a + +x.buyVol, 0), s = h.reduce((a, x) => a + +x.sellVol, 0); return { buy: b, sell: s, delta: b - s, ratio: s ? b / s : null }; };
    const book = bk.data[0], mid = (+book.asks[0][0] + +book.bids[0][0]) / 2;
    const depth = (side, pct) => book[side].reduce((a, [p, q]) => Math.abs(+p - mid) <= mid * pct / 100 ? a + +q : a, 0);
    const bands = [0.1, 0.25, 0.5].map(p => { const b = depth("bids", p), a = depth("asks", p); return { p, bid: b, ask: a, imb: b + a ? (b - a) / (b + a) : 0 }; });
    const walls = ["bids", "asks"].flatMap(s => book[s].filter(([p]) => Math.abs(+p - mid) <= mid * 0.01).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p, q]) => ({ side: s === "bids" ? "alış" : "satış", p: +p, q: +q })));
    G.flow = { w1: win(1), w4: win(4), w24: win(24), oi: +oi.at(-1).sumOpenInterest, oi24: +oi.at(-1).sumOpenInterest / +oi[0].sumOpenInterest - 1,
      oi4: +oi.at(-1).sumOpenInterest / +oi.at(-5).sumOpenInterest - 1, ls: +ls.at(-1).longShortRatio, ls24: +ls[0].longShortRatio, bands, walls, t: Date.now() / 1000, err: null };
  } catch (e) { G.flow = { ...(G.flow || {}), err: String(e.message || e) }; }
}
async function loadMacro() { try { G.macro = await j("gold_macro.json"); } catch (e) { G.macro = { ...(G.macro || {}), err: String(e.message || e) }; } }
const BAR = { "15m": ["15m", 1], "1H": ["1H", 6], "4H": ["4H", 3], "1D": ["1Dutc", 3], "1W": ["1Wutc", 1] };
async function loadCandles(tf) {
  const [bar, pages] = BAR[tf];
  const first = await j(`https://www.okx.com/api/v5/market/candles?instId=${OKX}&bar=${bar}&limit=300`);
  let rows = first.data;
  for (let i = 0; i < pages && rows.length; i++) {
    const old = await j(`https://www.okx.com/api/v5/market/history-candles?instId=${OKX}&bar=${bar}&limit=100&after=${rows.at(-1)[0]}`);
    if (!old.data.length) break;
    rows = rows.concat(old.data);
  }
  const seen = new Set(), out = [];
  for (const r of rows) { const t = +r[0] / 1000; if (seen.has(t)) continue; seen.add(t); out.push({ time: t, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[6], closed: r[8] === "1" }); }
  out.sort((a, b) => a.time - b.time);
  G.c[tf] = { data: out, t: Date.now() / 1000 };
  return out;
}

// ---------------------------------------------------------------- setup engine (port of ORDERFLOW engine.py)
function emaS(v, n) { const k = 2 / (n + 1); let e = null; return v.map(x => e = e == null ? x : x * k + e * (1 - k)); }
function atrS(c, n = 14) { let a = null; return c.map((x, i) => { const tr = i ? Math.max(x.high - x.low, Math.abs(x.high - c[i - 1].close), Math.abs(x.low - c[i - 1].close)) : x.high - x.low; return a = a == null ? tr : (a * (n - 1) + tr) / n; }); }
function htf(c, hours, fast = 50, slow = 200) {
  const step = hours * 3600, kf = 2 / (fast + 1), ks = 2 / (slow + 1); let ck = null, cc = null, ef = null, es = null, st = 0, n = 0;
  return c.map(x => { const k = Math.floor(x.time / step);
    if (ck != null && k !== ck) { ef = ef == null ? cc : cc * kf + ef * (1 - kf); es = es == null ? cc : cc * ks + es * (1 - ks); n++; if (n >= slow / 2) st = cc > ef && ef > es ? 1 : cc < ef && ef < es ? -1 : 0; }
    ck = k; cc = x.close; return st; });
}
function swings(c, k = 3) {
  const hi = [], lo = []; let lh = null, ll = null;
  for (let jx = 0; jx < c.length; jx++) { const i = jx - k;
    if (i >= k) { const w = c.slice(i - k, i + k + 1); if (c[i].high === Math.max(...w.map(x => x.high))) lh = [i, c[i].high]; if (c[i].low === Math.min(...w.map(x => x.low))) ll = [i, c[i].low]; }
    hi.push(lh); lo.push(ll); }
  return { hi, lo };
}
function prep(c) { return { atr: atrS(c), t4: htf(c, 4), t1d: htf(c, 24, 20, 50), e200: emaS(c.map(x => x.close), 200), sw: swings(c) }; }
function detect(c, P, i) {
  if (i < 300) return null;
  const a = P.atr[i], x = c[i];
  for (const side of ["LONG", "SHORT"]) {
    const d = side === "LONG" ? 1 : -1;
    if (P.t4[i] !== d) continue;
    const s = (d === 1 ? P.sw.lo : P.sw.hi)[i - 3];
    if (!s || i - s[0] > 72) continue;
    const rng = [i - 2, i - 1, i];
    const swept = rng.some(j => d === 1 ? c[j].low < s[1] && c[j].close > s[1] : c[j].high > s[1] && c[j].close < s[1]);
    const disp = d === 1 ? x.close > Math.max(c[i - 1].high, c[i - 2].high) : x.close < Math.min(c[i - 1].low, c[i - 2].low);
    if (!swept || !disp) continue;
    const w = c.slice(i - 3, i + 1), sl = d === 1 ? Math.min(...w.map(y => y.low)) - 0.1 * a : Math.max(...w.map(y => y.high)) + 0.1 * a;
    const risk = (x.close - sl) * d;
    if (risk < 0.3 * a || risk > 3 * a) continue;
    const fvg = rng.some(j => d === 1 ? c[j].low > c[j - 2].high : c[j].high < c[j - 2].low);
    return { side, entry: x.close, sl, risk, riskAtr: risk / a, tp1: x.close + d * risk, tp2: x.close + 2 * d * risk, tp3: x.close + 3 * d * risk, level: s[1], fvg };
  }
  return null;
}
function score(c, P, i, side) {
  const d = side === "LONG" ? 1 : -1, comp = [];
  const add = (name, max, items) => comp.push({ name, max, items, pts: Math.min(max, items.reduce((a, x) => a + (x.ok ? x.p : 0), 0)) });
  add("Trend", 20, [{ t: "4S trend yönde", p: 10, ok: P.t4[i] === d }, { t: "Günlük trend yönde", p: 6, ok: P.t1d[i] === d }, { t: "1S EMA200'ün doğru tarafında", p: 4, ok: (c[i].close > P.e200[i]) === (d === 1) }]);
  const s = detect(c, P, i), mine = s && s.side === side ? s : null;
  const day = Math.floor(c[i].time / 86400), prev = c.slice(Math.max(0, i - 60), i).filter(x => Math.floor(x.time / 86400) === day - 1);
  const pd = prev.length ? (d === 1 ? Math.min(...prev.map(x => x.low)) : Math.max(...prev.map(x => x.high))) : null;
  const pdSwept = pd != null && [i - 2, i - 1, i].some(j => d === 1 ? c[j].low < pd && pd < c[j].close : c[j].high > pd && pd > c[j].close);
  add("Yapı & likidite", 20, [{ t: "Swing likiditesi süpürüldü, geri alındı", p: 8, ok: !!mine }, { t: "Son 2 mumun ötesinde kapanış", p: 6, ok: !!mine }, { t: "Yönde FVG", p: 3, ok: !!mine?.fvg }, { t: "Önceki gün seviyesi süpürüldü", p: 3, ok: pdSwept }]);
  const F = G.flow;
  if (F && F.w4) add("Order flow", 20, [{ t: "Son 4 sa taker deltası yönde (Binance)", p: 7, ok: F.w4.delta * d > 0 }, { t: "24 sa taker deltası yönde", p: 4, ok: F.w24.delta * d > 0 },
    { t: "Açık pozisyon 24 sa artıyor", p: 4, ok: F.oi24 > 0 }, { t: "OKX defter dengesi ±%0,25 yönde", p: 5, ok: F.bands[1].imb * d > 0.05 }]);
  else add("Order flow", 20, [{ t: "Order flow verisi alınamadı", p: 20, ok: false }]);
  const M = G.macro?.quotes || {}, ch = k => M[k] && M[k].prev != null ? M[k].price - M[k].prev : null;
  const dxy = ch("dxy"), y10 = ch("us10y"), ry = ch("us10y_real");
  add("Makro", 15, [{ t: "DXY altın lehine", p: 6, ok: dxy != null && -dxy * d > 0 }, { t: "ABD 10Y faiz altın lehine", p: 5, ok: y10 != null && -y10 * d > 0 }, { t: "Reel faiz altın lehine", p: 4, ok: ry != null && -ry * d > 0 }]);
  const atrs = P.atr.slice(Math.max(0, i - 500), i + 1), rank = atrs.filter(v => v <= P.atr[i]).length / atrs.length * 100;
  const h = new Date((c[i].time + 3600) * 1000).getUTCHours(), sess = h >= 12 && h < 21 ? ["New York", 8] : h >= 7 && h < 16 ? ["Londra", 8] : ["Asya", 3];
  add("Volatilite & seans", 15, [{ t: `ATR normal aralıkta (yüzdelik ${rank.toFixed(0)})`, p: 7, ok: rank >= 20 && rank <= 85 }, { t: "Seans: " + sess[0], p: sess[1], ok: true }]);
  const now = Date.now() / 1000, ev = (G.macro?.calendar || []).filter(e => e.country === "USD" && e.impact === "High" && e.t - now > -1800 && e.t - now < 5400);
  add("Haber", 10, [{ t: "90 dk içinde yüksek etkili ABD verisi yok", p: 5, ok: !ev.length }, { t: "Yapay zekâ konseyi (yalnızca bilgisayardaki sürümde)", p: 5, ok: false }]);
  const total = Math.round(comp.reduce((a, x) => a + x.pts, 0));
  return { side, total, grade: total >= 90 ? "A+" : total >= 80 ? "A" : total >= 70 ? "BEKLE" : "İŞLEM YOK", comp, setup: mine };
}
function decision() {
  const all = G.c["1H"]?.data; if (!all) return null;
  const c = all.filter(x => x.closed); if (c.length < 400) return null;
  const P = prep(c), i = c.length - 1, L = score(c, P, i, "LONG"), S = score(c, P, i, "SHORT");
  const sc = L.setup ? L : S.setup ? S : null;
  let final = "İŞLEM YOK", why = "Son kapanan 1 saatlik mumda tanımlı setup yok.";
  if (sc) why = BT.passed ? `${sc.grade} · ${sc.total}/100` : "Setup oluştu ama bu setup geçmiş testte rastgele girişleri geçemedi; işlem önerilmez.";
  if (sc && BT.passed && (sc.grade === "A+" || sc.grade === "A")) final = sc.side; else if (sc && BT.passed && sc.grade === "BEKLE") final = "BEKLE";
  return { bar: c[i].time, L, S, sc, final, why, atr: P.atr[i], swH: P.sw.hi[i]?.[1], swL: P.sw.lo[i]?.[1], t4: P.t4[i], t1d: P.t1d[i] };
}

// ---------------------------------------------------------------- views
function qCard(k) {
  const q = G.q[k]; if (!q) return "";
  const st = q.err && !q.price ? "hata" : state(q.ts, q.stale);
  return `<div class="card g-q"><div class="g-row"><b>${esc(q.name)}</b>${pill(q.err ? "hata" : st)}</div>
    <div class="g-p num">${f(q.price, k === "xag" ? 3 : 2)}</div><div class="small muted">${esc(q.inst)}</div>
    <div class="g-ba small">${q.bid ? `<span>Alış <b>${f(q.bid)}</b></span><span>Satış <b>${f(q.ask)}</b></span><span>Spread <b>${f(q.ask - q.bid)}</b></span>` : `<span class="muted">Alış/satış yok</span>`}
    ${q.funding != null ? `<span>Funding <b>${f(q.funding * 100, 4)}%</b></span>` : ""}</div>
    <div class="small muted">veri yaşı ${age(Date.now() / 1000 - q.ts)}${q.err ? " · " + esc(q.err) : ""}</div></div>`;
}
function vMasa() {
  const o = G.q.okx || {}, D = decision(), M = G.macro?.quotes || {}, spot = G.q.spot?.price;
  const chg = o.price && o.open ? o.price - o.open : null;
  const mrow = k => { const x = M[k]; if (!x) return `<tr><td>${k}</td><td colspan="3" class="muted">alınamadı</td></tr>`;
    const c = x.prev != null ? x.price - x.prev : null;
    return `<tr><td><b>${esc(x.name)}</b><div class="small muted">${esc(x.source)}</div></td><td class="num">${f(x.price, k.startsWith("us") ? 3 : 2)}</td><td class="num ${cl(c)}">${sg(c, k.startsWith("us") ? 3 : 2)}</td><td class="small muted">${age(Date.now() / 1000 - x.ts)}</td></tr>`; };
  const curve = M.us10y && M.us2y ? M.us10y.price - M.us2y.price : null;
  return `<section class="hero"><div class="hero-k">XAU/USDT · OKX sürekli vadeli ${pill(o.err ? "hata" : state(o.ts, 30))}</div>
    <div class="hero-dir num">${f(o.price)}</div>
    <div class="hero-sub"><b class="${cl(chg)}">${sg(chg)} (${chg != null ? sg(chg / o.open * 100) + "%" : "–"})</b> UTC gün açılışından · spread ${o.bid ? f(o.ask - o.bid) : "–"}</div>
    <div class="hero-stats">
      <div class="hs main"><span>Karar</span><b class="${sideC(D?.final)}">${D ? esc(D.final) : "…"}</b><em>${D ? "LONG " + D.L.total + " · SHORT " + D.S.total : "hesaplanıyor"}</em></div>
      <div class="hs"><span>Spot fark</span><b>${spot && o.price ? sg(o.price - spot) : "–"}</b><em>XAU/USD'ye göre</em></div>
      <div class="hs"><span>Altın/gümüş</span><b>${spot && G.q.xag?.price ? f(spot / G.q.xag.price, 1) : "–"}</b><em>oran</em></div>
    </div></section>
  ${D ? `<div class="card small">${esc(D.why)} <button class="link-btn" data-gsub="setup">Puan dökümü ›</button></div>` : ""}
  <h2>Altın fiyatları · ayrı ayrı</h2><div class="g-grid">${["okx", "binance", "bybit", "spot", "paxg", "xaut"].map(qCard).join("")}</div>
  <div class="small muted note">PAXG ve XAUT altın tokenıdır, vadeli ve spot fiyattan yapısal olarak farklı olabilir.</div>
  <h2>Makro</h2><div class="card"><table><tbody>${["comex_gc", "dxy", "us10y", "us2y", "us10y_real", "vix", "comex_si"].map(mrow).join("")}
    <tr><td><b>2Y–10Y eğrisi</b></td><td class="num ${cl(curve)}">${curve != null ? sg(curve) : "–"}</td><td colspan="2" class="small muted">puan</td></tr></tbody></table>
    <div class="small muted note">Makro veriler ${G.macro?.built ? age(Date.now() / 1000 - G.macro.built) + " önce" : "–"} toplandı (her 30 dakikada bir).</div></div>
  <div class="card">${qCard("xag").replace('class="card g-q"', 'class="g-q"')}</div>`;
}
function vSetup() {
  const D = decision(); if (!D) return `<div class="card skeleton"></div><div class="small muted">1 saatlik mumlar yükleniyor…</div>`;
  const st = D.sc?.setup;
  const sc = s => `<div class="card"><div class="g-row"><b class="${sideC(s.side)}" style="font-size:20px">${s.side}</b><span class="g-pill g-${s.grade === "A+" || s.grade === "A" ? "canlı" : s.grade === "BEKLE" ? "eski" : "pasif"}">${s.grade}</span></div>
    <div class="g-p num">${s.total}<span class="small muted"> / 100</span></div><table><tbody>${s.comp.map(c => `<tr><td><b>${esc(c.name)}</b></td><td class="num"><b>${c.pts}</b>/${c.max}</td></tr>
    ${c.items.map(x => `<tr><td class="small muted" style="padding-left:14px">${esc(x.t)}</td><td class="num small">${x.ok ? `<b class="pos">✓</b>` : "–"} ${x.p}</td></tr>`).join("")}`).join("")}</tbody></table></div>`;
  return `<section class="hero"><div class="hero-k">Son kapanan 1S mum · ${trT(D.bar)}</div><div class="hero-dir ${sideC(D.final)}">${esc(D.final)}</div><div class="hero-sub">${esc(D.why)}</div>
    ${st ? `<div class="kv"><div><span>Yön</span><b class="${sideC(st.side)}">${st.side}</b></div><div><span>Giriş</span><b>${f(st.entry)}</b></div><div><span>Stop</span><b>${f(st.sl)}</b></div>
      <div><span>TP1 · TP2 · TP3</span><b>${f(st.tp1)} · ${f(st.tp2)} · ${f(st.tp3)}</b></div></div>` : ""}</section>
  <div class="warn-card"><b>Geçmiş test: ${BT.passed ? "geçti" : "geçmedi"}</b><span>${BT.n} işlem, kazanma %${BT.win}, ortalama ${sg(BT.avgR)}R (ücret sonrası). Trend yönünde rastgele girişlerin ortası ${sg(BT.placeboMed)}R. Yani bu setup rastgele girmekten iyi değil; bu yüzden işlem önerilmez, sadece gösterilir. (OKX 1S, Nis 2025 – Ara 2026, test tarihi ${BT.date})</span></div>
  <div class="small muted note">Kural: 4 saatlik trend yönünde, son swing dibinin/tepesinin altına/üstüne iğne atılıp geri alınması ve son iki mumun ötesinde kapanış. Stop son 4 mumun ucu ± 0,1 ATR; hedefler 1R, 2R, 3R. Puan bir kazanma olasılığı değildir.</div>
  <h2>Puan dökümü</h2>${sc(D.L)}${sc(D.S)}`;
}
function vAkis() {
  const F = G.flow, C = G.macro?.cot;
  const fl = !F ? `<div class="card skeleton"></div>` : F.err && !F.w4 ? `<div class="card err">Order flow alınamadı: ${esc(F.err)}</div>` : `
  <div class="g-grid">${[["Son 1 saat", F.w1], ["Son 4 saat", F.w4], ["Son 24 saat", F.w24]].map(([n, w]) => `<div class="card g-q"><div class="small muted">${n} · taker deltası</div>
    <div class="g-p num ${cl(w.delta)}">${sg(w.delta, 0)}</div><div class="g-ba small"><span>Alış <b>${big(w.buy)}</b></span><span>Satış <b>${big(w.sell)}</b></span><span>Oran <b>${f(w.ratio)}</b></span></div></div>`).join("")}
    <div class="card g-q"><div class="small muted">Açık pozisyon (Binance)</div><div class="g-p num">${big(F.oi)}</div><div class="g-ba small"><span>4 sa <b class="${cl(F.oi4)}">${sg(F.oi4 * 100)}%</b></span><span>24 sa <b class="${cl(F.oi24)}">${sg(F.oi24 * 100)}%</b></span></div></div>
    <div class="card g-q"><div class="small muted">Long/short hesap oranı</div><div class="g-p num">${f(F.ls)}</div><div class="g-ba small"><span>24 sa önce <b>${f(F.ls24)}</b></span></div></div></div>
  <h2>OKX emir defteri</h2><div class="card"><table><thead><tr><th>Uzaklık</th><th>Alış</th><th>Satış</th><th>Denge</th></tr></thead><tbody>
    ${F.bands.map(b => `<tr><td>±%${b.p}</td><td class="num">${big(b.bid)}</td><td class="num">${big(b.ask)}</td><td class="num ${cl(b.imb)}">${sg(b.imb * 100, 1)}%</td></tr>`).join("")}</tbody></table>
    <div class="small muted note">En büyük bekleyen emirler (±%1): ${F.walls.map(w => `${w.side} ${f(w.p)} (${big(w.q)})`).join(" · ")}</div></div>`;
  const cot = !C ? `<div class="card small muted">COT verisi yok.</div>` : `<div class="g-grid">
    <div class="card g-q"><div class="small muted">Spekülatif net</div><div class="g-p num">${f(C.latest.net, 0)}</div><div class="g-ba small"><span>Haftalık <b class="${cl(C.change)}">${sg(C.change, 0)}</b></span><span>OI'nin %${f(C.pct_oi, 1)}'i</span></div></div>
    <div class="card g-q"><div class="small muted">3 yıllık COT endeksi</div><div class="g-p num">${f(C.index_3y, 0)}</div><div class="small muted">0 en düşük, 100 en yüksek net long</div></div>
    <div class="card g-q"><div class="small muted">Ticari (hedger) net</div><div class="g-p num">${f(C.latest.comm, 0)}</div><div class="small muted">Rapor ${esc(C.latest.date)}</div></div></div>`;
  return `<h2 style="margin-top:4px">Order flow · borsanın bildirdiği gerçek veri</h2>${fl}<div class="small muted note">Taker hacmi, açık pozisyon ve hesap oranı Binance XAUUSDT; defter OKX XAU-USDT-SWAP. Mumlardan tahmin değildir.</div>
    <h2>CFTC COT · kurumsal konumlanma</h2>${cot}`;
}
function vHaber() {
  const N = G.macro?.news || [], now = Date.now() / 1000;
  return `<div class="card">${N.map(x => `<a class="g-news" href="${esc(x.link)}" target="_blank" rel="noopener noreferrer"><span class="small muted">${x.t ? age(now - x.t) : ""} · ${esc(x.source)}</span>
    <b>${esc(x.title)}</b>${x.tags.length ? `<span>${x.tags.map(t => `<i class="g-pill g-pasif">${esc(t)}</i>`).join(" ")}</span>` : ""}</a>`).join("") || `<div class="muted">Haber yok.</div>`}</div>
    <div class="small muted note">Başlıklar kaynaklardan olduğu gibi alınır; etiketler anahtar kelime eşleşmesidir, yorum değildir.</div>`;
}
function vTakvim() {
  const all = G.macro?.calendar || [], now = Date.now() / 1000, mode = localStorage.getItem("inditaktor:goldCal") || "usd";
  const ev = all.filter(e => mode === "all" || (e.country === "USD" && (e.impact === "High" || e.impact === "Medium")));
  let day = "";
  const rows = ev.map(e => { const d = new Date(e.t * 1000).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul", weekday: "long", day: "2-digit", month: "long" });
    const head = d !== day ? `<tr><td colspan="4" class="g-day">${d}</td></tr>` : ""; day = d;
    return head + `<tr style="${e.t < now ? "opacity:.5" : ""}"><td class="num">${new Date(e.t * 1000).toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" })}</td>
      <td><b>${esc(e.country)}</b> ${esc(e.title)} ${e.impact === "High" ? pill("yüksek") : e.impact === "Medium" ? `<span class="g-pill g-eski">orta</span>` : ""}</td>
      <td class="num small">${esc(e.forecast || "–")}<br><span class="muted">${esc(e.previous || "")}</span></td><td class="num"><b>${esc(e.actual || "–")}</b></td></tr>`; }).join("");
  return `<div class="cx-seg kind-seg g-seg2"><button data-gcal="usd" aria-pressed="${mode === "usd"}">ABD orta+yüksek</button><button data-gcal="all" aria-pressed="${mode === "all"}">Tümü</button></div>
    <div class="card"><table><thead><tr><th>Saat</th><th>Olay</th><th>Bekl./önc.</th><th>Gerç.</th></tr></thead><tbody>${rows || `<tr><td colspan="4" class="muted">Takvim verisi yok.</td></tr>`}</tbody></table></div>
    <div class="small muted note">Kaynak: ForexFactory haftalık takvimi · saatler İstanbul.</div>`;
}
function vHafta() {
  const w = G.c["1W"]?.data, dd = G.c["1D"]?.data;
  if (!w || !dd) return `<div class="card skeleton"></div>`;
  const cur = w.at(-1), prev = w.at(-2), price = G.q.okx?.price || cur.close;
  const ew = emaS(w.map(x => x.close), 20).at(-1), e20 = emaS(dd.map(x => x.close), 20).at(-1), e50 = emaS(dd.map(x => x.close), 50).at(-1), aw = atrS(w).at(-2);
  const items = [["Fiyat haftalık EMA20 üstünde", price > ew], ["Günlük EMA20 > EMA50", e20 > e50], ["Fiyat geçen haftanın ortasının üstünde", price > (prev.high + prev.low) / 2]];
  const up = items.filter(x => x[1]).length, bias = up === 3 ? "YUKARI" : up === 0 ? "AŞAĞI" : "KARIŞIK";
  const now = Date.now() / 1000, evs = (G.macro?.calendar || []).filter(e => e.country === "USD" && e.impact === "High" && e.t > cur.time - 86400);
  return `<section class="hero"><div class="hero-k">Bu haftanın eğilimi · ${trT(cur.time)}</div><div class="hero-dir ${bias === "YUKARI" ? "pos" : bias === "AŞAĞI" ? "negc" : ""}">${bias}</div>
    <div class="hero-sub">${items.map(x => `${x[1] ? "✓" : "–"} ${x[0]}`).join("<br>")}</div></section>
    <div class="card kv"><div><span>Haftalık açılış</span><b>${f(cur.open)}</b></div><div><span>Fiyat</span><b>${f(price)}</b></div>
      <div><span>Geçen hafta yüksek</span><b>${f(prev.high)}</b></div><div><span>Geçen hafta düşük</span><b>${f(prev.low)}</b></div>
      <div><span>Beklenen üst</span><b>${f(cur.open + aw)}</b></div><div><span>Beklenen alt</span><b>${f(cur.open - aw)}</b></div>
      <div><span>Haftalık ATR</span><b>${f(aw)}</b></div><div><span>Kullanılan aralık</span><b>%${f((cur.high - cur.low) / aw * 100, 0)}</b></div></div>
    <h2>Bu haftanın yüksek etkili ABD verileri</h2><div class="card"><table><tbody>${evs.map(e => `<tr style="${e.t < now ? "opacity:.5" : ""}"><td class="num small">${trT(e.t)}</td><td>${esc(e.title)}</td><td class="num">${esc(e.actual || e.forecast || "")}</td></tr>`).join("") || `<tr><td class="muted">Yok ya da takvim alınamadı.</td></tr>`}</tbody></table></div>
    <div class="small muted note">Eğilim üç basit kuralın sayımıdır; beklenen aralık haftalık açılış ± son haftalık ATR'dir. Yatırım tavsiyesi değildir.</div>`;
}

// ---------------------------------------------------------------- chart (TradingView Lightweight Charts, bundled)
function libLoaded() {
  return window.LightweightCharts ? Promise.resolve() : new Promise((ok, no) => {
    const s = document.createElement("script"); s.src = "vendor/lightweight-charts.standalone.production.js"; s.onload = ok; s.onerror = no; document.head.appendChild(s);
  });
}
function vGrafik() {
  return `<div class="cx-seg kind-seg g-seg2" id="gtf">${["15m", "1H", "4H", "1D", "1W"].map(t => `<button data-gtf="${t}" aria-pressed="${t === G.tf}">${{ "15m": "15dk", "1H": "1S", "4H": "4S", "1D": "1G", "1W": "1H" }[t]}</button>`).join("")}</div>
    <div id="gchart"></div><div class="small muted note" id="gcnote">Yükleniyor…</div>
    <div class="small muted note">Çizgiler: EMA20 sarı, EMA50 mavi, EMA200 turuncu, günlük VWAP camgöbeği (gün içi). PDH/PDL önceki gün, PWH/PWL önceki hafta; pembe: son swing likiditesi. Setup varsa giriş/SL/TP çizilir.</div>`;
}
async function mountChart() {
  const el = G.root.querySelector("#gchart"); if (!el) return;
  try { await libLoaded(); } catch { el.textContent = "Grafik kütüphanesi yüklenemedi."; return; }
  if (!G.root.querySelector("#gchart")) return;
  const L = window.LightweightCharts, css = getComputedStyle(document.documentElement), v = n => css.getPropertyValue(n).trim();
  G.chart?.remove();
  const ch = L.createChart(el, { autoSize: true, layout: { background: { color: v("--surface") }, textColor: v("--ink-2"), attributionLogo: true },
    grid: { vertLines: { color: v("--grid") }, horzLines: { color: v("--grid") } }, rightPriceScale: { borderColor: v("--grid") },
    timeScale: { borderColor: v("--grid"), timeVisible: !["1D", "1W"].includes(G.tf) }, crosshair: { mode: L.CrosshairMode.Normal },
    localization: { locale: "tr-TR", timeFormatter: t => trT(t) } });
  G.chart = ch;
  const vol = ch.addSeries(L.HistogramSeries, { priceScaleId: "v", lastValueVisible: false, priceLineVisible: false, priceFormat: { type: "volume" } });
  ch.priceScale("v").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 }, visible: false });
  const cs = ch.addSeries(L.CandlestickSeries, { upColor: v("--long"), downColor: v("--short"), borderVisible: false, wickUpColor: v("--long"), wickDownColor: v("--short") });
  const line = c => ch.addSeries(L.LineSeries, { color: c, lineWidth: 1.5, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
  const e20 = line("#e9b949"), e50 = line("#4c9bff"), e200 = line("#ff7a45"), vw = line("#22d3ee");
  let data = G.c[G.tf]?.data;
  if (!data) { try { data = await loadCandles(G.tf); } catch (e) { G.root.querySelector("#gcnote").textContent = "Mumlar alınamadı: " + e.message; return; } }
  if (G.chart !== ch) return;
  cs.setData(data.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })));
  vol.setData(data.map(x => ({ time: x.time, value: x.volume, color: x.close >= x.open ? "rgba(34,197,94,.35)" : "rgba(239,68,68,.35)" })));
  const closes = data.map(x => x.close), pts = (arr, n) => arr.map((val, i) => i >= n - 1 ? { time: data[i].time, value: val } : null).filter(Boolean);
  e20.setData(pts(emaS(closes, 20), 20)); e50.setData(pts(emaS(closes, 50), 50)); e200.setData(pts(emaS(closes, 200), 200));
  if (!["1D", "1W"].includes(G.tf)) { let k = null, pv = 0, vv = 0; vw.setData(data.map(x => { const d = Math.floor(x.time / 86400); if (d !== k) { k = d; pv = 0; vv = 0; } pv += (x.high + x.low + x.close) / 3 * x.volume; vv += x.volume; return { time: x.time, value: vv ? pv / vv : x.close }; })); }
  const add = (price, title, color, style = 2) => price != null && cs.createPriceLine({ price, title, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true });
  const rng = key => { const g = new Map(); for (const x of data) { const k = key(x.time), r = g.get(k); g.set(k, r ? { h: Math.max(r.h, x.high), l: Math.min(r.l, x.low) } : { h: x.high, l: x.low }); } const ks = [...g.keys()].sort((a, b) => a - b); return ks.length > 1 ? g.get(ks.at(-2)) : null; };
  if (G.tf !== "1W") { const r = rng(t => Math.floor(t / 86400)); if (r) { add(r.h, "PDH", v("--ink-2")); add(r.l, "PDL", v("--ink-2")); } }
  const rw = rng(t => Math.floor((t / 86400 + 3) / 7)); if (rw) { add(rw.h, "PWH", v("--ink"), 0); add(rw.l, "PWL", v("--ink"), 0); }
  const D = decision();
  if (D) { add(D.swH, "Swing Y", "#f472b6", 1); add(D.swL, "Swing D", "#f472b6", 1);
    const st = D.sc?.setup; if (st) { add(st.entry, st.side + " giriş", "#e9b949", 0); add(st.sl, "SL", v("--short"), 0); add(st.tp1, "TP1", v("--long")); add(st.tp2, "TP2", v("--long")); add(st.tp3, "TP3", v("--long")); } }
  ch.timeScale().scrollToRealTime();
  G.root.querySelector("#gcnote").textContent = `${data.length} mum · OKX XAU-USDT-SWAP · saatler İstanbul`;
  G.live = px => { const b = data.at(-1); if (!b || !px) return; const nb = { time: b.time, open: b.open, high: Math.max(b.high, px), low: Math.min(b.low, px), close: px }; cs.update(nb); };
}

// ---------------------------------------------------------------- shell
const VIEWS = { masa: vMasa, setup: vSetup, akis: vAkis, haber: vHaber, takvim: vTakvim, hafta: vHafta };
function paint() {
  if (!G.root || !document.body.contains(G.root)) return;
  const body = G.root.querySelector("#gbody");
  if (G.sub === "grafik") { if (!body.querySelector("#gchart")) { body.innerHTML = vGrafik(); mountChart(); } return; }
  const y = scrollY; body.innerHTML = VIEWS[G.sub](); scrollTo(0, y);
}
function every(fn, ms) { G.timers.push(setInterval(() => document.visibilityState === "visible" && G.root && document.body.contains(G.root) && fn(), ms)); }

export function mountGold(view) {
  if (G.root && view.contains(G.root)) return;                      // already showing: keep state, no rebuild
  unmountGold();
  view.innerHTML = `<div id="gold"><section class="g-head"><div class="hero-k">Altın masası</div>
    <div class="cx-seg kind-seg g-subs" id="gsubs">${SUBS.map(([k, n]) => `<button data-gsub="${k}" aria-pressed="${k === G.sub}">${n}</button>`).join("")}</div></section>
    <div id="gbody"></div><div class="small muted note">Bu ekran yalnızca analiz içindir, emir vermez ve yatırım tavsiyesi değildir. Yapay zekâ konseyi ve sanal işlem arenası bilgisayardaki ORDERFLOW sürümündedir.</div></div>`;
  G.root = view.querySelector("#gold");
  G.root.addEventListener("click", e => {
    const s = e.target.closest("[data-gsub]");
    if (s) { G.sub = s.dataset.gsub; localStorage.setItem("inditaktor:goldSub", G.sub);
      G.root.querySelectorAll("#gsubs button").forEach(b => b.setAttribute("aria-pressed", b.dataset.gsub === G.sub)); G.chart?.remove(); G.chart = null; G.live = null; paint(); scrollTo(0, 0); return; }
    const t = e.target.closest("[data-gtf]");
    if (t) { G.tf = t.dataset.gtf; localStorage.setItem("inditaktor:goldTf", G.tf); G.root.querySelector("#gbody").innerHTML = vGrafik(); mountChart(); return; }
    const c = e.target.closest("[data-gcal]");
    if (c) { localStorage.setItem("inditaktor:goldCal", c.dataset.gcal); paint(); }
  });
  paint();
  // first load: quotes fast, then the rest
  loadQuotes().then(paint);
  Promise.all([loadMacro(), loadFlow(), loadCandles("1H"), loadCandles("1D"), loadCandles("1W")]).then(paint, paint);
  every(async () => { await loadQuotes(); if (G.sub === "grafik") G.live?.(G.q.okx?.price); else if (G.sub === "masa") paint(); }, 5000);
  every(async () => { await loadFlow(); if (["akis", "setup", "masa"].includes(G.sub)) paint(); }, 60000);
  every(async () => { await loadCandles("1H"); if (["setup", "masa"].includes(G.sub)) paint(); }, 60000);
  every(async () => { await Promise.all([loadMacro(), loadCandles("1D"), loadCandles("1W")]); if (G.sub !== "grafik") paint(); }, 300000);
}
export function unmountGold() {
  G.timers.forEach(clearInterval); G.timers = [];
  G.chart?.remove(); G.chart = null; G.live = null; G.root = null;
}
