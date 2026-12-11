import { SYMBOLS, CFG, runAll, livePrices, stats, DAY } from "./engine.js";

const $ = s => document.querySelector(s);
const view = $("#view");
const S = {
  tab: "islemler",
  res: null,
  prices: {},
  priceTime: null,
  error: null,
  balance: +localStorage.getItem("inditaktor:balance") || 1000,
  risk: +localStorage.getItem("inditaktor:risk") || 0.5,
};

// ---------------------------------------------------------------- format
const fmt = x => x == null || Number.isNaN(x) ? "–"
  : x >= 100 ? x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  : x >= 1 ? x.toFixed(4) : x.toFixed(6);
const fR = (x, d = 2) => (x >= 0 ? "+" : "") + x.toFixed(d) + "R";
const fPct = (x, d = 1) => (x >= 0 ? "+" : "") + x.toFixed(d) + "%";
const fDate = t => { const d = new Date(t); return `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}`; };
const fUsd = x => x.toLocaleString("en-US", { maximumFractionDigits: x >= 100 ? 0 : 2 }) + " USDT";
const coin = s => s.replace("USDT", "");
const cls = x => x >= 0 ? "pos" : "negc";
const sideBadge = side => side === 1 ? `<span class="badge long">LONG</span>` : `<span class="badge short">SHORT</span>`;
const price = s => S.prices[s] ?? S.res?.perSymbol[s].lastClose;

// ---------------------------------------------------------------- data
async function refreshAll(force = false) {
  const btn = $("#refresh");
  btn.classList.add("spin");
  S.error = null;
  try {
    S.res = await runAll({ force, onProgress: (d, n) => setStatus(`Veri ${d}/${n}`) });
    await refreshPrices();
  } catch (e) {
    S.error = String(e.message || e);
  }
  btn.classList.remove("spin");
  render();
}

async function refreshPrices() {
  try {
    S.prices = await livePrices(SYMBOLS);
    S.priceTime = new Date();
  } catch (e) { /* keep last prices */ }
  updateStatus();
}

function setStatus(t) { $("#status").textContent = t; }
function updateStatus() {
  if (S.error) return setStatus("Bağlantı hatası");
  if (!S.res) return setStatus("Yükleniyor…");
  const p = S.priceTime ? S.priceTime.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }) : "–";
  setStatus(`Fiyat ${p} · Son kapanış ${fDate(S.res.asOf + DAY).slice(0, 5)}`);
}

// ---------------------------------------------------------------- views
function viewIslemler() {
  const R = S.res, ps = R.perSymbol;
  const regime = R.btcBias > 0
    ? ["var(--long)", "BTC günlük EMA100'ün <b>üstünde</b>. Sistem yalnızca <b>LONG</b> sinyali üretebilir."]
    : R.btcBias < 0
      ? ["var(--short)", "BTC günlük EMA100'ün <b>altında</b>. Sistem yalnızca <b>SHORT</b> sinyali üretebilir."]
      : ["var(--ink-2)", "BTC filtresi nötr."];
  let h = `<div class="card banner"><span class="dot" style="background:${regime[0]}"></span><div>${regime[1]}
    <div class="small muted">Sinyaller günlük kapanışta (03:00 TR) oluşur. Fiyatlar canlıdır.</div></div></div>`;

  const pend = SYMBOLS.filter(s => ps[s].pending);
  if (pend.length) {
    h += `<h2>Yeni sinyal · bugün açılış</h2>`;
    for (const s of pend) {
      const g = ps[s].pending, px = price(s), stopPct = Math.abs(px - g.stop) / px * 100;
      h += `<div class="card pos-card"><div class="row1"><span class="sym">${coin(s)}</span>${sideBadge(g.side)}<span class="badge new">YENİ</span></div>
        <div class="kv"><div><span>Giriş ≈</span><b>${fmt(px)}</b></div><div><span>İlk stop</span><b>${fmt(g.stop)}</b></div><div><span>Stop mesafesi</span><b>${stopPct.toFixed(2)}%</b></div></div></div>`;
    }
  }

  const open = SYMBOLS.map(s => ps[s].open).filter(Boolean)
    .map(t => ({ t, px: price(t.symbol) }))
    .map(o => ({ ...o, openR: (o.px - o.t.entry) * o.t.side / o.t.risk, lockR: (o.t.stop - o.t.entry) * o.t.side / o.t.risk,
                 room: (o.px - o.t.stop) * o.t.side / o.px * 100 }))
    .sort((a, b) => b.lockR - a.lockR);
  h += `<h2>Açık işlemler · ${open.length}</h2>`;
  if (!open.length) h += `<div class="card muted">Sistem şu an hiçbir coinde pozisyonda değil.</div>`;
  for (const o of open) {
    const hit = o.room <= 0;
    h += `<div class="card pos-card"><div class="row1"><span class="sym">${coin(o.t.symbol)}</span>${sideBadge(o.t.side)}
      ${hit ? `<span class="badge warn">⚠ STOP GEÇİLDİ</span>` : ""}<span class="since">Açılış ${fDate(o.t.entryTime)}</span></div>
      <div class="kv">
        <div><span>Giriş</span><b>${fmt(o.t.entry)}</b></div>
        <div><span>Anlık fiyat</span><b>${fmt(o.px)}</b></div>
        <div><span>Güncel stop</span><b>${fmt(o.t.stop)}</b></div>
        <div><span>Açık kâr</span><b class="${cls(o.openR)}">${fR(o.openR)}</b></div>
        <div><span>Stopta kilitli</span><b class="${cls(o.lockR)}">${fR(o.lockR)}</b></div>
        <div><span>Stopa uzaklık</span><b class="${hit ? "negc" : ""}">${Math.abs(o.room).toFixed(2)}%</b></div>
      </div></div>`;
  }

  const flat = SYMBOLS.filter(s => !ps[s].open && !ps[s].pending);
  if (flat.length) {
    h += `<h2>Pozisyon yok · tetik seviyeleri</h2><div class="card">`;
    for (const s of flat) {
      const g = ps[s].trig, px = price(s);
      let txt;
      if (g.bias > 0 && g.btc > 0) txt = `LONG tetik: günlük kapanış &gt; <b>${fmt(g.hi)}</b> (${fPct((g.hi / px - 1) * 100)})`;
      else if (g.bias < 0 && g.btc < 0) txt = `SHORT tetik: günlük kapanış &lt; <b>${fmt(g.lo)}</b> (${fPct((g.lo / px - 1) * 100)})`;
      else txt = `Filtre kapalı: coin ve BTC trendi aynı yönde değil`;
      h += `<div class="flat"><span class="sym">${coin(s)}</span><span class="num">${fmt(px)}</span><span class="trg">${txt}</span></div>`;
    }
    h += `</div>`;
  }
  return h;
}

function viewHesap() {
  const ps = S.res.perSymbol;
  const items = [];
  for (const s of SYMBOLS) {
    if (ps[s].pending) items.push({ s, side: ps[s].pending.side, stop: ps[s].pending.stop, kind: "Yeni sinyal" });
    else if (ps[s].open) items.push({ s, side: ps[s].open.side, stop: ps[s].open.stop, kind: "Şimdi girersen (güncel stoba göre)" });
  }
  let h = `<h2>Pozisyon hesaplayıcı</h2><div class="card">
    <label class="field"><span>Bakiye (USDT)</span><input type="number" id="bal" inputmode="decimal" min="0" step="any" value="${S.balance}"></label>
    <label class="field"><span>İşlem başı risk (% bakiye) · test edilen değer %0,5</span><input type="number" id="risk" inputmode="decimal" min="0.05" max="5" step="0.05" value="${S.risk}"></label>
    <div class="small muted">Risk = stop olursan kaybedeceğin tutar: <b>${fUsd(S.balance * S.risk / 100)}</b>. Pozisyon büyüklüğü stop mesafesine göre ayarlanır.</div></div>`;
  h += `<h2>Sinyaller için büyüklük</h2><div class="card">`;
  if (!items.length) h += `<div class="muted">Hesaplanacak açık işlem veya sinyal yok.</div>`;
  let totalRisk = 0;
  for (const it of items) {
    const px = price(it.s), dist = (px - it.stop) * it.side;
    if (dist <= 0) {
      h += `<div class="calc-row"><div class="top-line"><b>${coin(it.s)}</b>${sideBadge(it.side)}</div><div class="small negc">Fiyat stop seviyesini geçmiş, giriş yok.</div></div>`;
      continue;
    }
    const stopPct = dist / px * 100;
    const notional = S.balance * S.risk / 100 / (stopPct / 100);
    totalRisk += S.risk;
    h += `<div class="calc-row"><div class="top-line"><b>${coin(it.s)}</b>${sideBadge(it.side)}<span class="small muted">${it.kind}</span></div>
      <div class="kv"><div><span>Pozisyon (notional)</span><b>${fUsd(notional)}</b></div>
      <div><span>Miktar</span><b>${(notional / px).toPrecision(4)} ${coin(it.s)}</b></div>
      <div><span>Stop mesafesi</span><b>${stopPct.toFixed(2)}%</b></div>
      <div><span>Stop</span><b>${fmt(it.stop)}</b></div>
      <div><span>Gereken kaldıraç</span><b>${Math.max(1, notional / S.balance).toFixed(1)}x</b></div>
      <div><span>Risk</span><b>${fUsd(S.balance * S.risk / 100)}</b></div></div></div>`;
  }
  h += `</div>`;
  if (items.length) h += `<div class="small muted" style="padding:0 4px">Hepsine girersen toplam risk: bakiyenin %${totalRisk.toFixed(1)}'i. Coinler birlikte hareket ettiği için toplam riski %5'in altında tutmak test edilen ayardır.</div>`;
  return h;
}

function viewPerformans() {
  const R = S.res;
  const st = stats(R.trades, S.risk);
  const start = CFG.start, end = Date.now();
  const cut = start + (end - start) * (1 - CFG.oosFraction);
  const oos = stats(R.trades.filter(t => t.entryTime >= cut), S.risk);
  let h = `<h2>Geçmiş test · 2022'den bugüne · 10 coin</h2>
    <div class="tiles">
      <div class="tile"><span>İşlem</span><b>${st.trades}</b></div>
      <div class="tile"><span>Kazanma oranı</span><b>${st.winRate.toFixed(0)}%</b></div>
      <div class="tile"><span>Ort. işlem</span><b class="${cls(st.avgR)}">${fR(st.avgR)}</b></div>
      <div class="tile"><span>Profit factor</span><b>${st.pf.toFixed(2)}</b></div>
      <div class="tile"><span>Toplam</span><b class="${cls(st.totalR)}">${fR(st.totalR, 0)}</b></div>
      <div class="tile"><span>Maks. düşüş (%${S.risk} risk)</span><b class="negc">${st.maxDD.toFixed(0)}%</b></div>
    </div>
    <div class="small muted" style="margin:8px 4px 0">Komisyon %0,05 ve kayma %0,02 her iki yönde dahil. Son %30 dönem (test dışı): ort. ${oos.trades ? fR(oos.avgR) : "–"}, ${oos.trades} işlem. Geçmiş sonuç gelecek garantisi değildir.</div>
    <h2>Kümülatif sonuç (R)</h2><div class="card"><div class="chart-wrap" id="eq"></div></div>`;

  // per coin
  const by = {};
  for (const t of R.trades) (by[t.symbol] ||= []).push(t.R);
  const rows = SYMBOLS.map(s => ({ s, n: (by[s] || []).length, tot: (by[s] || []).reduce((a, b) => a + b, 0) }));
  const maxAbs = Math.max(...rows.map(r => Math.abs(r.tot)), 1);
  h += `<h2>Coin bazında</h2><div class="card"><table><thead><tr><th>Coin</th><th>İşlem</th><th>Toplam</th><th>Ort.</th><th class="bar"></th></tr></thead><tbody>`;
  for (const r of rows.sort((a, b) => b.tot - a.tot)) {
    const w = Math.abs(r.tot) / maxAbs * 50;
    h += `<tr><td>${coin(r.s)}</td><td>${r.n}</td><td class="${cls(r.tot)}">${fR(r.tot, 1)}</td><td>${fR(r.tot / Math.max(r.n, 1))}</td>
      <td class="bar"><div class="hbar"><span class="mid"></span><i style="${r.tot >= 0 ? `left:50%;width:${w}%;background:var(--series)` : `right:50%;width:${w}%;background:var(--neg)`}"></i></div></td></tr>`;
  }
  h += `</tbody></table></div>`;

  // per year
  const yr = {};
  for (const t of R.trades) { const y = new Date(t.entryTime).getUTCFullYear(); (yr[y] ||= []).push(t.R); }
  h += `<h2>Yıl bazında</h2><div class="card"><table><thead><tr><th>Yıl</th><th>İşlem</th><th>Kazanma</th><th>Toplam</th><th>Ort.</th></tr></thead><tbody>`;
  for (const y of Object.keys(yr).sort()) {
    const a = yr[y], tot = a.reduce((x, z) => x + z, 0);
    h += `<tr><td>${y}</td><td>${a.length}</td><td>${(a.filter(x => x > 0).length / a.length * 100).toFixed(0)}%</td><td class="${cls(tot)}">${fR(tot, 1)}</td><td>${fR(tot / a.length)}</td></tr>`;
  }
  h += `</tbody></table></div>`;

  // last closed trades
  const closed = R.trades.filter(t => t.reason !== "open").sort((a, b) => b.exitTime - a.exitTime).slice(0, 12);
  h += `<h2>Son kapanan işlemler</h2><div class="card"><table><thead><tr><th>Coin</th><th>Yön</th><th>Giriş</th><th>Çıkış</th><th>Sonuç</th></tr></thead><tbody>`;
  for (const t of closed)
    h += `<tr><td>${coin(t.symbol)}</td><td>${t.side === 1 ? "L" : "S"}</td><td>${fDate(t.entryTime)}</td><td>${fDate(t.exitTime)}</td><td class="${cls(t.R)}">${fR(t.R)}</td></tr>`;
  h += `</tbody></table></div>`;
  return { html: h, after: () => drawEquity($("#eq"), st.curve) };
}

function viewBilgi() {
  return `<h2>Sistem nasıl çalışır?</h2><div class="card">
    <ul class="rules">
      <li><b>Long:</b> Günlük kapanış son 20 günün en yükseğinin üstünde. Coin ve BTC kendi günlük EMA100'lerinin üstünde.</li>
      <li><b>Short:</b> Bunun tersi: kapanış 20 günün en düşüğünün altında, coin ve BTC EMA100 altında.</li>
      <li><b>İlk stop:</b> 2 × ATR(14). <b>Çıkış:</b> sabit hedef yok; stop, en iyi kapanışın 3 × ATR gerisinden fiyatı izler.</li>
      <li><b>Risk:</b> İşlem başına bakiyenin %0,5'i.</li>
    </ul></div>
    <h2>Neden bu strateji?</h2><div class="card small">
    Akademik araştırmalarda kriptoda en sağlam bulunan avantaj trend takibidir (time-series momentum).
    Kendi testimizde OB/FVG, MTF pullback ve likidite sweep kurulumları rastgele girişten iyi çıkmadı; komisyonla zarar etti.
    Bu sistem denenen 36 parametre setinin 36'sında komisyon sonrası kârlı çıktı.</div>
    <h2>Bildirimler</h2><div class="card small">
    Telefon bildirimleri GitHub'da her 4 saatte bir çalışan tarayıcıdan <b>ntfy</b> uygulamasına gelir.
    Bu uygulama aynı kuralları Binance spot verisiyle telefonunda kendisi hesaplar; sunucu ve hesap gerektirmez.</div>
    <h2>Önemli</h2><div class="card small">
    Bu uygulama emir vermez ve yatırım tavsiyesi değildir. Geçmiş test sonuçları gelecekteki getiriyi garanti etmez.
    Kripto ve kaldıraçlı işlemler sermayenin tamamını kaybetme riski taşır. Kararlar ve riskler sana aittir.</div>
    <div class="small muted" style="text-align:center;margin-top:16px">İNDİTAKTÖR · v1</div>`;
}

// ---------------------------------------------------------------- equity chart
function niceTicks(min, max, count = 4) {
  const span = max - min || 1, step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0);
  const out = [];
  for (let v = Math.floor(min / step) * step; v < max + step - 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

function drawEquity(el, curve) {
  if (!el || !curve?.length) return;
  const W = Math.max(300, el.clientWidth), H = 210, m = { l: 40, r: 10, t: 10, b: 24 };
  const pts = [{ time: CFG.start, cumR: 0 }, ...curve];
  const x0 = pts[0].time, x1 = pts[pts.length - 1].time;
  const yMin = Math.min(0, ...pts.map(p => p.cumR)), yMax = Math.max(...pts.map(p => p.cumR));
  const ticks = niceTicks(yMin, yMax);
  const lo = Math.min(yMin, ticks[0]), hi = Math.max(yMax, ticks[ticks.length - 1]);
  const X = t => m.l + (t - x0) / (x1 - x0) * (W - m.l - m.r);
  const Y = v => m.t + (hi - v) / (hi - lo) * (H - m.t - m.b);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Kümülatif sonuç, R cinsinden">`;
  for (const v of ticks) {
    svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--${v === 0 ? "axis" : "grid"})" stroke-width="1"/>`;
    svg += `<text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="11" fill="var(--ink-2)" class="num">${v}R</text>`;
  }
  for (let y = new Date(x0).getUTCFullYear() + 1; Date.UTC(y, 0, 1) < x1; y++) {
    const xx = X(Date.UTC(y, 0, 1));
    svg += `<text x="${xx}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--ink-2)">${y}</text>`;
  }
  const d = pts.map((p, i) => `${i ? "L" : "M"}${X(p.time).toFixed(1)},${Y(p.cumR).toFixed(1)}`).join("");
  svg += `<path d="${d}" fill="none" stroke="var(--series)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  svg += `<line id="xh" y1="${m.t}" y2="${H - m.b}" stroke="var(--axis)" stroke-width="1" visibility="hidden"/>`;
  svg += `<circle id="xd" r="4.5" fill="var(--series)" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>`;
  svg += `<rect x="${m.l}" y="0" width="${W - m.l - m.r}" height="${H}" fill="transparent" id="hit"/></svg><div class="tip" id="tip"></div>`;
  el.innerHTML = svg;
  const s = el.querySelector("svg"), xh = el.querySelector("#xh"), xd = el.querySelector("#xd"), tip = el.querySelector("#tip");
  const move = ev => {
    const r = s.getBoundingClientRect();
    const px = (ev.clientX - r.left) / r.width * W;
    const t = x0 + (px - m.l) / (W - m.l - m.r) * (x1 - x0);
    let lo_ = 1, hi_ = pts.length - 1;
    while (lo_ < hi_) { const mid = (lo_ + hi_) >> 1; if (pts[mid].time < t) lo_ = mid + 1; else hi_ = mid; }
    const p = pts[lo_];
    const cx = X(p.time), cy = Y(p.cumR);
    xh.setAttribute("x1", cx); xh.setAttribute("x2", cx); xh.setAttribute("visibility", "visible");
    xd.setAttribute("cx", cx); xd.setAttribute("cy", cy); xd.setAttribute("visibility", "visible");
    tip.innerHTML = `<b>${fDate(p.time)}</b> · toplam ${fR(p.cumR, 1)}<br>${coin(p.t.symbol)} ${p.t.side === 1 ? "LONG" : "SHORT"} ${fR(p.t.R)}`;
    tip.style.display = "block";
    const left = cx / W * r.width;
    tip.style.left = Math.min(Math.max(0, left - tip.offsetWidth / 2), r.width - tip.offsetWidth) + "px";
    tip.style.top = Math.max(0, cy / H * r.height - tip.offsetHeight - 12) + "px";
  };
  const leave = () => { xh.setAttribute("visibility", "hidden"); xd.setAttribute("visibility", "hidden"); tip.style.display = "none"; };
  s.addEventListener("pointermove", move);
  s.addEventListener("pointerdown", move);
  s.addEventListener("pointerleave", leave);
}

// ---------------------------------------------------------------- render
function render() {
  updateStatus();
  document.querySelectorAll(".tabs button").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === S.tab));
  if (S.error && !S.res) {
    view.innerHTML = `<div class="card err">Veri alınamadı: ${S.error}<br><span class="small muted">İnternet bağlantını kontrol edip ↻ ile tekrar dene.</span></div>`;
    return;
  }
  if (!S.res) { view.innerHTML = `<div class="card muted">Binance'ten 5 yıllık günlük veri alınıyor ve sistem hesaplanıyor…</div>`; return; }
  const out = { islemler: viewIslemler, hesap: viewHesap, performans: viewPerformans, bilgi: viewBilgi }[S.tab]();
  view.innerHTML = typeof out === "string" ? out : out.html;
  if (out.after) out.after();
  if (S.tab === "hesap") {
    const bind = (id, key) => $(id).addEventListener("change", e => {
      const v = parseFloat(e.target.value);
      if (v > 0) { S[key] = v; localStorage.setItem("inditaktor:" + key, v); render(); }
    });
    bind("#bal", "balance"); bind("#risk", "risk");
  }
}

document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => {
  S.tab = b.dataset.tab; render(); window.scrollTo({ top: 0 });
}));
$("#refresh").addEventListener("click", () => refreshAll(false));
let resizeT;
window.addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => S.tab === "performans" && render(), 200); });

setInterval(async () => {
  if (document.visibilityState !== "visible" || !S.res) return;
  await refreshPrices();
  if (S.tab === "islemler" || S.tab === "hesap") {
    const y = window.scrollY, active = document.activeElement?.id;
    if (active !== "bal" && active !== "risk") { render(); window.scrollTo(0, y); }
  }
}, 30_000);
setInterval(() => document.visibilityState === "visible" && refreshAll(false), 30 * 60_000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && S.res && Date.now() - S.res.asOf > 2 * DAY) refreshAll(false);
});

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
render();
refreshAll(false);
