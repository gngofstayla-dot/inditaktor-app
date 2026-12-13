// INDITAKTOR strategy engine - a line-by-line port of inditaktor/strategies.py
// (trend_breakout, 1d) and inditaktor/backtest.py (simulate, stats).
// Runs entirely in the browser on Binance public spot data. Never places orders.

export const SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT",
  "DOGEUSDT", "AVAXUSDT", "LINKUSDT", "ADAUSDT", "LTCUSDT"];

export const CFG = {
  start: Date.UTC(2022, 0, 1),
  donchian: 20, stopAtr: 2.0, trailAtr: 3.0, emaBias: 100, atrN: 14,
  fee: 0.0005, slip: 0.0002,        // per side
  oosFraction: 0.30,
};

// Gold and silver: Binance USDT-M TradFi perpetuals. Researched on 2000-2026 daily futures data:
// long-only with the metal's own EMA100 filter; shorts lost money on both, so they are disabled.
export const METALS = ["XAUUSDT", "XAGUSDT"];
export const METAL_INFO = {
  XAUUSDT: { name: "Altın", unit: "ons", evidence: "strong",
    res: { trades: 122, win: 45.1, avgR: 0.891, pf: 2.88, totalR: 108.7, oosAvgR: 0.832, randomR: 0.397, randomP95: 0.744, grid: "36/36", gridPF: 2.42, losingYears: 7, years: 26, shortR: -0.397 } },
  XAGUSDT: { name: "Gümüş", unit: "ons", evidence: "weak",
    res: { trades: 139, win: 38.8, avgR: 0.425, pf: 1.74, totalR: 59.1, oosAvgR: 0.779, randomR: 0.332, randomP95: 0.88, grid: "36/36", gridPF: 1.60, losingYears: 11, years: 26, shortR: -0.143 } },
};
const isMetal = s => METALS.includes(s);
// Symbols added by search. Binance USDT-M TradFi contracts (stocks, commodities) load from fapi
// with weekday bars only; everything else is Binance spot.
const FAPI_SYMS = new Set(METALS);
const useFapi = s => FAPI_SYMS.has(s);

const API = "https://data-api.binance.vision/api/v3";
const FAPI = "https://fapi.binance.com/fapi/v1";
export const DAY = 86_400_000;

// ---------------------------------------------------------------- data
export async function loadDaily(sym, { force = false } = {}) {
  const key = "inditaktor:k1d:" + sym;
  let rows = [];
  if (!force) {
    try { rows = JSON.parse(localStorage.getItem(key))?.rows || []; } catch { rows = []; }
  }
  const now = Date.now();
  let lastClosed = Math.floor(now / DAY) * DAY - DAY;       // open time of the last closed day
  const fa = useFapi(sym);
  if (fa) while ([0, 6].includes(new Date(lastClosed).getUTCDay())) lastClosed -= DAY;
  if (!rows.length || rows[rows.length - 1][0] < lastClosed) {
    let start = rows.length ? rows[rows.length - 1][0] + DAY : CFG.start;
    const url = fa ? `${FAPI}/klines` : `${API}/klines`, lim = fa ? 1500 : 1000;
    for (;;) {
      const r = await fetch(`${url}?symbol=${sym}&interval=1d&startTime=${start}&limit=${lim}`);
      if (!r.ok) throw new Error(`${sym}: HTTP ${r.status}`);
      const d = await r.json();
      for (const k of d) {
        if (k[0] + DAY > now) continue;                                   // still-open day
        if (fa && [0, 6].includes(new Date(k[0]).getUTCDay())) continue;   // TradFi: weekday bars, as researched
        rows.push([k[0], +k[1], +k[2], +k[3], +k[4]]);
      }
      if (d.length < lim) break;
      start = d[d.length - 1][0] + DAY;
    }
    const seen = new Set();
    rows = rows.filter(r => !seen.has(r[0]) && seen.add(r[0])).sort((a, b) => a[0] - b[0]);
    try { localStorage.setItem(key, JSON.stringify({ rows })); } catch { /* storage full: fine */ }
  }
  return rows.filter(r => r[0] >= CFG.start);
}

export async function livePrices(symbols) {
  const spot = symbols.filter(s => !useFapi(s)), met = symbols.filter(useFapi);
  const out = {};
  const jobs = [];
  if (spot.length) jobs.push(fetch(`${API}/ticker/price?symbols=${encodeURIComponent(JSON.stringify(spot))}`)
    .then(r => { if (!r.ok) throw new Error(`price HTTP ${r.status}`); return r.json(); })
    .then(a => a.forEach(x => { out[x.symbol] = +x.price; })));
  for (const s of met) jobs.push(fetch(`${FAPI}/ticker/price?symbol=${s}`).then(r => r.ok ? r.json() : null)
    .then(x => { if (x) out[s] = +x.price; }).catch(() => {}));
  await Promise.all(jobs);
  return out;
}

// Binance USDT-M futures order minimums (needed to short). Fallback = values read 2026-12-11.
const RULES_FALLBACK = {
  BTCUSDT: [50, 0.001], ETHUSDT: [20, 0.001], SOLUSDT: [5, 0.01], BNBUSDT: [5, 0.01], XRPUSDT: [5, 0.1],
  DOGEUSDT: [5, 1], AVAXUSDT: [5, 1], LINKUSDT: [20, 0.01], ADAUSDT: [5, 1], LTCUSDT: [20, 0.001],
  XAUUSDT: [5, 0.001], XAGUSDT: [5, 0.001],
};
export async function futuresRules(symbols) {
  const key = "inditaktor:rules";
  try {
    const c = JSON.parse(localStorage.getItem(key));
    if (c && Date.now() - c.at < DAY && symbols.every(s => c.rules[s])) return c.rules;
  } catch { /* ignore */ }
  const rules = Object.fromEntries(symbols.map(s => [s, { minN: RULES_FALLBACK[s][0], step: RULES_FALLBACK[s][1], live: false }]));
  try {
    const r = await fetch("https://fapi.binance.com/fapi/v1/exchangeInfo");
    if (r.ok) {
      for (const x of (await r.json()).symbols) {
        if (!rules[x.symbol]) continue;
        const mn = x.filters.find(f => f.filterType === "MIN_NOTIONAL"), lot = x.filters.find(f => f.filterType === "MARKET_LOT_SIZE");
        if (mn && lot) rules[x.symbol] = { minN: +mn.notional, step: +lot.stepSize, live: true };
      }
      localStorage.setItem(key, JSON.stringify({ at: Date.now(), rules }));
    }
  } catch { /* offline or blocked: fallback values */ }
  return rules;
}

// ---------------------------------------------------------------- indicators
// pandas .ewm(alpha, adjust=False, min_periods=minP).mean()
function ewm(x, alpha, minP) {
  const out = new Array(x.length).fill(NaN);
  let y = NaN, cnt = 0;
  for (let i = 0; i < x.length; i++) {
    y = cnt === 0 ? x[i] : (1 - alpha) * y + alpha * x[i];
    cnt++;
    if (cnt >= minP) out[i] = y;
  }
  return out;
}
const ema = (x, n) => ewm(x, 2 / (n + 1), n);

function atr(h, l, c, n) {
  const tr = h.map((_, i) => i === 0 ? h[i] - l[i]
    : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  return ewm(tr, 1 / n, n);
}

function rollingPrev(x, n, fn) {   // fn over x[i-n .. i-1]
  return x.map((_, i) => i < n ? NaN : fn(...x.slice(i - n, i)));
}

const sign = v => Number.isNaN(v) ? 0 : Math.sign(v);

// ---------------------------------------------------------------- strategy
export function prepare(rows, btcBiasByTime) {
  const t = rows.map(r => r[0]), o = rows.map(r => r[1]), h = rows.map(r => r[2]),
        l = rows.map(r => r[3]), c = rows.map(r => r[4]);
  const a = atr(h, l, c, CFG.atrN);
  const e = ema(c, CFG.emaBias);
  const bias = c.map((v, i) => sign(v - e[i]));
  const hh = rollingPrev(h, CFG.donchian, Math.max);
  const ll = rollingPrev(l, CFG.donchian, Math.min);
  const btc = btcBiasByTime ? t.map(x => btcBiasByTime.get(x) ?? 0) : bias;
  return { t, o, h, l, c, a, e, bias, hh, ll, btc, n: rows.length };
}

export function signals(p, longOnly = false) {
  const sig = [];
  for (let i = 0; i < p.n; i++) {
    if (Number.isNaN(p.a[i]) || Number.isNaN(p.hh[i])) continue;
    const b = p.bias[i];
    if (p.c[i] > p.hh[i] && b > 0 && p.btc[i] > 0)
      sig.push({ i, side: 1, stop: p.c[i] - CFG.stopAtr * p.a[i] });
    else if (!longOnly && p.c[i] < p.ll[i] && b < 0 && p.btc[i] < 0)
      sig.push({ i, side: -1, stop: p.c[i] + CFG.stopAtr * p.a[i] });
  }
  return sig;
}

export function simulate(sym, p, sig) {
  const trades = [];
  let busy = -1;
  const costSide = CFG.fee + CFG.slip;
  for (const s of sig) {
    const { i, side } = s;
    if (i <= busy || i + 1 >= p.n) continue;
    const j = i + 1;
    const entry = p.o[j] * (1 + side * CFG.slip);
    const risk = (entry - s.stop) * side;
    if (risk <= 0) continue;
    let cur = s.stop, best = entry, realized = 0, exitK = null, reason = null;
    const path = [];                                  // stop level in force on each bar
    for (let k = j; k < p.n; k++) {
      path.push(cur);
      if ((side === 1 && p.l[k] <= cur) || (side === -1 && p.h[k] >= cur)) {
        let px = cur;
        if (k > j && ((side === 1 && p.o[k] < cur) || (side === -1 && p.o[k] > cur))) px = p.o[k];
        realized += (px - entry) * side / risk;
        exitK = k; reason = "stop";
        break;
      }
      best = side === 1 ? Math.max(best, p.c[k]) : Math.min(best, p.c[k]);
      const ts = best - side * CFG.trailAtr * p.a[k];
      cur = side === 1 ? Math.max(cur, ts) : Math.min(cur, ts);
    }
    if (exitK === null) {
      exitK = p.n - 1; reason = "open";
      realized += (p.c[p.n - 1] - entry) * side / risk;
    }
    const costR = 2 * costSide * entry / risk;
    trades.push({ symbol: sym, side, entry, stop0: s.stop, risk, stop: cur, best,
      entryTime: p.t[j], exitTime: p.t[exitK], exitPx: reason === "open" ? null : realized * risk * side + entry,
      R: realized - costR, costR, bars: exitK - j, reason, j, exitK, path });
    busy = exitK;
  }
  // a signal on the last closed candle -> entry at today's open (not in the data yet)
  const last = sig[sig.length - 1];
  const pending = last && last.i === p.n - 1 && last.i > busy ? last : null;
  return { trades, pending };
}

// next-candle trigger levels for a coin that is flat
export function triggers(p) {
  const n = p.n;
  const hi = Math.max(...p.h.slice(n - CFG.donchian, n));
  const lo = Math.min(...p.l.slice(n - CFG.donchian, n));
  return { hi, lo, bias: p.bias[n - 1], btc: p.btc[n - 1], atr: p.a[n - 1] };
}

// ---------------------------------------------------------------- stats
export function stats(trades, riskPct = 0.5) {
  if (!trades.length) return { trades: 0 };
  const r = trades.map(x => x.R);
  const wins = r.filter(x => x > 0).reduce((a, b) => a + b, 0);
  const losses = -r.filter(x => x < 0).reduce((a, b) => a + b, 0);
  const sorted = [...trades].sort((a, b) => a.exitTime - b.exitTime);
  let eq = 1, peak = 1, dd = 0, cumR = 0;
  const curve = [];
  for (const t of sorted) {
    eq *= 1 + riskPct / 100 * t.R;
    peak = Math.max(peak, eq);
    dd = Math.min(dd, eq / peak - 1);
    cumR += t.R;
    curve.push({ time: t.exitTime, cumR, eq, t });
  }
  const years = Math.max((sorted[sorted.length - 1].exitTime - Math.min(...trades.map(x => x.entryTime))) / (365.25 * DAY), 0.1);
  return {
    trades: r.length,
    winRate: r.filter(x => x > 0).length / r.length * 100,
    avgR: r.reduce((a, b) => a + b, 0) / r.length,
    pf: losses ? wins / losses : Infinity,
    totalR: r.reduce((a, b) => a + b, 0),
    maxDD: dd * 100,
    cagr: (Math.pow(eq, 1 / years) - 1) * 100,
    perMonth: r.length / years / 12,
    curve,
  };
}

// ---------------------------------------------------------------- search any market
const KIND = { EQUITY: "Hisse", KR_EQUITY: "Hisse", HK_EQUITY: "Hisse", CN_EQUITY: "Hisse", TW_EQUITY: "Hisse",
  COMMODITY: "Emtia", INDEX: "Endeks", FX: "Döviz" };
// [{s, base, kind, src}] - Binance spot USDT pairs + USDT-M TradFi perpetuals. Cached for a day.
export async function marketList() {
  const key = "inditaktor:markets2";
  try {
    const c = JSON.parse(localStorage.getItem(key));
    if (c && Date.now() - c.at < DAY && c.list.length > 100) { c.list.filter(x => x.src === "fapi").forEach(x => FAPI_SYMS.add(x.s)); return c.list; }
  } catch { /* ignore */ }
  const list = [];
  const [sp, fu] = await Promise.allSettled([
    fetch(`${API}/exchangeInfo?permissions=SPOT`).then(r => r.json()),
    fetch(`${FAPI}/exchangeInfo`).then(r => r.json()),
  ]);
  if (fu.status === "fulfilled") for (const x of fu.value.symbols) {
    if (x.status !== "TRADING" || !/PERPETUAL$/.test(x.contractType) || !KIND[x.underlyingType]) continue;
    list.push({ s: x.symbol, base: x.baseAsset, kind: KIND[x.underlyingType], src: "fapi" });
  }
  if (sp.status === "fulfilled") for (const x of sp.value.symbols) {
    if (x.status !== "TRADING" || x.quoteAsset !== "USDT" || list.some(y => y.s === x.symbol)) continue;
    if (/^(USDC|FDUSD|TUSD|USDP|DAI|EUR|AEUR|EURI|USD1|XUSD|BFUSD|RLUSD)$/.test(x.baseAsset)) continue;   // stablecoins
    list.push({ s: x.symbol, base: x.baseAsset, kind: "Kripto", src: "spot" });
  }
  list.filter(x => x.src === "fapi").forEach(x => FAPI_SYMS.add(x.s));
  if (list.length > 100) try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), list })); } catch { /* full */ }
  return list;
}
export const registerFapi = syms => syms.forEach(s => FAPI_SYMS.add(s));

// Run the system rules on a symbol the user picked. Crypto: same rules as the tested list
// (BTC filter, both sides). TradFi: own EMA100 filter, long only (as researched on metals).
export async function analyzeSymbol(sym, btcBiasMap, { force = false } = {}) {
  const fa = useFapi(sym);
  const p = prepare(await loadDaily(sym, { force }), fa ? null : btcBiasMap);
  if (p.n < 30) throw new Error("Yeterli veri yok");
  const { trades, pending } = simulate(sym, p, signals(p, fa));
  return { p, trades, pending, open: trades.find(t => t.reason === "open") || null, trig: triggers(p),
    lastClose: p.c[p.n - 1], lastTime: p.t[p.n - 1], metal: fa, custom: true, st: stats(trades), days: p.n };
}

// Direction per timeframe: last closed candle vs EMA50. Cached 5 minutes.
const TF_MS = { "1w": 7 * DAY, "1d": DAY, "4h": 4 * 3600e3, "1h": 3600e3, "30m": 1800e3, "15m": 900e3 };
const tfCache = new Map();
export async function tfDirections(sym) {
  const key = sym, c = tfCache.get(key);
  if (c && Date.now() - c.at < 300e3) return c.out;
  const base = useFapi(sym) ? `${FAPI}/klines` : `${API}/klines`;
  const out = {};
  await Promise.all(Object.keys(TF_MS).map(async tf => {
    try {
      const d = await (await fetch(`${base}?symbol=${sym}&interval=${tf}&limit=200`)).json();
      const rows = d.filter(k => k[0] + TF_MS[tf] <= Date.now()).map(k => +k[4]);
      const e = ema(rows, 50), n = rows.length;
      if (n < 51) return;
      out[tf] = { dir: Math.sign(rows[n - 1] - e[n - 1]), dist: (rows[n - 1] / e[n - 1] - 1) * 100 };
    } catch { /* leave out */ }
  }));
  tfCache.set(key, { at: Date.now(), out });
  return out;
}

// ---------------------------------------------------------------- run everything
export async function runAll({ force = false, onProgress } = {}) {
  const raw = {};
  let done = 0;
  await Promise.all(SYMBOLS.map(async s => {
    raw[s] = await loadDaily(s, { force });
    onProgress?.(++done, SYMBOLS.length);
  }));
  const btcP = prepare(raw.BTCUSDT, null);
  const btcBias = new Map(btcP.t.map((t, i) => [t, btcP.bias[i]]));
  const perSymbol = {};
  let all = [];
  for (const s of SYMBOLS) {
    const p = s === "BTCUSDT" ? btcP : prepare(raw[s], btcBias);
    const sig = signals(p);
    const { trades, pending } = simulate(s, p, sig);
    perSymbol[s] = { p, trades, pending, open: trades.find(t => t.reason === "open") || null,
      trig: triggers(p), lastClose: p.c[p.n - 1], lastTime: p.t[p.n - 1] };
    all = all.concat(trades);
  }
  // metals: own EMA100 filter (no BTC), long only. A failed metal feed must not break the crypto view.
  let metalTrades = [];
  await Promise.all(METALS.map(async s => {
    try {
      const p = prepare(await loadDaily(s, { force }), null);
      if (p.n < CFG.emaBias + 5) return;
      const { trades, pending } = simulate(s, p, signals(p, true));
      perSymbol[s] = { p, trades, pending, open: trades.find(t => t.reason === "open") || null,
        trig: triggers(p), lastClose: p.c[p.n - 1], lastTime: p.t[p.n - 1], metal: true };
      metalTrades = metalTrades.concat(trades);
    } catch { /* leave the metal out */ }
  }));
  return { perSymbol, trades: all, metalTrades, btcBias: btcP.bias[btcP.n - 1], asOf: btcP.t[btcP.n - 1], btcBiasMap: btcBias };
}
