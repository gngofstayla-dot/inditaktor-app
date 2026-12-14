import { SYMBOLS, METALS, METAL_INFO, CFG, runAll, livePrices, stats, futuresRules, DAY,
  marketList, analyzeSymbol, registerFapi, tfDirections } from "./engine.js?v=14";
import { createChart } from "./chart.js?v=14";
import { mountGold, unmountGold } from "./gold.js?v=14";

const ALL = [...SYMBOLS, ...METALS];
// user's own symbols (search): [{s, base, kind, src}]
const loadWatch = () => { try { return JSON.parse(localStorage.getItem("inditaktor:watch")) || []; } catch { return []; } };
const saveWatch = () => localStorage.setItem("inditaktor:watch", JSON.stringify(S.watch));
// Yahoo tickers for the notifier (GitHub servers can't reach Binance futures)
const YAHOO = { XAU: "GC=F", XAG: "SI=F", XPT: "PL=F", XPD: "PA=F", COPPER: "HG=F", CL: "CL=F", BZ: "BZ=F",
  NATGAS: "NG=F", SAMSUNG: "005930.KS", SKHYNIX: "000660.KS", HYUNDAI: "005380.KS", BRKB: "BRK-B" };
const notifierName = w => w.src === "spot" ? w.s : (YAHOO[w.base] || w.base);

const $ = s => document.querySelector(s);
const view = $("#view");
const LS = "inditaktor:";
const S = {
  tab: "islemler",
  detail: null,                 // symbol shown in the detail sheet
  res: null,
  rules: null,
  prices: {},
  priceTime: null,
  error: null,
  balance: +localStorage.getItem(LS + "balance") || 1000,
  risk: +localStorage.getItem(LS + "risk") || 0.5,
  lev: +localStorage.getItem(LS + "lev") || 2,
  chartSym: localStorage.getItem(LS + "chartSym") || "BTCUSDT",
  chartState: {},               // per-symbol view state (zoom, scroll, tool, overlays) kept across re-renders
  chart: null,
  watch: loadWatch(),
  search: null,                 // {q, kind} while the search screen is open
  markets: null,
  robot: { open: false, data: null, err: null, loading: false, fetched: 0, edit: false },
};
registerFapi(S.watch.filter(w => w.src === "fapi").map(w => w.s));
const watchSyms = () => S.watch.map(w => w.s).filter(s => !ALL.includes(s));
const MMR = 0.005;              // approx. maintenance margin rate for the liquidation estimate

// ---------------------------------------------------------------- format
const fmt = x => x == null || Number.isNaN(x) ? "–"
  : x >= 100 ? x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  : x >= 1 ? x.toFixed(4) : x.toFixed(6);
const fR = (x, d = 2) => (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(d) + "R";
const fPct = (x, d = 1) => (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(d) + "%";
const fDate = t => { const d = new Date(t); return `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}`; };
const fUsd = (x, sign = false) => (sign ? (x >= 0 ? "+" : "−") : "") + Math.abs(x).toLocaleString("en-US", { maximumFractionDigits: Math.abs(x) >= 100 ? 0 : 2 }) + " USDT";
const coin = s => METAL_INFO[s] ? METAL_INFO[s].name : (S.watch.find(w => w.s === s)?.base ?? s.replace("USDT", ""));
// coin avatar: brand-like colour per symbol, otherwise a stable hue from the name
const AV = { BTC: "#f7931a", ETH: "#627eea", SOL: "#9945ff", BNB: "#e0a800", XRP: "#5b6b82", DOGE: "#c2a633", AVAX: "#e84142",
  LINK: "#2a5ada", ADA: "#3468d1", LTC: "#7d8aa0", XAUUSDT: "#c9a227", XAGUSDT: "#9aa3ad" };
const avColor = s => AV[s] || AV[s.replace("USDT", "")] || `hsl(${[...s].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 360} 55% 48%)`;
const avatar = (s, sm) => `<span class="av${sm ? " sm" : ""}" style="--c:${avColor(s)}">${METAL_INFO[s] ? (s === "XAUUSDT" ? "Au" : "Ag") : coin(s).slice(0, 1)}</span>`;
const evBadge = s => METAL_INFO[s] ? (METAL_INFO[s].evidence === "strong"
  ? `<span class="badge ev-strong">GÜÇLÜ KANIT</span>` : `<span class="badge ev-weak">ZAYIF KANIT</span>`) : "";
// typical / widest initial stop (%) from the 2000-2026 metal research (Binance history is too short)
const METAL_STOPS = { XAUUSDT: [2.27, 6.35], XAGUSDT: [3.47, 8.85] };
const cls = x => x >= 0 ? "pos" : "negc";
const sideBadge = side => side === 1 ? `<span class="badge long">LONG</span>` : `<span class="badge short">SHORT</span>`;
const price = s => S.prices[s] ?? S.res?.perSymbol[s]?.lastClose;
const riskUsd = () => S.balance * S.risk / 100;
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const floorStep = (q, step) => Math.floor(q / step + 1e-9) * step;
const ICON = {
  back: `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  chev: `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  ok: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  no: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
};

// ---------------------------------------------------------------- data
async function refreshAll(force = false) {
  const btn = $("#refresh");
  btn.classList.add("spin");
  S.error = null;
  try {
    const [res, rules] = await Promise.all([
      runAll({ force, onProgress: (d, n) => setStatus(`Veri ${d}/${n}`) }),
      futuresRules(ALL),
    ]);
    await Promise.all(watchSyms().map(s => addCustom(s, res, force)));
    S.res = res; S.rules = rules;
    await refreshPrices();
  } catch (e) {
    S.error = String(e.message || e);
  }
  btn.classList.remove("spin");
  render();
}

async function addCustom(sym, res = S.res, force = false) {
  try { res.perSymbol[sym] = await analyzeSymbol(sym, res.btcBiasMap, { force }); }
  catch (e) { res.perSymbol[sym] = null; }
}

async function refreshPrices() {
  try {
    S.prices = { ...S.prices, ...(await livePrices([...ALL, ...watchSyms().filter(s => S.res?.perSymbol[s])])) };
    S.priceTime = new Date();
  } catch (e) { /* keep last prices */ }
  updateStatus();
}

function setStatus(t) { $("#status").textContent = t; }
function updateStatus() {
  if (S.error) return setStatus("Bağlantı hatası");
  if (!S.res) return setStatus("Yükleniyor…");
  const p = S.priceTime ? S.priceTime.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }) : "–";
  setStatus(`Canlı ${p}`);
  $("#status").title = `Son günlük kapanış ${fDate(S.res.asOf + DAY)}`;
}

// position metrics for an open trade at the live price
function metrics(t) {
  const px = price(t.symbol);
  return {
    px,
    openR: (px - t.entry) * t.side / t.risk,
    lockR: (t.stop - t.entry) * t.side / t.risk,
    room: (px - t.stop) * t.side / px * 100,
    days: Math.round((Date.now() - t.entryTime) / DAY),
  };
}

// minimum balance so that a position sized at S.risk reaches the exchange's minimum order
function need(sym) {
  const r = S.rules[sym], px = price(sym);
  const minOrder = Math.max(r.minN, r.step * px);
  const stops = S.res.perSymbol[sym].trades.map(t => t.risk / t.entry * 100);
  const [typ, worst] = METAL_STOPS[sym] || [median(stops), Math.max(...stops)];
  return { minOrder, typ, worst, balTyp: minOrder * typ / S.risk, balWorst: minOrder * worst / S.risk };
}

// order sizing for entering now with a given stop
function size(sym, side, stop) {
  const px = price(sym), r = S.rules[sym];
  const dist = (px - stop) * side;
  if (dist <= 0) return null;
  const stopPct = dist / px * 100;
  const qty = floorStep(riskUsd() / dist, r.step);
  const notional = qty * px;
  const minOrder = Math.max(r.minN, r.step * px);
  const liq = side === -1 ? px * (1 + 1 / S.lev - MMR) : px * (1 - 1 / S.lev + MMR);
  const liqBeforeStop = side === -1 ? liq <= stop : liq >= stop;
  return { px, stopPct, qty, notional, margin: notional / S.lev, realRisk: qty * dist, ok: notional >= minOrder && qty > 0,
           minOrder, liq, liqBeforeStop, decimals: Math.max(0, -Math.floor(Math.log10(r.step))) };
}

// ---------------------------------------------------------------- small charts
function sparkline(p, t, width = 300, height = 44) {
  const from = Math.max(0, p.n - 60);
  const xs = p.c.slice(from);
  const stopAt = k => (t && k >= t.j && k - t.j < t.path.length) ? t.path[k - t.j] : null;
  const st = xs.map((_, i) => stopAt(from + i));
  const all = [...xs, ...st.filter(v => v != null), ...(t ? [t.stop] : [])];
  const lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.08 || 1;
  const X = i => i / (xs.length - 1) * width, Y = v => height - 2 - (v - lo + pad) / (hi - lo + 2 * pad) * (height - 4);
  const d = xs.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("");
  let sd = "", started = false;
  st.forEach((v, i) => { if (v == null) { started = false; return; } sd += `${started ? "H" + X(i).toFixed(1) + "V" : "M" + X(i).toFixed(1) + ","}${Y(v).toFixed(1)}`; started = true; });
  if (started) sd += `H${width}`;
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
    ${sd ? `<path d="${sd}" fill="none" stroke="var(--short)" stroke-width="1.5" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>` : ""}
    <path d="${d}" fill="none" stroke="var(--series)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}

function niceTicks(min, max, count = 4) {
  const span = max - min || 1, step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0);
  const out = [];
  for (let v = Math.floor(min / step) * step; v < max + step - 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

// Generic time chart: one y axis, crosshair + tooltip. series: {name, values, color, width, dash}
function timeChart(el, { times, series, hlines = [], H = 220, yFmt = v => v, tipRows }) {
  if (!el) return;
  const W = Math.max(300, el.clientWidth), m = { l: 52, r: 10, t: 10, b: 24 };
  const vals = series.flatMap(s => s.values.filter(v => v != null && !Number.isNaN(v))).concat(hlines.map(h => h.v));
  const vMin = Math.min(...vals), vMax = Math.max(...vals);
  const ticks = niceTicks(vMin, vMax);
  const lo = Math.min(vMin, ticks[0]), hi = Math.max(vMax, ticks[ticks.length - 1]);
  const x0 = times[0], x1 = times[times.length - 1];
  const X = t => m.l + (t - x0) / (x1 - x0 || 1) * (W - m.l - m.r);
  const Y = v => m.t + (hi - v) / (hi - lo || 1) * (H - m.t - m.b);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
  for (const v of ticks) {
    svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--${v === 0 ? "axis" : "grid"})" stroke-width="1"/>`;
    svg += `<text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="11" fill="var(--ink-2)">${yFmt(v)}</text>`;
  }
  const span = x1 - x0;
  if (span > 500 * DAY) {
    for (let y = new Date(x0).getUTCFullYear() + 1; Date.UTC(y, 0, 1) < x1; y++)
      svg += `<text x="${X(Date.UTC(y, 0, 1))}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--ink-2)">${y}</text>`;
  } else {
    const ay = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];
    const d = new Date(x0); const y = d.getUTCFullYear();
    const stepM = span > 200 * DAY ? 2 : 1;
    for (let mo = d.getUTCMonth() + 1; Date.UTC(y, mo, 1) < x1; mo += stepM) {
      const t = Date.UTC(y, mo, 1);
      svg += `<text x="${X(t)}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--ink-2)">${ay[new Date(t).getUTCMonth()]}</text>`;
    }
  }
  for (const h of hlines)
    svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(h.v)}" y2="${Y(h.v)}" stroke="${h.color}" stroke-width="1" stroke-dasharray="2 3"/>`;
  for (const s of series) {
    let d = "", pen = false;
    s.values.forEach((v, i) => {
      if (v == null || Number.isNaN(v)) { pen = false; return; }
      d += `${pen ? "L" : "M"}${X(times[i]).toFixed(1)},${Y(v).toFixed(1)}`; pen = true;
    });
    svg += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width || 2}" ${s.dash ? `stroke-dasharray="${s.dash}"` : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  svg += `<line class="xh" y1="${m.t}" y2="${H - m.b}" stroke="var(--axis)" stroke-width="1" visibility="hidden"/>`;
  svg += `<circle class="xd" r="4.5" fill="${series[0].color}" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>`;
  svg += `</svg><div class="tip"></div>`;
  el.innerHTML = svg;
  const sv = el.querySelector("svg"), xh = el.querySelector(".xh"), xd = el.querySelector(".xd"), tip = el.querySelector(".tip");
  const move = ev => {
    const r = sv.getBoundingClientRect();
    const t = x0 + ((ev.clientX - r.left) / r.width * W - m.l) / (W - m.l - m.r) * (x1 - x0);
    let i = 0, best = Infinity;
    times.forEach((tt, k) => { const dd = Math.abs(tt - t); if (dd < best) { best = dd; i = k; } });
    const v0 = series[0].values[i];
    if (v0 == null) return;
    const cx = X(times[i]), cy = Y(v0);
    xh.setAttribute("x1", cx); xh.setAttribute("x2", cx); xh.setAttribute("visibility", "visible");
    xd.setAttribute("cx", cx); xd.setAttribute("cy", cy); xd.setAttribute("visibility", "visible");
    tip.innerHTML = tipRows(i);
    tip.style.display = "block";
    const left = cx / W * r.width;
    tip.style.left = Math.min(Math.max(0, left - tip.offsetWidth / 2), r.width - tip.offsetWidth) + "px";
    tip.style.top = Math.max(0, cy / H * r.height - tip.offsetHeight - 12) + "px";
  };
  const leave = () => { xh.setAttribute("visibility", "hidden"); xd.setAttribute("visibility", "hidden"); tip.style.display = "none"; };
  sv.addEventListener("pointermove", move);
  sv.addEventListener("pointerdown", move);
  sv.addEventListener("pointerleave", leave);
}

const legend = items => `<div class="legend">${items.map(i =>
  `<span><i style="border-top:2px ${i.dash ? "dashed" : "solid"} ${i.color}"></i>${i.name}</span>`).join("")}</div>`;

// ---------------------------------------------------------------- İşlemler
function viewIslemler() {
  const R = S.res, ps = R.perSymbol;
  const up = R.btcBias > 0, down = R.btcBias < 0;
  const open = SYMBOLS.map(s => ps[s].open).filter(Boolean).map(t => ({ t, ...metrics(t) })).sort((a, b) => b.lockR - a.lockR);
  const sumOpen = open.reduce((a, o) => a + o.openR, 0), sumLock = open.reduce((a, o) => a + o.lockR, 0);
  let h = `<section class="hero ${up ? "is-long" : down ? "is-short" : ""}">
    <div class="hero-k">Piyasa yönü · BTC günlük</div>
    <div class="hero-dir">${up ? "YUKARI" : down ? "AŞAĞI" : "NÖTR"}<span class="hero-arrow">${up ? "↗" : down ? "↘" : "→"}</span></div>
    <div class="hero-sub">${up ? "BTC EMA100'ün üstünde. Sistem yalnızca <b>LONG</b> açar." : down ? "BTC EMA100'ün altında. Sistem yalnızca <b>SHORT</b> açar." : "BTC EMA100 üzerinde. Yeni işlem yok."}</div>
    ${open.length ? `<div class="hero-stats">
      <div class="hs main"><span>Açık kâr</span><b class="${cls(sumOpen)}">${fR(sumOpen, 1)}</b><em>${fUsd(sumOpen * riskUsd(), true)}</em></div>
      <div class="hs"><span>İşlem</span><b>${open.length}</b><em>açık</em></div>
      <div class="hs"><span>Kilitli</span><b class="${cls(sumLock)}">${fR(sumLock, 1)}</b><em>${fUsd(sumLock * riskUsd(), true)}</em></div>
    </div>` : ""}
  </section>`;
  if (open.length) h += `<div class="small muted note">USDT karşılıkları ${fUsd(S.balance)} bakiye ve %${S.risk} risk içindir. Sinyal günlük kapanışta (03:00 TR) oluşur.</div>`;

  const pend = SYMBOLS.filter(s => ps[s].pending);
  if (pend.length) {
    h += `<h2>Yeni sinyal · bugün açılış</h2>`;
    for (const s of pend) {
      const g = ps[s].pending, px = price(s), stopPct = Math.abs(px - g.stop) / px * 100;
      h += `<button class="card pos-card tap" data-sym="${s}"><div class="row1">${avatar(s)}<span class="sym">${coin(s)}</span>${sideBadge(g.side)}<span class="badge new">YENİ</span><span class="chev">${ICON.chev}</span></div>
        <div class="kv"><div><span>Giriş ≈</span><b>${fmt(px)}</b></div><div><span>İlk stop</span><b>${fmt(g.stop)}</b></div><div><span>Stop mesafesi</span><b>${stopPct.toFixed(2)}%</b></div></div></button>`;
    }
  }

  h += `<h2>Açık işlemler · ${open.length}</h2>`;
  if (!open.length) h += `<div class="card muted">Sistem şu an hiçbir coinde pozisyonda değil.</div>`;
  for (const o of open) {
    const hit = o.room <= 0, p = ps[o.t.symbol].p;
    h += `<button class="card pos-card tap" data-sym="${o.t.symbol}"><div class="row1">${avatar(o.t.symbol)}<span class="sym">${coin(o.t.symbol)}</span>${sideBadge(o.t.side)}
      ${hit ? `<span class="badge warn">⚠ STOP GEÇİLDİ</span>` : ""}<span class="big-r ${cls(o.openR)}">${fR(o.openR)}<em>${fUsd(o.openR * riskUsd(), true)}</em></span><span class="chev">${ICON.chev}</span></div>
      ${sparkline(p, o.t)}
      <div class="kv">
        <div><span>Giriş</span><b>${fmt(o.t.entry)}</b></div>
        <div><span>Anlık fiyat</span><b>${fmt(o.px)}</b></div>
        <div><span>Güncel stop</span><b>${fmt(o.t.stop)}</b></div>
        <div><span>Stopta kilitli</span><b class="${cls(o.lockR)}">${fR(o.lockR)}</b></div>
        <div><span>Stopa uzaklık</span><b class="${hit ? "negc" : ""}">${Math.abs(o.room).toFixed(1)}%</b></div>
        <div><span>Süre</span><b>${o.days}. gün</b></div>
      </div></button>`;
  }
  if (open.length) h += legend([{ name: "Fiyat, son 60 gün", color: "var(--series)" }, { name: "İzleyen stop", color: "var(--short)", dash: true }]);

  const flat = SYMBOLS.filter(s => !ps[s].open && !ps[s].pending);
  if (flat.length) {
    h += `<h2>Pozisyon yok · tetik seviyeleri</h2><div class="card list">`;
    for (const s of flat) {
      const g = ps[s].trig, px = price(s);
      let txt;
      if (g.bias > 0 && g.btc > 0) txt = `LONG tetik: kapanış &gt; <b>${fmt(g.hi)}</b> (${fPct((g.hi / px - 1) * 100)})`;
      else if (g.bias < 0 && g.btc < 0) txt = `SHORT tetik: kapanış &lt; <b>${fmt(g.lo)}</b> (${fPct((g.lo / px - 1) * 100)})`;
      else txt = `Bekle: coin ve BTC trendi aynı yönde değil`;
      h += `<button class="flat tap" data-sym="${s}">${avatar(s, true)}<span class="sym">${coin(s)}</span><span class="num">${fmt(px)}</span><span class="chev">${ICON.chev}</span><span class="trg">${txt}</span></button>`;
    }
    h += `</div>`;
  }
  return h + metalSection();
}

// gold & silver: long only, own EMA100 filter
function metalSection() {
  const ps = S.res.perSymbol;
  const have = METALS.filter(s => ps[s]);
  let h = `<h2>Altın & Gümüş · yalnızca long</h2>`;
  if (!have.length) return h + `<div class="card muted">Altın/gümüş verisi şu an alınamadı.</div>`;
  for (const s of have) {
    const x = ps[s], px = price(s);
    if (x.open) {
      const m = metrics(x.open);
      h += `<button class="card pos-card tap" data-sym="${s}"><div class="row1">${avatar(s)}<span class="sym">${coin(s)}</span>${sideBadge(1)}${evBadge(s)}<span class="since">${m.days}. gün</span><span class="chev">${ICON.chev}</span></div>
        ${sparkline(x.p, x.open)}
        <div class="kv"><div><span>Giriş</span><b>${fmt(x.open.entry)}</b></div><div><span>Anlık fiyat</span><b>${fmt(m.px)}</b></div><div><span>Güncel stop</span><b>${fmt(x.open.stop)}</b></div>
        <div><span>Açık kâr</span><b class="${cls(m.openR)}">${fR(m.openR)}</b></div><div><span>Stopta kilitli</span><b class="${cls(m.lockR)}">${fR(m.lockR)}</b></div><div><span>Stopa uzaklık</span><b class="${m.room <= 0 ? "negc" : ""}">${Math.abs(m.room).toFixed(1)}%</b></div></div></button>`;
    } else if (x.pending) {
      h += `<button class="card pos-card tap" data-sym="${s}"><div class="row1">${avatar(s)}<span class="sym">${coin(s)}</span>${sideBadge(1)}<span class="badge new">YENİ</span>${evBadge(s)}<span class="chev">${ICON.chev}</span></div>
        <div class="kv"><div><span>Giriş ≈</span><b>${fmt(px)}</b></div><div><span>İlk stop</span><b>${fmt(x.pending.stop)}</b></div><div><span>Stop mesafesi</span><b>${(Math.abs(px - x.pending.stop) / px * 100).toFixed(2)}%</b></div></div></button>`;
    } else {
      const g = x.trig;
      const txt = g.bias > 0 ? `LONG tetik: kapanış &gt; <b>${fmt(g.hi)}</b> (${fPct((g.hi / px - 1) * 100)})`
        : `Bekle: fiyat EMA100'ün altında (${fmt(x.p.e[x.p.n - 1])}). Metallerde short açılmaz.`;
      h += `<button class="card pos-card tap" data-sym="${s}"><div class="row1">${avatar(s)}<span class="sym">${coin(s)}</span><span class="small muted">${fmt(px)} $</span>${evBadge(s)}<span class="chev">${ICON.chev}</span></div>
        ${sparkline(x.p, null)}<div class="small">${txt}</div></button>`;
    }
  }
  return h + `<div class="small muted note">Kaynak: Binance XAUUSDT / XAGUSDT vadeli. Hafta içi günlük kapanışlar kullanılır. Gümüşte kanıt zayıf: geçmiş testte rastgele girişten belirgin şekilde iyi değil.</div>`;
}

// ---------------------------------------------------------------- coin detail
function viewDetail(sym) {
  const ps = S.res.perSymbol[sym], p = ps.p, px = price(sym);
  const t = ps.open || null;
  const closed = ps.trades.filter(x => x.reason !== "open");
  const shown = t || closed[closed.length - 1];
  const trendUp = px > p.e[p.n - 1], dPct = (px / p.c[p.n - 1] - 1) * 100;
  const m0 = t ? metrics(t) : null;
  let h = `<div class="detail-head"><button class="icon-btn back" id="back" aria-label="Geri">${ICON.back}</button><span class="dh-k">Detay</span>${evBadge(sym)}</div>
  <section class="chart-hero">
    <div class="ch-top">${avatar(sym)}<div class="ch-name">${coin(sym)}</div><div class="ch-trend ${trendUp ? "pos" : "negc"}">${trendUp ? "TREND ↗" : "TREND ↘"}</div></div>
    <div class="ch-price">${fmt(px)}</div>
    <div class="ch-chg"><span class="${cls(dPct)}">${fPct(dPct, 2)}</span> son kapanıştan · USDT</div>
    <div class="ch-pos">${t ? `${sideBadge(t.side)}<span class="muted">${m0.days}. gün · giriş ${fmt(t.entry)}</span>`
      : ps.pending ? `${sideBadge(ps.pending.side)}<span class="badge new">YENİ</span><span class="muted">bugün açılışta giriş · ilk stop ${fmt(ps.pending.stop)}</span>`
      : `<span class="badge flat-b">POZİSYON YOK</span><span class="muted">tetik seviyeleri aşağıda</span>`}</div>
    ${t ? `<div class="hero-stats">
      <div class="hs main"><span>Açık kâr</span><b class="${cls(m0.openR)}">${fR(m0.openR)}</b><em>${fUsd(m0.openR * riskUsd(), true)}</em></div>
      <div class="hs"><span>Kilitli</span><b class="${cls(m0.lockR)}">${fR(m0.lockR, 1)}</b><em>${fUsd(m0.lockR * riskUsd(), true)}</em></div>
      <div class="hs"><span>Stopa</span><b class="${m0.room <= 0 ? "negc" : ""}">${Math.abs(m0.room).toFixed(1)}%</b><em>${fmt(t.stop)}</em></div>
    </div>` : ""}
  </section>`;

  h += `<div class="card"><div class="chart-wrap" id="dchart"></div><div id="dlegend"></div>
    <button class="open-chart" id="openchart">Mum grafiği ve çizim araçları ›</button></div>`;

  if (t) {
    const m = m0;
    h += `<h2>İşlem</h2><div class="card"><div class="kv">
      <div><span>Açılış</span><b>${fDate(t.entryTime)}</b></div>
      <div><span>Süre</span><b>${m.days} gün</b></div>
      <div><span>Giriş fiyatı</span><b>${fmt(t.entry)}</b></div>
      <div><span>İlk stop</span><b>${fmt(t.stop0)}</b></div>
      <div><span>İlk risk</span><b>${(t.risk / t.entry * 100).toFixed(1)}%</b></div>
      <div><span>En iyi kapanış</span><b>${fmt(t.best)}</b></div>
      <div><span>Güncel stop</span><b>${fmt(t.stop)}</b></div>
      <div><span>Stopa uzaklık</span><b class="${m.room <= 0 ? "negc" : ""}">${Math.abs(m.room).toFixed(1)}%</b></div>
      <div><span>Fiyat hareketi</span><b class="${cls((m.px / t.entry - 1) * t.side)}">${fPct((m.px / t.entry - 1) * 100)}</b></div>
      <div><span>Açık kâr</span><b class="${cls(m.openR)}">${fR(m.openR)}</b><em>${fUsd(m.openR * riskUsd(), true)}</em></div>
      <div><span>Stopta kilitli</span><b class="${cls(m.lockR)}">${fR(m.lockR)}</b><em>${fUsd(m.lockR * riskUsd(), true)}</em></div>
      <div><span>ATR(14)</span><b>${fmt(p.a[p.n - 1])}</b></div>
    </div><div class="small muted note">Stop her günlük kapanışta en iyi kapanışın 3 × ATR ${t.side === -1 ? "üstüne" : "altına"} çekilir; asla geri gitmez. Fiyat stopa değerse işlem kapanır.</div></div>`;
  } else {
    const g = ps.trig;
    h += `<h2>Tetik seviyeleri</h2><div class="card"><div class="kv">
      <div><span>20 gün en yüksek</span><b>${fmt(g.hi)}</b><em>${fPct((g.hi / px - 1) * 100)}</em></div>
      <div><span>20 gün en düşük</span><b>${fmt(g.lo)}</b><em>${fPct((g.lo / px - 1) * 100)}</em></div>
      <div><span>EMA100</span><b>${fmt(p.e[p.n - 1])}</b></div>
      <div><span>${ps.metal ? "Trend (EMA100)" : "Coin trendi"}</span><b>${g.bias > 0 ? "Yukarı" : g.bias < 0 ? "Aşağı" : "–"}</b></div>
      ${ps.metal ? `<div><span>Yön</span><b>Yalnızca long</b></div>` : `<div><span>BTC trendi</span><b>${g.btc > 0 ? "Yukarı" : g.btc < 0 ? "Aşağı" : "–"}</b></div>`}
      <div><span>Olası ilk stop</span><b>${(CFG.stopAtr * g.atr / px * 100).toFixed(1)}%</b></div>
    </div></div>`;
  }

  const st = stats(ps.trades, S.risk);
  const sh = ps.trades.filter(x => x.side === -1), lg = ps.trades.filter(x => x.side === 1);
  const tot = a => a.reduce((x, y) => x + y.R, 0);
  if (ps.metal) h += metalResearch(sym);
  else h += `<h2>Geçmiş test · 2022'den beri</h2><div class="card"><div class="kv">
    <div><span>İşlem</span><b>${st.trades}</b></div>
    <div><span>Kazanma</span><b>${st.trades ? st.winRate.toFixed(0) + "%" : "–"}</b></div>
    <div><span>Toplam</span><b class="${cls(st.totalR || 0)}">${st.trades ? fR(st.totalR, 1) : "–"}</b></div>
    <div><span>Short</span><b class="${cls(tot(sh))}">${fR(tot(sh), 1)}</b><em>${sh.length} işlem</em></div>
    <div><span>Long</span><b class="${cls(tot(lg))}">${fR(tot(lg), 1)}</b><em>${lg.length} işlem</em></div>
    <div><span>Ort. süre</span><b>${st.trades ? Math.round(ps.trades.reduce((a, x) => a + x.bars, 0) / st.trades) + " gün" : "–"}</b></div>
  </div></div>`;
  const last = [...ps.trades].reverse().slice(0, 8);
  if (last.length) {
    h += `<h2>${ps.metal ? "Binance verisinde son işlemler" : "Son işlemler"}</h2>`;
    h += `<div class="card"><table><thead><tr><th>Yön</th><th>Giriş</th><th>Gün</th><th>Sonuç</th></tr></thead><tbody>`;
    for (const x of last)
      h += `<tr><td>${sideBadge(x.side)}</td><td>${fDate(x.entryTime)}</td><td>${x.bars}</td><td class="${x.reason === "open" ? "" : cls(x.R)}">${x.reason === "open" ? "açık" : fR(x.R)}</td></tr>`;
    h += `</tbody></table></div>`;
  }

  return { html: h, after: () => {
    const from = Math.max(0, Math.min(p.n - 120, shown ? shown.j - 25 : p.n - 120));
    const times = p.t.slice(from), close = p.c.slice(from);
    const series = [{ name: "Kapanış", values: close, color: "var(--series)" }];
    const leg = [{ name: "Kapanış", color: "var(--series)" }];
    const hl = [];
    if (t) {
      series.push({ name: "Stop", values: times.map((_, i) => { const k = from + i - t.j; return k >= 0 && k < t.path.length ? t.path[k] : null; }), color: "var(--short)", width: 1.5, dash: "5 3" });
      hl.push({ v: t.entry, color: "var(--ink-2)" });
      leg.push({ name: "İzleyen stop", color: "var(--short)", dash: true }, { name: "Giriş fiyatı", color: "var(--ink-2)", dash: true });
    } else {
      series.push({ name: "20g yüksek", values: p.hh.slice(from), color: "var(--long)", width: 1.2, dash: "2 3" },
                  { name: "20g düşük", values: p.ll.slice(from), color: "var(--short)", width: 1.2, dash: "2 3" });
      leg.push({ name: "20 gün yüksek", color: "var(--long)", dash: true }, { name: "20 gün düşük", color: "var(--short)", dash: true });
    }
    series.push({ name: "EMA100", values: p.e.slice(from), color: "var(--axis)", width: 1.5 });
    leg.push({ name: "EMA100", color: "var(--axis)" });
    $("#dlegend").innerHTML = legend(leg);
    timeChart($("#dchart"), { times, series, hlines: hl, H: 240, yFmt: v => v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + "k" : +v.toPrecision(3),
      tipRows: i => `<b>${fDate(times[i])}</b><br>` + series.filter(s => s.values[i] != null && !Number.isNaN(s.values[i])).map(s => `${s.name}: ${fmt(s.values[i])}`).join("<br>") });
  } };
}

// 2000-2026 research card for a metal (computed offline on daily futures data)
function metalResearch(sym) {
  const i = METAL_INFO[sym], r = i.res;
  const beats = r.avgR > r.randomP95;
  return `<h2>Araştırma · 2000–2026</h2><div class="card"><div class="kv">
    <div><span>İşlem</span><b>${r.trades}</b><em>26 yılda</em></div>
    <div><span>Kazanma</span><b>${r.win.toFixed(0)}%</b></div>
    <div><span>Ort. işlem</span><b class="pos">${fR(r.avgR)}</b></div>
    <div><span>Profit factor</span><b>${r.pf.toFixed(2)}</b></div>
    <div><span>Test dışı dönem</span><b class="pos">${fR(r.oosAvgR)}</b><em>son %30</em></div>
    <div><span>Rastgele giriş</span><b>${fR(r.randomR)}</b><em>aynı stop/çıkış</em></div>
    <div><span>Parametre testi</span><b>${r.grid}</b><em>kârlı, medyan PF ${r.gridPF.toFixed(2)}</em></div>
    <div><span>Zararlı yıl</span><b>${r.losingYears}/${r.years}</b></div>
    <div><span>Short (denendi)</span><b class="negc">${fR(r.shortR)}</b><em>kapalı</em></div>
  </div><div class="small note ${beats ? "" : "negc"}">${beats
    ? `Sistem rastgele long girişlerin %95'inden daha iyi sonuç verdi: zamanlamanın gerçek bir katkısı var.`
    : `Sistem rastgele long girişlerden belirgin şekilde iyi değil (rastgelenin %95'lik sınırı ${fR(r.randomP95)}). Kârın çoğu fiyatın uzun vadeli yükselişinden ve izleyen stoptan geliyor. Dikkatli kullan.`}</div>
    <div class="small muted note">Veri: günlük vadeli kapanışlar (GC, SI). Komisyon %0,05 + kayma %0,02 dahil. Dolar endeksi (DXY) filtresi denendi, altında fark yaratmadığı için eklenmedi.</div></div>`;
}

// ---------------------------------------------------------------- Hesap
function viewHesap() {
  const ps = S.res.perSymbol;
  const rows = SYMBOLS.map(s => ({ s, ...need(s) }));
  const okCount = rows.filter(r => S.balance >= r.balTyp).length;
  let h = `<section class="hero">
    <div class="hero-k">Bakiye</div>
    <div class="hero-dir hero-num">${S.balance.toLocaleString("en-US", { maximumFractionDigits: 2 })}<span class="hero-unit">USDT</span></div>
    <div class="hero-sub">Stop olan her işlem en fazla <b>${fUsd(riskUsd())}</b> kaybettirir.</div>
    <div class="hero-stats">
      <div class="hs main"><span>İşlem başı risk</span><b>%${S.risk}</b><em>${S.risk === 0.5 ? "test edilen değer" : "test edilen: %0,5"}</em></div>
      <div class="hs"><span>Kaldıraç</span><b>${S.lev}x</b><em>teminat</em></div>
      <div class="hs"><span>Emir</span><b class="${okCount === rows.length ? "pos" : "negc"}">${okCount}/${rows.length}</b><em>coine yeter</em></div>
    </div>
  </section>
  <h2>Ayarlar</h2><div class="card">
    <label class="field"><span>Bakiye (USDT)</span><input type="number" id="balance" inputmode="decimal" min="0" step="any" value="${S.balance}"></label>
    <div class="two">
      <label class="field"><span>İşlem başı risk (%)</span><input type="number" id="risk" inputmode="decimal" min="0.05" max="5" step="0.05" value="${S.risk}"></label>
      <label class="field"><span>Kaldıraç (x)</span><input type="number" id="lev" inputmode="decimal" min="1" max="20" step="1" value="${S.lev}"></label>
    </div>
    <div class="small muted">Risk = stop olursa kaybedeceğin tutar: <b>${fUsd(riskUsd())}</b>. Test edilen değer %0,5. Kaldıraç kaybı büyütmez, sadece bağlanan teminatı azaltır.</div></div>`;

  const allTyp = Math.max(...rows.map(r => r.balTyp)), allWorst = Math.max(...rows.map(r => r.balWorst));
  const btc = rows.find(r => r.s === "BTCUSDT");
  h += `<h2>Gereken bakiye</h2><div class="card">
    <div class="small">Short açmak için <b>Binance Vadeli (USDT-M)</b> hesabı gerekir; spot hesapta short yapılamaz. Borsa her emir için en az bir tutar ister. Sistemin pozisyon boyu <b>bakiye × risk ÷ stop mesafesi</b> olduğu için bu alt sınıra ulaşacak kadar bakiye gerekir.</div>
    <div class="tiles in-card">
      <div class="tile"><span>Tipik sinyal için</span><b>${fUsd(Math.ceil(allTyp / 50) * 50)}</b><em>10 coinin hepsi</em></div>
      <div class="tile"><span>Her sinyale yeter</span><b>${fUsd(Math.ceil(allWorst / 50) * 50)}</b><em>geniş stoplar dahil</em></div>
      <div class="tile"><span>Senin bakiyen</span><b class="${okCount === 10 ? "pos" : ""}">${okCount}/10</b><em>coine emir verebilir</em></div>
    </div>
    <table><thead><tr><th>Coin</th><th>Min. emir $</th><th>Tipik stop</th><th>Gereken</th><th></th></tr></thead><tbody>`;
  for (const r of rows.sort((a, b) => b.balTyp - a.balTyp)) {
    const ok = S.balance >= r.balTyp;
    h += `<tr><td><span class="cn">${avatar(r.s, true)}${coin(r.s)}</span></td><td>${+r.minOrder.toFixed(2)}</td><td>${r.typ.toFixed(1)}%</td><td>${fUsd(Math.ceil(r.balTyp))}</td>
      <td class="st ${ok ? "pos" : "negc"}">${ok ? ICON.ok + " yeter" : ICON.no + " az"}</td></tr>`;
  }
  h += `</tbody></table>
    <div class="small muted note">Hesap: gereken = min. emir × stop % ÷ risk %. Örnek BTC: ${+btc.minOrder.toFixed(2)} × ${btc.typ.toFixed(1)} ÷ ${S.risk} ≈ ${fUsd(Math.ceil(btc.balTyp))}.
    Bakiye yetmezse o coin atlanır; emri büyütmek riski %${S.risk}'in üstüne çıkarır.
    Komisyon ve teminat için biraz pay bırak. Min. emir: ${Object.values(S.rules).some(r => r.live) ? "Binance'ten canlı" : "kayıtlı değer"}.</div></div>`;

  const items = [];
  for (const s of ALL) {
    if (!ps[s]) continue;
    if (ps[s].pending) items.push({ s, side: ps[s].pending.side, stop: ps[s].pending.stop, kind: "Yeni sinyal" });
    else if (ps[s].open) items.push({ s, side: ps[s].open.side, stop: ps[s].open.stop, kind: "Geç giriş · güncel stoba göre" });
  }
  const metalNeed = METALS.filter(s => ps[s]).map(s => ({ s, ...need(s) }));
  if (metalNeed.length) {
    h += `<h2>Altın & gümüş</h2><div class="card"><table><thead><tr><th></th><th>Min. emir $</th><th>Tipik stop</th><th>Gereken</th><th></th></tr></thead><tbody>`;
    for (const r of metalNeed) {
      const ok = S.balance >= r.balTyp;
      h += `<tr><td><span class="cn">${avatar(r.s, true)}${coin(r.s)}</span></td><td>${+r.minOrder.toFixed(2)}</td><td>${r.typ.toFixed(1)}%</td><td>${fUsd(Math.ceil(r.balTyp))}</td><td class="st ${ok ? "pos" : "negc"}">${ok ? ICON.ok + " yeter" : ICON.no + " az"}</td></tr>`;
    }
    h += `</tbody></table><div class="small muted note">Binance XAUUSDT / XAGUSDT vadelide en küçük emir 5 USDT ve 0,001 ons. Metallerde sadece long açılır. Stop mesafesi kriptodan dar olduğu için pozisyon değeri bakiyeye göre daha büyük çıkar, kaldıraç ve tasfiye fiyatına dikkat.</div></div>`;
  }
  h += `<h2>Emir büyüklüğü · şimdi girersen</h2>`;
  if (!items.length) h += `<div class="card muted">Hesaplanacak açık işlem veya sinyal yok.</div>`;
  let totN = 0, totM = 0, totRisk = 0;
  for (const it of items) {
    const z = size(it.s, it.side, it.stop);
    if (!z) {
      h += `<div class="card"><div class="top-line"><b>${coin(it.s)}</b>${sideBadge(it.side)}</div><div class="small negc">Fiyat stop seviyesini geçmiş, giriş yok.</div></div>`;
      continue;
    }
    if (z.ok) { totN += z.notional; totM += z.margin; totRisk += z.realRisk; }
    h += `<div class="card calc ${z.ok ? "" : "dim"}"><div class="top-line">${avatar(it.s)}<div><b class="calc-sym">${coin(it.s)}</b><div class="small muted">${it.kind}</div></div>${sideBadge(it.side)}<span class="big-r">${z.ok ? fUsd(z.notional).replace(" USDT", "") + `<em>USDT pozisyon</em>` : `–<em>emir verilemez</em>`}</span></div>
      ${z.ok ? "" : `<div class="small negc">Bakiye bu giriş için yetersiz: %${S.risk} riskle emir ${fUsd(z.notional)} olur, borsa en az ${fUsd(z.minOrder)} ister. Bu stop mesafesiyle gereken bakiye ≈ <b>${fUsd(Math.ceil(z.minOrder * z.stopPct / S.risk))}</b>.</div>`}
      <div class="kv">
        <div><span>Miktar</span><b>${z.qty.toFixed(z.decimals)} ${coin(it.s)}</b></div>
        <div><span>Teminat (${S.lev}x)</span><b>${fUsd(z.margin)}</b></div>
        <div><span>Stop</span><b>${fmt(it.stop)}</b></div>
        <div><span>Stop mesafesi</span><b>${z.stopPct.toFixed(2)}%</b></div>
        <div><span>Gerçek risk</span><b>${fUsd(z.realRisk)}</b></div>
        <div><span>Tasfiye ≈</span><b class="${z.liqBeforeStop ? "negc" : ""}">${fmt(z.liq)}</b></div>
      </div>
      ${z.liqBeforeStop ? `<div class="small negc note">⚠ Bu kaldıraçta tasfiye fiyatı stoptan önce geliyor. Kaldıracı düşür.</div>` : ""}</div>`;
  }
  if (items.length) {
    h += `<div class="card"><div class="kv">
      <div><span>Toplam pozisyon</span><b>${fUsd(totN)}</b></div>
      <div><span>Toplam teminat</span><b class="${totM > S.balance ? "negc" : ""}">${fUsd(totM)}</b></div>
      <div><span>Toplam risk</span><b>${fUsd(totRisk)}</b><em>%${(totRisk / S.balance * 100).toFixed(1)}</em></div>
    </div><div class="small muted note">Tasfiye fiyatı tek pozisyon (isolated) için yaklaşık değerdir. Coinler birlikte hareket eder; hepsi aynı anda stop olabilir.</div></div>`;
  }
  return h;
}

// ---------------------------------------------------------------- Performans
function viewPerformans() {
  const R = S.res;
  const st = stats(R.trades, S.risk);
  const cut = CFG.start + (Date.now() - CFG.start) * (1 - CFG.oosFraction);
  const oos = stats(R.trades.filter(t => t.entryTime >= cut), S.risk);
  let h = `<section class="hero ${st.totalR >= 0 ? "is-long" : "is-short"}">
    <div class="hero-k">Geçmiş test · 2022'den bugüne · 10 coin</div>
    <div class="hero-dir hero-num">${fR(st.totalR, 0)}</div>
    <div class="hero-sub">${st.trades} işlem, ayda ≈${st.perMonth.toFixed(1)}. Kazanma oranı <b>%${st.winRate.toFixed(0)}</b>, maliyetler dahil.</div>
    <div class="hero-stats">
      <div class="hs main"><span>Profit factor</span><b>${st.pf.toFixed(2)}</b><em>1'in üstü kârlı</em></div>
      <div class="hs"><span>Ort. işlem</span><b class="${cls(st.avgR)}">${fR(st.avgR)}</b><em>işlem başı</em></div>
      <div class="hs"><span>Düşüş</span><b class="negc">${st.maxDD.toFixed(0)}%</b><em>en büyük</em></div>
    </div>
  </section>
    <div class="small muted note">Komisyon %0,05 ve kayma %0,02 her iki yönde dahil. Test dışı son %30 dönem: ort. ${oos.trades ? fR(oos.avgR) : "–"} (${oos.trades} işlem). Geçmiş sonuç gelecek garantisi değildir.</div>
    <h2>Kümülatif sonuç</h2><div class="card"><div class="chart-wrap" id="eq"></div></div>`;

  const dirRow = (name, a) => {
    const tot = a.reduce((x, y) => x + y.R, 0);
    return `<tr><td>${name}</td><td>${a.length}</td><td>${a.length ? (a.filter(x => x.R > 0).length / a.length * 100).toFixed(0) + "%" : "–"}</td><td>${a.length ? fR(tot / a.length) : "–"}</td><td class="${cls(tot)}">${fR(tot, 1)}</td></tr>`;
  };
  h += `<h2>Long / Short</h2><div class="card"><table><thead><tr><th>Yön</th><th>İşlem</th><th>Kazanma</th><th>Ort.</th><th>Toplam</th></tr></thead><tbody>
    ${dirRow("Short", R.trades.filter(t => t.side === -1))}${dirRow("Long", R.trades.filter(t => t.side === 1))}</tbody></table></div>`;

  const by = {};
  for (const t of R.trades) (by[t.symbol] ||= []).push(t.R);
  const rows = SYMBOLS.map(s => ({ s, n: (by[s] || []).length, tot: (by[s] || []).reduce((a, b) => a + b, 0) }));
  const maxAbs = Math.max(...rows.map(r => Math.abs(r.tot)), 1);
  h += `<h2>Coin bazında</h2><div class="card"><table><thead><tr><th>Coin</th><th>İşlem</th><th>Toplam</th><th class="bar"></th></tr></thead><tbody>`;
  for (const r of rows.sort((a, b) => b.tot - a.tot)) {
    const w = Math.abs(r.tot) / maxAbs * 50;
    h += `<tr class="tap" data-sym="${r.s}"><td><span class="cn">${avatar(r.s, true)}${coin(r.s)}</span></td><td>${r.n}</td><td class="${cls(r.tot)}">${fR(r.tot, 1)}</td>
      <td class="bar"><div class="hbar"><span class="mid"></span><i style="${r.tot >= 0 ? `left:50%;width:${w}%;background:var(--series)` : `right:50%;width:${w}%;background:var(--neg)`}"></i></div></td></tr>`;
  }
  h += `</tbody></table></div>`;

  const yr = {};
  for (const t of R.trades) { const y = new Date(t.entryTime).getUTCFullYear(); (yr[y] ||= []).push(t.R); }
  h += `<h2>Yıl bazında</h2><div class="card"><table><thead><tr><th>Yıl</th><th>İşlem</th><th>Kazanma</th><th>Ort.</th><th>Toplam</th></tr></thead><tbody>`;
  for (const y of Object.keys(yr).sort()) {
    const a = yr[y], tot = a.reduce((x, z) => x + z, 0);
    h += `<tr><td>${y}</td><td>${a.length}</td><td>${(a.filter(x => x > 0).length / a.length * 100).toFixed(0)}%</td><td>${fR(tot / a.length)}</td><td class="${cls(tot)}">${fR(tot, 1)}</td></tr>`;
  }
  h += `</tbody></table></div>`;

  h += `<h2>Altın & Gümüş · 2000–2026</h2><div class="card"><table><thead><tr><th></th><th>İşlem</th><th>Ort.</th><th>PF</th><th>Rastgele</th><th>Kanıt</th></tr></thead><tbody>`;
  for (const s of METALS) {
    const r = METAL_INFO[s].res;
    h += `<tr class="tap" data-sym="${s}"><td><span class="cn">${avatar(s, true)}${coin(s)}</span></td><td>${r.trades}</td><td class="pos">${fR(r.avgR)}</td><td>${r.pf.toFixed(2)}</td><td>${fR(r.randomR)}</td><td class="st ${METAL_INFO[s].evidence === "strong" ? "pos" : "negc"}">${METAL_INFO[s].evidence === "strong" ? "güçlü" : "zayıf"}</td></tr>`;
  }
  h += `</tbody></table><div class="small muted note">26 yıllık günlük vadeli verisi. "Rastgele": aynı stop ve çıkışla rastgele günlerde long girişin ortalaması. Altın rastgeleyi açıkça geçiyor, gümüş geçmiyor. Metallerde short testte zarar ettiği için kapalı.</div></div>`;

  const closed = R.trades.filter(t => t.reason !== "open").sort((a, b) => b.exitTime - a.exitTime).slice(0, 12);
  h += `<h2>Son kapanan işlemler</h2><div class="card"><table><thead><tr><th>Coin</th><th>Yön</th><th>Çıkış</th><th>Gün</th><th>Sonuç</th></tr></thead><tbody>`;
  for (const t of closed)
    h += `<tr class="tap" data-sym="${t.symbol}"><td><span class="cn">${avatar(t.symbol, true)}${coin(t.symbol)}</span></td><td>${t.side === 1 ? "Long" : "Short"}</td><td>${fDate(t.exitTime)}</td><td>${t.bars}</td><td class="${cls(t.R)}">${fR(t.R)}</td></tr>`;
  h += `</tbody></table></div>`;

  return { html: h, after: () => {
    const pts = [{ time: CFG.start, cumR: 0 }, ...st.curve];
    timeChart($("#eq"), { times: pts.map(p => p.time), series: [{ name: "Toplam", values: pts.map(p => p.cumR), color: "var(--series)" }],
      hlines: [{ v: 0, color: "var(--axis)" }], H: 210, yFmt: v => v + "R",
      tipRows: i => i === 0 ? "Başlangıç" : `<b>${fDate(pts[i].time)}</b> · toplam ${fR(pts[i].cumR, 1)}<br>${coin(pts[i].t.symbol)} ${pts[i].t.side === 1 ? "Long" : "Short"} ${fR(pts[i].t.R)}` });
  } };
}

// ---------------------------------------------------------------- Bilgi
function viewBilgi() {
  const step = (n, t, d) => `<div class="step"><span class="step-n">${String(n).padStart(2, "0")}</span><div><b>${t}</b><p>${d}</p></div></div>`;
  return `<section class="hero">
    <div class="hero-k">Sistem · günlük trend takibi</div>
    <div class="hero-dir hero-title">Trendi yakala, stopu sürükle.</div>
    <div class="hero-sub">Uygulama emir vermez. Kuralları hesaplar, seviyeyi söyler; kararı sen verirsin.</div>
    <div class="hero-stats">
      <div class="hs main"><span>Giriş</span><b>20 gün</b><em>kırılım</em></div>
      <div class="hs"><span>Stop</span><b>2×ATR</b><em>sonra 3×ATR</em></div>
      <div class="hs"><span>Risk</span><b>%0,5</b><em>işlem başı</em></div>
    </div>
  </section>
    <h2>Kurallar</h2><div class="card steps">
      ${step(1, "Yön filtresi", "BTC ve coin günlük EMA100'ün altındaysa yalnızca short, üstündeyse yalnızca long aranır.")}
      ${step(2, "Giriş", "Günlük kapanış son 20 günün en düşüğünün altına inerse short, en yükseğinin üstüne çıkarsa long. Giriş ertesi gün açılışta.")}
      ${step(3, "İlk stop", "Girişin 2 × ATR(14) ötesi.")}
      ${step(4, "Çıkış", "Sabit hedef yok. Stop her gün en iyi kapanışın 3 × ATR gerisine çekilir, geri gitmez. Trend sürdükçe kâr büyür.")}
      ${step(5, "Risk", "Her işlemde bakiyenin %0,5'i. Pozisyon boyu stop mesafesine göre ayarlanır.")}
    </div>
    <h2>Altın & gümüş</h2><div class="card small">
      <p>Aynı kırılım sistemi, iki farkla: BTC filtresi yerine metalin kendi EMA100'ü kullanılır ve <b>yalnızca long</b> açılır.
      2000–2026 testinde metallerde short zarar ettirdi. Dolar endeksi (DXY) filtresi de denendi; altında katkısı olmadığı için eklenmedi.</p>
      <p><b>Altın:</b> güçlü kanıt (rastgele girişten açıkça iyi). <b>Gümüş:</b> zayıf kanıt; kârlı ama rastgele girişten belirgin şekilde ayrışmıyor.</p>
      <p>Veri: Binance XAUUSDT / XAGUSDT vadeli, hafta içi günlük kapanışlar.</p></div>
    <h2>Terimler</h2><div class="card terms">
      <div><b>R</b><span>İşleme girerken riske edilen tutar. +3R, riskin 3 katı kâr demektir.</span></div>
      <div><b>Kilitli</b><span>Fiyat şimdi stopa dönse bile kalacak kâr.</span></div>
      <div><b>ATR</b><span>Bir coinin günlük ortalama hareket aralığı.</span></div>
      <div><b>Tasfiye</b><span>Kaldıraçlı işlemde teminatın bittiği fiyat. Stoptan önce gelmemeli.</span></div></div>
    <h2>Neden bu strateji?</h2><div class="card small">
    <p>Akademik araştırmalarda kriptoda en sağlam bulunan avantaj trend takibidir (time-series momentum).</p>
    <p>Kendi testlerimizde OB/FVG, MTF pullback, likidite sweep, destek/direnç bölgeleri ve IRL→ERL girişleri rastgele girişten iyi çıkmadı. Bu sistem denenen 36 parametre setinin 36'sında maliyet sonrası kârlı çıktı.</p></div>
    <h2>Bildirimler</h2><div class="card small">
    <p>GitHub'daki tarayıcı <b>30 dakikada bir</b> çalışır ve <b>ntfy</b> uygulamasına yazar: yeni sinyal, stop değişikliği ve fiyat tetik seviyesine yaklaşınca seviye alarmı.</p>
    <p>Takip listesine eklemek istediğin sembolleri <b>watchlist.txt</b> dosyasına yazarsın. Bu uygulama ise aynı kuralları Binance verisiyle telefonunda kendisi hesaplar; sunucu ve hesap gerektirmez.</p></div>
    <div class="card warn-card small"><b>Önemli</b>
    <p>Bu uygulama emir vermez ve yatırım tavsiyesi değildir. Geçmiş test sonuçları gelecekteki getiriyi garanti etmez. Kripto ve kaldıraçlı işlemler sermayenin tamamını kaybetme riski taşır. Kararlar ve riskler sana aittir.</p></div>
    <div class="ver">İNDİTAKTÖR · v14</div>`;
}

// ---------------------------------------------------------------- Grafik
function levelRows(sym) {
  const ps = S.res.perSymbol[sym], p = ps.p, px = price(sym), n = p.n;
  const d = v => `<span class="${v >= px ? "pos" : "negc"}">${fPct((v / px - 1) * 100)}</span>`;
  const row = (color, dash, name, v, extra = "") =>
    `<tr><td><i style="border-top:2px ${dash ? "dashed" : "solid"} ${color}"></i>${name}</td><td>${fmt(v)}</td><td>${extra || d(v)}</td></tr>`;
  let r = row("var(--series)", true, "Anlık fiyat", px, "–");
  if (ps.open) {
    const m = metrics(ps.open);
    r += row("var(--ink-2)", true, "Giriş", ps.open.entry, `<span class="${cls(m.openR)}">${fR(m.openR)}</span>`);
    r += row("var(--warn)", false, "Güncel stop", ps.open.stop);
    r += row("var(--warn)", true, "İlk stop", ps.open.stop0);
  } else if (ps.pending) {
    r += row("var(--warn)", true, "Yeni sinyal · ilk stop", ps.pending.stop);
  } else {
    r += row("var(--long)", true, "Long tetik (20g yüksek)", ps.trig.hi);
    if (!ps.metal) r += row("var(--short)", true, "Short tetik (20g düşük)", ps.trig.lo);
  }
  r += row("var(--ink-2)", false, "EMA100 (trend)", p.e[n - 1]);
  const y = Math.max(0, n - 365), hi1 = Math.max(...p.h.slice(y)), lo1 = Math.min(...p.l.slice(y));
  r += row("var(--grid)", false, "1 yıl en yüksek", hi1) + row("var(--grid)", false, "1 yıl en düşük", lo1);
  const c30 = p.c[Math.max(0, n - 31)];
  return { rows: r, atr: p.a[n - 1], atrPct: p.a[n - 1] / px * 100, ch30: (px / c30 - 1) * 100, trend: p.bias[n - 1] };
}

const SEARCH_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M16 16l4.5 4.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;

function viewSearch() {
  const q = S.search.q.trim().toUpperCase(), kind = S.search.kind;
  const kinds = ["Tümü", "Kripto", "Hisse", "Emtia", "Endeks"];
  let h = `<div class="detail-head"><button class="icon-btn back" id="sclose" aria-label="Kapat">${ICON.back}</button><span class="dh-k">Piyasa ara</span>${S.markets ? `<span class="dh-k dh-n">${S.markets.length} piyasa</span>` : ""}</div>
    <div class="search-hero"><span class="sh-ic">${SEARCH_ICON}</span><input id="sq" type="search" inputmode="search" autocomplete="off" placeholder="BTC, AAPL, Petrol…" value="${S.search.q.replace(/"/g, "")}"></div>
    <div class="cx-seg kind-seg" id="skind">${kinds.map(k => `<button data-k="${k}" aria-pressed="${k === kind}">${k}</button>`).join("")}</div>`;
  if (S.watch.length) h += `<h2>Takip listen</h2><div class="card list">${S.watch.map(w =>
    `<div class="srow"><button class="sopen" data-s="${w.s}">${avatar(w.s, true)}<b>${w.base}</b><span class="muted small">${w.kind}</span></button>
     <button class="sdel" data-del="${w.s}" aria-label="${w.base} listeden çıkar">${ICON.no}</button></div>`).join("")}</div>`;
  if (!S.markets) return h + `<div class="card small muted">Piyasa listesi yükleniyor…</div>`;
  const alias = { PETROL: "CL", BRENT: "BZ", ALTIN: "XAU", GUMUS: "XAG", GÜMÜŞ: "XAG", BAKIR: "COPPER", DOGALGAZ: "NATGAS", "DOĞALGAZ": "NATGAS" };
  const qq = alias[q] || q;
  let res = S.markets.filter(m => (kind === "Tümü" || m.kind === kind) && (!qq || m.base.startsWith(qq) || m.s.startsWith(qq)));
  res.sort((a, b) => (a.base === qq ? -1 : 0) - (b.base === qq ? -1 : 0) || a.base.length - b.base.length || a.base.localeCompare(b.base));
  const total = res.length; res = res.slice(0, 60);
  h += `<h2>${qq ? "Sonuçlar" : kind === "Tümü" ? "Tüm piyasalar" : kind} · ${total}</h2><div class="card list">${res.map(m => {
    const inList = S.watch.some(w => w.s === m.s) || ALL.includes(m.s);
    return `<div class="srow"><button class="sopen" data-s="${m.s}">${avatar(m.s, true)}<b>${m.base}</b><span class="muted small">${m.kind}${m.src === "fapi" ? " · vadeli" : ""}</span></button>
      ${inList ? `<span class="in-list">LİSTEDE</span>` : `<button class="sadd" data-add="${m.s}">+ Ekle</button>`}</div>`;
  }).join("") || `<div class="s-empty"><b>Sonuç yok</b><span>Başka bir yazım dene: kısa kod (AAPL) veya Türkçe ad (Altın).</span></div>`}</div>
  <div class="small muted note">Kripto: Binance spot (USDT). Hisse/emtia: Binance vadeli TradFi kontratları (geçmişleri kısa, 2025–2026). Borsa İstanbul verisi telefondan alınamıyor; bildirimler için GitHub'daki <b>watchlist.txt</b> dosyasına <b>THYAO.IS</b> gibi yazılabilir.</div>`;
  return h;
}

async function pickSymbol(s, add) {
  const m = S.markets?.find(x => x.s === s);
  if (!ALL.includes(s) && !S.watch.some(w => w.s === s) && m) {
    if (!add && !m) return;
    S.watch.push({ s: m.s, base: m.base, kind: m.kind, src: m.src }); saveWatch();
    registerFapi(m.src === "fapi" ? [m.s] : []);
  }
  if (!ALL.includes(s) && !S.res.perSymbol[s]) {
    setStatus(`${coin(s)} yükleniyor…`);
    await addCustom(s);
    try { Object.assign(S.prices, await livePrices([s])); } catch { /* close price is fine */ }
  }
  if (!S.res.perSymbol[s]) { setStatus(`${coin(s)}: veri alınamadı`); return; }
  S.chartSym = s; localStorage.setItem(LS + "chartSym", s);
  S.search = null; render(); scrollTo(0, 0);
}

function searchAfter() {
  const inp = $("#sq");
  inp.addEventListener("input", () => {
    S.search.q = inp.value; const pos = inp.selectionStart;
    render(); const n = $("#sq"); n.focus(); n.setSelectionRange(pos, pos);
  });
  if (!S.search.typed) { inp.focus(); S.search.typed = true; }
  $("#sclose").addEventListener("click", () => { S.search = null; render(); });
  $("#skind").addEventListener("click", e => { const b = e.target.closest("[data-k]"); if (b) { S.search.kind = b.dataset.k; render(); } });
  view.querySelectorAll(".sopen").forEach(b => b.addEventListener("click", () => pickSymbol(b.dataset.s, true)));
  view.querySelectorAll(".sadd").forEach(b => b.addEventListener("click", () => pickSymbol(b.dataset.add, true)));
  view.querySelectorAll(".sdel").forEach(b => b.addEventListener("click", () => {
    S.watch = S.watch.filter(w => w.s !== b.dataset.del); saveWatch();
    if (S.chartSym === b.dataset.del) S.chartSym = "BTCUSDT";
    render();
  }));
  if (!S.markets) marketList().then(l => { S.markets = l; if (S.search) render(); }).catch(() => {});
}

function customCard(sym) {
  const x = S.res.perSymbol[sym], st = x.st, w = S.watch.find(v => v.s === sym);
  const yrs = (x.days / (x.metal ? 252 : 365)).toFixed(1);
  let h = `<h2>${coin(sym)} · sistem bu sembolde nasıl olurdu?</h2><div class="card">
    <div class="small muted" style="margin-bottom:8px">Bu sembol sistemin test listesinde değil. Aynı kurallar (${x.metal ? "kendi EMA100'ü, sadece long" : "BTC filtresi, long + short"}) bu sembolün ${yrs} yıllık (${x.days} mum) geçmişine uygulandı.
    ${x.days < 500 ? "<b>Veri kısa: sonuçlar güvenilir sayılmaz.</b>" : ""}</div>`;
  h += st.trades ? `<div class="kv">
      <div><span>İşlem</span><b>${st.trades}</b></div>
      <div><span>Kazanma oranı</span><b>${st.winRate.toFixed(0)}%</b></div>
      <div><span>Ortalama</span><b class="${cls(st.avgR)}">${fR(st.avgR)}</b></div>
      <div><span>Kâr faktörü</span><b>${Number.isFinite(st.pf) ? st.pf.toFixed(2) : "∞"}</b></div>
      <div><span>Toplam</span><b class="${cls(st.totalR)}">${fR(st.totalR, 1)}</b></div></div>`
    : `<div class="small muted">Bu dönemde kurallara uyan işlem olmadı.</div>`;
  h += `<div class="small muted" style="margin-top:8px">Telefona alarm için bildirim sisteminin <b>watchlist.txt</b> listesine şu satır eklenir: <b>${notifierName(w || { src: "spot", s: sym })}</b></div></div>`;
  return h;
}

function mtfHtml(d) {
  const cell = (tf, label) => {
    const x = d[tf];
    if (!x) return `<div><span class="small muted">${label}</span><b class="muted">–</b></div>`;
    return `<div><span class="small muted">${label}</span><b class="${x.dir > 0 ? "pos" : "negc"}">${x.dir > 0 ? "↗ Yukarı" : "↘ Aşağı"}</b><span class="small muted">${fPct(x.dist)}</span></div>`;
  };
  const agree = tfs => { const v = tfs.map(t => d[t]?.dir).filter(x => x != null); return !v.length ? 0 : v.every(x => x === 1) ? 1 : v.every(x => x === -1) ? -1 : 0; };   // a timeframe with too little history is left out
  const main = agree(["1w", "1d", "4h"]), low = agree(["1h", "30m", "15m"]);
  const word = v => v > 0 ? `<b class="pos">YUKARI</b>` : v < 0 ? `<b class="negc">AŞAĞI</b>` : `<b class="muted">KARIŞIK</b>`;
  return `<div class="mtf-head"><span>Ana yön · H G 4S</span>${word(main)}</div>
    <div class="mtf">${cell("1w", "Haftalık")}${cell("1d", "Günlük")}${cell("4h", "4 saat")}</div>
    <div class="mtf-head"><span>Tetik · 1S 30dk 15dk</span>${word(low)}</div>
    <div class="mtf">${cell("1h", "1 saat")}${cell("30m", "30 dk")}${cell("15m", "15 dk")}</div>
    <div class="small muted" style="margin-top:8px">Yön = son kapanmış mumun EMA50'ye göre konumu. Hizalanma bilgi amaçlıdır; sistemin sinyali günlük kurallarla oluşur.</div>`;
}

function viewGrafik() {
  if (S.search) return { html: viewSearch(), after: searchAfter };
  const ps = S.res.perSymbol;
  if (!ps[S.chartSym]) S.chartSym = "BTCUSDT";
  const sym = S.chartSym, x = ps[sym];
  const strip = [...ALL, ...watchSyms()].filter(s => ps[s]);
  let h = `<div class="sym-strip" id="symstrip"><button id="opensearch" class="search-btn">${SEARCH_ICON}Ara</button>${strip.map(s => {
    const dot = ps[s].open ? (ps[s].open.side === 1 ? "l" : "s") : ps[s].pending ? (ps[s].pending.side === 1 ? "l" : "s") : "";
    return `<button data-chart="${s}" aria-pressed="${s === sym}"><span class="dot ${dot}"></span>${coin(s)}</button>`;
  }).join("")}</div>`;
  const L = levelRows(sym), px = price(sym), lc = x.p.c[x.p.n - 1], dPct = (px / lc - 1) * 100;
  let pos;
  if (x.open) { const m = metrics(x.open); pos = `${sideBadge(x.open.side)}<span class="${cls(m.openR)}"><b>${fR(m.openR)}</b></span><span class="muted">${m.days}. gün · stop ${fmt(x.open.stop)}</span>`; }
  else if (x.pending) pos = `${sideBadge(x.pending.side)}<span class="badge new">YENİ</span><span class="muted">ilk stop ${fmt(x.pending.stop)}</span>`;
  else if (x.trig.bias > 0 && (x.metal || x.custom && !x.trig.btc || x.trig.btc > 0)) pos = `<span class="badge flat-b">POZİSYON YOK</span><span class="muted">LONG tetik &gt; <b>${fmt(x.trig.hi)}</b></span>`;
  else if (x.trig.bias < 0 && x.trig.btc < 0 && !x.metal) pos = `<span class="badge flat-b">POZİSYON YOK</span><span class="muted">SHORT tetik &lt; <b>${fmt(x.trig.lo)}</b></span>`;
  else pos = `<span class="badge flat-b">POZİSYON YOK</span><span class="muted">${x.metal ? "Bekle: fiyat EMA100'ün altında, metallerde short yok" : "Bekle: coin ve BTC trendi aynı yönde değil"}</span>`;
  h += `<section class="chart-hero">
    <div class="ch-top">${avatar(sym)}<div class="ch-name">${coin(sym)}</div><div class="ch-trend ${L.trend > 0 ? "pos" : "negc"}">${L.trend > 0 ? "TREND ↗" : "TREND ↘"}</div></div>
    <div class="ch-price">${fmt(px)}</div>
    <div class="ch-chg"><span class="${cls(dPct)}">${fPct(dPct, 2)}</span> son kapanıştan · <span class="${cls(L.ch30)}">${fPct(L.ch30)}</span> 30 gün</div>
    <div class="ch-pos">${pos}</div>
  </section>`;
  h += `<div class="cx" id="cx"></div>`;
  h += `<h2>Zaman dilimleri</h2><div class="card" id="mtfcard"><div class="small muted">Yükleniyor…</div></div>`;
  if (x.custom) h += customCard(sym);
  h += `<h2>Seviyeler</h2><div class="card"><table class="lvl"><thead><tr><th>Seviye</th><th>Fiyat</th><th>Uzaklık</th></tr></thead><tbody id="lvlbody">${L.rows}</tbody></table>
    <div class="kv" style="margin-top:10px">
      <div><span>Trend (EMA100)</span><b class="${L.trend > 0 ? "pos" : "negc"}">${L.trend > 0 ? "Yukarı" : "Aşağı"}</b></div>
      <div><span>ATR(14) · günlük oynaklık</span><b>${fmt(L.atr)}</b><em>${L.atrPct.toFixed(2)}%</em></div>
      <div><span>Son 30 gün</span><b class="${cls(L.ch30)}">${fPct(L.ch30)}</b></div>
    </div></div>`;
  h += `<h2>Grafik rehberi</h2><div class="card small key-list">
    <div><i class="box" style="background:var(--long)"></i>Yeşil mum: gün yükselişle kapandı · <i class="box" style="background:var(--short)"></i>kırmızı: düşüşle</div>
    <div><i style="border-color:var(--ink-2)"></i>EMA100: fiyat üstündeyse yükseliş, altındaysa düşüş trendi</div>
    <div><i style="border-color:var(--long);border-top-style:dashed"></i><span>20 günlük kanal: kapanış üst çizgiyi kırarsa long, alt çizgiyi kırarsa short sinyali</span></div>
    <div><i style="border-color:var(--warn)"></i>İz süren stop: her gün sadece kâr yönüne kayar</div>
    <div><i class="box" style="background:color-mix(in srgb, var(--long) 25%, transparent)"></i>İşlem alanı: girişten çıkışa, yeşil kârlı · kırmızı zararlı. ▲ L long, ▼ S short girişi, ✕ çıkış ve sonucu (R)</div>
    <div><i class="box" style="background:color-mix(in srgb, var(--short) 30%, transparent)"></i><span>Destek/Direnç bölgeleri: son 1 yılın dönüş noktalarının yığıldığı fiyatlar (×3 = 3 kez dönmüş). <b>Test:</b> 2022–2026 kripto ve 26 yıllık hisse verisinde bu bölgelerden giriş, rastgele seviyeden girişten iyi çıkmadı (IRL→ERL de öyle). Bu yüzden sinyal ve alarm üretmez; yön ve hedef fikri için bakılır.</span></div>
    <div><i style="border-color:var(--series)"></i>Senin çizimlerin (bu telefonda saklanır)</div>
    <div class="muted">Çizimler ve seviyeler sadece görsel yardımcıdır; sistemin sinyalleri yalnızca yukarıdaki kurallarla oluşur.</div></div>`;
  return { html: h, after: () => {
    $("#opensearch").addEventListener("click", () => { S.search = { q: "", kind: "Tümü" }; render(); scrollTo(0, 0); });
    $("#symstrip").addEventListener("click", e => {
      const b = e.target.closest("[data-chart]"); if (!b) return;
      S.chartSym = b.dataset.chart; localStorage.setItem(LS + "chartSym", S.chartSym);
      render(); scrollTo(0, 0);
    });
    $("#symstrip [aria-pressed=true]")?.scrollIntoView({ inline: "center", block: "nearest" });
    tfDirections(sym).then(d => { const el = $("#mtfcard"); if (el && S.chartSym === sym) el.innerHTML = mtfHtml(d); }).catch(() => {});
    const st = S.chartState[sym] ??= {};
    S.chart = createChart($("#cx"), { p: x.p, trades: x.trades, open: x.open, pending: x.pending, trig: x.trig,
      metal: !!x.metal, sym, name: coin(sym), livePrice: price(sym), fmt, state: st });
  } };
}

// ---------------------------------------------------------------- Robot (watch only)
// The trading robot runs on the user's PC and posts a short status to ntfy topic "<channel>-robot".
// The channel name is stored only on this phone (localStorage), never in the app's code.
const ago = t => { const m = Math.max(0, Math.round((Date.now() - new Date(t)) / 60000)); return m < 1 ? "az önce" : m < 60 ? `${m} dk önce` : m < 1440 ? `${Math.floor(m / 60)} sa ${m % 60} dk önce` : `${Math.floor(m / 1440)} gün önce`; };

async function robotFetch() {
  const ch = localStorage.getItem(LS + "robotCh");
  if (!ch) return;
  S.robot.loading = true;
  try {
    const r = await fetch(`https://ntfy.sh/${encodeURIComponent(ch)}-robot/json?poll=1&since=latest`, { cache: "no-store" });
    if (!r.ok) throw new Error("ntfy " + r.status);
    const lines = (await r.text()).trim().split("\n").filter(Boolean);
    const msg = lines.length ? JSON.parse(lines[lines.length - 1]) : null;
    S.robot.data = msg ? JSON.parse(msg.message) : null;
    S.robot.err = null;
  } catch (e) { S.robot.err = String(e.message || e); }
  S.robot.loading = false; S.robot.fetched = Date.now();
  if (S.robot.open) { const y = scrollY; render(); scrollTo(0, y); }
}

function viewRobot() {
  const ch = localStorage.getItem(LS + "robotCh");
  const d = S.robot.data;
  let h = `<div class="detail-head"><button class="icon-btn back" id="rclose" aria-label="Kapat">${ICON.back}</button><span class="dh-k">Robot</span>${d ? `<span class="mode-b ${d.mod === "CANLI" ? "live" : ""}">${d.mod === "CANLI" ? "GERÇEK HESAP" : d.mod === "TESTNET" ? "DENEME HESABI" : "KÂĞIT · EMİR YOK"}</span>` : ""}</div>`;
  if (!ch || S.robot.edit) {
    return h + `<section class="hero"><div class="hero-k">Robotu bağla</div><div class="hero-title">Robotu telefondan izle.</div>
      <div class="hero-sub">Robot bilgisayarında çalışır ve durumunu ntfy kanalın üzerinden gönderir. <b>anahtar_gir.bat</b>'ta yazdığın ntfy kanal adını buraya yaz. Kanal adı sadece bu telefonda saklanır.</div></section>
      <div class="card"><label class="field"><span>ntfy kanal adı</span><input id="rch" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="${(ch || "").replace(/"/g, "")}" placeholder="kanal adı"></label>
      <button class="open-chart" id="rsave">Kaydet ve bağlan</button></div>`;
  }
  if (!d) {
    return h + `<section class="hero"><div class="hero-k">Robot</div><div class="hero-title">${S.robot.loading || !S.robot.fetched ? "Bağlanıyor…" : "Robottan haber yok."}</div>
      <div class="hero-sub">${S.robot.err ? `Okunamadı: ${S.robot.err}. ` : ""}Bilgisayarda <b>robot_baslat.bat</b> açık mı? Robot en az 30 dakikada bir durum gönderir; ntfy son 12 saati saklar.</div></section>
      <button class="link-btn" id="redit">Kanal adını değiştir</button>`;
  }
  const stale = Date.now() - new Date(d.t) > 45 * 60000;
  const openR = p => p.px ? (p.px - p.entry) * p.side / p.risk : 0;
  const openUsd = p => p.px ? (p.px - p.entry) * p.side * p.qty : 0;
  const totR = d.poz.reduce((a, p) => a + openR(p), 0), totU = d.poz.reduce((a, p) => a + openUsd(p), 0);
  h += `<section class="hero">
    <div class="hero-k"><span class="dot ${stale ? "off" : "on"}"></span>${stale ? `Robottan ${ago(d.t)} haber yok` : `Çalışıyor · ${ago(d.t)}`}</div>
    <div class="hero-dir">${d.bakiye ? Number(d.bakiye.toplam).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "–"}<small> USDT</small></div>
    <div class="hero-sub">Robot her günlük kapanışta (03:00) sinyal arar, girer ve stopu Binance'e koyar. İşlem başına risk %${d.risk}.</div>
    <div class="hero-stats">
      <div class="hs main"><span>Açık kâr</span><b class="${cls(totR)}">${d.poz.length ? fR(totR, 1) : "–"}</b><em>${d.poz.length ? fUsd(totU, true) : "pozisyon yok"}</em></div>
      <div class="hs"><span>İşlem</span><b>${d.poz.length}</b><em>açık</em></div>
      <div class="hs"><span>Serbest</span><b>${d.bakiye ? Number(d.bakiye.serbest).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "–"}</b><em>USDT</em></div>
    </div></section>`;
  if (d.hata) h += `<div class="warn-card"><b>Son hata</b><span>${d.hata.replace(/</g, "&lt;")}</span></div>`;
  h += `<h2>Açık işlemler${d.poz.length ? " · " + d.poz.length : ""}</h2>`;
  if (!d.poz.length) h += `<div class="card small muted">Şu an robotun açık işlemi yok. Yeni sinyal gelince kendisi girer.</div>`;
  for (const p of [...d.poz].sort((a, b) => openR(b) - openR(a))) {
    const lock = (p.stop - p.entry) * p.side / p.risk;
    h += `<div class="card pos-card"><div class="row1">${avatar(p.s)}<span class="sym">${coin(p.s)}</span>${sideBadge(p.side)}
      <span class="big-r ${cls(openR(p))}">${fR(openR(p))}<em>${fUsd(openUsd(p), true)}</em></span></div>
      <div class="kv">
        <div><span>Giriş</span><b>${fmt(p.entry)}</b></div>
        <div><span>Anlık</span><b>${p.px ? fmt(p.px) : "–"}</b></div>
        <div><span>Stop (Binance)</span><b>${fmt(p.stop)}</b></div>
        <div><span>Kilitli</span><b class="${cls(lock)}">${fR(lock, 1)}</b></div>
        <div><span>Miktar</span><b>${p.qty}</b><em>${fUsd(p.qty * p.entry)}</em></div>
        <div><span>Açılış</span><b>${fDate(p.opened)}</b><em>${p.lev ? p.lev + "x izole" : ""}</em></div>
      </div></div>`;
  }
  if (d.kapali?.length) {
    h += `<h2>Son kapananlar</h2><div class="card"><table><thead><tr><th>Yön</th><th>Coin</th><th>Tarih</th><th>Sonuç</th></tr></thead><tbody>`;
    for (const x of [...d.kapali].reverse())
      h += `<tr><td>${sideBadge(x.side)}</td><td><span class="cn">${avatar(x.s, true)}${coin(x.s)}</span></td><td>${fDate(x.t)}</td><td class="${cls(x.R)}">${fR(x.R)}<br><span class="small">${fUsd(x.usdt, true)}</span></td></tr>`;
    h += `</tbody></table></div>`;
  }
  h += `<div class="small muted note">Bu ekran yalnızca izler; emirleri bilgisayardaki robot verir. Fiyatlar robotun son gönderdiği değerlerdir.</div>
    <button class="link-btn" id="redit">Kanal adını değiştir</button>`;
  return h;
}

function robotAfter() {
  $("#rclose").addEventListener("click", () => { S.robot.open = false; S.robot.edit = false; render(); scrollTo(0, 0); });
  $("#redit")?.addEventListener("click", () => { S.robot.edit = true; render(); });
  $("#rsave")?.addEventListener("click", () => {
    const v = $("#rch").value.trim();
    if (!v) return;
    localStorage.setItem(LS + "robotCh", v);
    S.robot = { ...S.robot, edit: false, data: null, fetched: 0 };
    render(); robotFetch();
  });
}

// ---------------------------------------------------------------- render
function render() {
  updateStatus();
  document.querySelectorAll(".tabs button").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === S.tab));
  if (S.tab === "altin" && !S.detail && !S.robot.open) {
    S.chart?.destroy(); S.chart = null;
    document.body.classList.remove("wide");
    mountGold(view);
    return;
  }
  unmountGold();
  if (S.error && !S.res) {
    view.innerHTML = `<div class="card err">Veri alınamadı: ${S.error}<br><span class="small muted">İnternet bağlantını kontrol edip ↻ ile tekrar dene.</span></div>`;
    return;
  }
  if (!S.res) {
    view.innerHTML = `<div class="card skeleton"></div><div class="card skeleton"></div><div class="card skeleton"></div>
      <div class="small muted" style="text-align:center">Binance'ten günlük veri alınıyor ve sistem hesaplanıyor…</div>`;
    return;
  }
  S.chart?.destroy(); S.chart = null;
  document.body.classList.toggle("wide", S.tab === "grafik" && !S.detail && !S.robot.open);
  const out = S.robot.open ? { html: viewRobot(), after: robotAfter } : S.detail ? viewDetail(S.detail)
    : { islemler: viewIslemler, grafik: viewGrafik, hesap: viewHesap, performans: viewPerformans, bilgi: viewBilgi }[S.tab]();
  view.innerHTML = typeof out === "string" ? out : out.html;
  if (out.after) out.after();
  view.querySelectorAll(".tap[data-sym]").forEach(el => el.addEventListener("click", () => openDetail(el.dataset.sym)));
  $("#back")?.addEventListener("click", () => history.back());
  $("#openchart")?.addEventListener("click", () => {
    S.chartSym = S.detail; localStorage.setItem(LS + "chartSym", S.chartSym);
    S.tab = "grafik"; S.lastScroll = 0; history.back();
  });
  if (S.tab === "hesap" && !S.detail) {
    for (const key of ["balance", "risk", "lev"]) $("#" + key).addEventListener("change", e => {
      const v = parseFloat(e.target.value);
      if (v > 0) { S[key] = v; localStorage.setItem(LS + key, v); const y = scrollY; render(); scrollTo(0, y); }
    });
  }
}

function openDetail(sym) {
  S.lastScroll = scrollY;
  S.detail = sym;
  history.pushState({ detail: sym }, "");
  render(); scrollTo(0, 0);
}
addEventListener("popstate", () => {
  if (S.detail) { S.detail = null; render(); scrollTo(0, S.lastScroll || 0); }
});

document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => {
  S.tab = b.dataset.tab; S.robot.open = false;
  if (S.detail) { S.lastScroll = 0; history.back(); return; }        // popstate closes the detail and re-renders
  render(); scrollTo({ top: 0 });
}));
$("#refresh").addEventListener("click", () => refreshAll(false));
$("#robotbtn").addEventListener("click", () => {
  S.robot.open = true; S.robot.edit = false; render(); scrollTo(0, 0); robotFetch();
});
setInterval(() => S.robot.open && document.visibilityState === "visible" && robotFetch(), 60_000);
let resizeT, lastW = innerWidth;
addEventListener("resize", () => {
  if (innerWidth === lastW) return;                 // ignore mobile URL-bar height changes
  lastW = innerWidth;
  clearTimeout(resizeT); resizeT = setTimeout(() => { const y = scrollY; render(); scrollTo(0, y); }, 200);
});

setInterval(async () => {
  if (document.visibilityState !== "visible" || !S.res) return;
  await refreshPrices();
  if (S.tab === "grafik" && !S.detail) {                         // keep chart state: update price and levels only
    S.chart?.setPrice(price(S.chartSym));
    const b = $("#lvlbody"); if (b) b.innerHTML = levelRows(S.chartSym).rows;
    return;
  }
  if (document.activeElement?.tagName !== "INPUT" && (S.tab === "islemler" || S.tab === "hesap" || S.detail)) { const y = scrollY; render(); scrollTo(0, y); }
}, 30_000);
setInterval(() => document.visibilityState === "visible" && refreshAll(false), 30 * 60_000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && S.res && Date.now() - S.res.asOf > 2 * DAY) refreshAll(false);
});

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
render();
refreshAll(false);
