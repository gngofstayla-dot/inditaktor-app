// İNDİTAKTÖR · professional candlestick chart on <canvas>
// pan / pinch-zoom / wheel, price-axis scaling, crosshair, system overlays
// (EMA100, 20-day channel, trailing stops, trade markers, key levels) and
// user drawings (horizontal line, trend line, measure) saved per symbol.
const DAY = 86_400_000;
const DUR = { "1d": DAY, "1w": 7 * DAY };
const AX = 68, TH = 22;                         // price-axis width, time-axis height
const MON = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ok = v => v != null && Number.isFinite(v);

const svg = d => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${d}</svg>`;
const ICO = {
  none: svg(`<path d="M12 3v18M3 12h18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/>`),
  hline: svg(`<path d="M3 12h18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="8" cy="12" r="2.2" fill="currentColor"/>`),
  trend: svg(`<path d="M4 19L20 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="4" cy="19" r="2.2" fill="currentColor"/><circle cx="20" cy="5" r="2.2" fill="currentColor"/>`),
  measure: svg(`<path d="M5 19V5M5 5l-2 2.5M5 5l2 2.5M19 5v14M19 19l-2-2.5M19 19l2-2.5M8 12h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`),
  erase: svg(`<path d="M8 20h12M5 15l7-9 6 5-6 8H8z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`),
  fs: svg(`<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`),
};
const TOOL_HINT = {
  none: "Kaydır: geçmişe git · İki parmak: yakınlaştır · Dokun: artı imleci · Çift dokun: sıfırla · Fiyat eksenini sürükle: dikey ölçek",
  hline: "Çizgiyi koymak istediğin fiyata dokun (mıknatıs açıksa muma yapışır).",
  trend: "Trend çizgisi: önce birinci noktaya, sonra ikinci noktaya dokun.",
  measure: "Ölçmek için iki noktaya dokun: % değişim, gün sayısı ve ATR katı gösterilir.",
  erase: "Silmek istediğin çizime dokun.",
};

// daily rows -> active timeframe (weekly bars start on Monday)
function series(p, tf) {
  if (tf === "1d") {
    const idx = p.t.map((_, i) => i);
    return { t: p.t, o: p.o, h: p.h, l: p.l, c: p.c, last: idx, map: idx, n: p.n };
  }
  const t = [], o = [], h = [], l = [], c = [], last = [], map = new Array(p.n);
  let w = -1, key = null;
  for (let i = 0; i < p.n; i++) {
    const k = p.t[i] - ((new Date(p.t[i]).getUTCDay() + 6) % 7) * DAY;
    if (k !== key) { key = k; w++; t.push(k); o.push(p.o[i]); h.push(p.h[i]); l.push(p.l[i]); c.push(p.c[i]); last.push(i); }
    else { h[w] = Math.max(h[w], p.h[i]); l[w] = Math.min(l[w], p.l[i]); c[w] = p.c[i]; last[w] = i; }
    map[i] = w;
  }
  return { t, o, h, l, c, last, map, n: t.length };
}

// Support/resistance zones from confirmed daily swing pivots (same method as inditaktor/zones.py).
// Visual aid only: in the 2022-2026 test, entries at these zones did not beat random levels.
export function srZones(p, L = 5, lookback = 250, tol = 0.6, minTouch = 2) {
  const n = p.n, i = n - 1, a = p.a[i];
  if (!(a > 0) || n < 2 * L + 2) return [];
  const pts = [];
  for (let j = Math.max(L, i - lookback - L); j <= i - L; j++) {
    let isH = true, isL = true;
    for (let k = j - L; k <= j + L; k++) { if (p.h[k] > p.h[j]) isH = false; if (p.l[k] < p.l[j]) isL = false; }
    if (j + L < i - lookback) continue;
    if (isH) pts.push([p.h[j], j]);
    if (isL) pts.push([p.l[j], j]);
  }
  pts.sort((x, y) => x[0] - y[0]);
  const groups = [];
  for (const pt of pts) {
    const g = groups[groups.length - 1];
    if (g && pt[0] - g[g.length - 1][0] <= tol * a) g.push(pt); else groups.push([pt]);
  }
  return groups.filter(g => g.length >= minTouch).map(g => {
    let lo = Math.min(...g.map(x => x[0])), hi = Math.max(...g.map(x => x[0]));
    if (hi - lo < 0.3 * a) { const m = (hi + lo) / 2; lo = m - 0.15 * a; hi = m + 0.15 * a; }
    return { lo, hi, touches: g.length, from: Math.min(...g.map(x => x[1])) };
  });
}

function niceStep(span, count) {
  const s0 = span / Math.max(1, count), mag = 10 ** Math.floor(Math.log10(s0));
  return [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= s0);
}

export function createChart(root, o) {
  // o: { p, trades, open, pending, trig, metal, sym, name, livePrice, fmt, state, onChange }
  const st = o.state;
  st.tf ??= "1d"; st.tool ??= "none"; st.yz ??= 1; st.fs ??= false;
  st.ov ??= { ema: true, ch: !o.open, stop: true, tr: true, lv: true, mag: true };
  st.ov.zn ??= true;
  const zones = srZones(o.p);
  const drawKey = "inditaktor:draw:" + o.sym;
  let drawings = []; try { drawings = JSON.parse(localStorage.getItem(drawKey)) || []; } catch { drawings = []; }
  const save = () => localStorage.setItem(drawKey, JSON.stringify(drawings));

  const chip = (k, label) => `<button class="cx-chip" data-ov="${k}" aria-pressed="${!!st.ov[k]}">${label}</button>`;
  root.innerHTML = `
    <div class="cx-bar">
      <div class="cx-seg" data-g="tf"><button data-v="1d">1G</button><button data-v="1w">1H</button></div>
      <div class="cx-seg cx-tools" data-g="tool">${["none", "hline", "trend", "measure", "erase"].map(k =>
        `<button data-v="${k}" title="${{ none: "Gezin / artı imleci", hline: "Yatay çizgi", trend: "Trend çizgisi", measure: "Ölç", erase: "Sil" }[k]}">${ICO[k]}</button>`).join("")}</div>
      <button class="cx-ic" data-act="fs" title="Tam ekran">${ICO.fs}</button>
    </div>
    <div class="cx-chips">${chip("zn", "Destek/Direnç")}${chip("ema", "EMA100")}${chip("ch", "20g kanal")}${chip("stop", "İz süren stop")}${chip("tr", "İşlemler")}${chip("lv", "Seviyeler")}${chip("mag", "Mıknatıs")}</div>
    <div class="cx-wrap"><canvas></canvas><div class="cx-leg"></div><button class="cx-last" hidden>Son mum ›</button></div>
    <div class="cx-hint"><span></span><button class="cx-clear" hidden>Tüm çizimleri sil</button></div>`;
  const cv = root.querySelector("canvas"), ctx = cv.getContext("2d");
  const wrap = root.querySelector(".cx-wrap"), leg = root.querySelector(".cx-leg");
  const hintEl = root.querySelector(".cx-hint span"), clearBtn = root.querySelector(".cx-clear"), lastBtn = root.querySelector(".cx-last");

  let D, ov, W = 300, H = 300, pw = 200, ph = 200, dpr = 1, raf = 0;
  let lo = 0, hi = 1;                                // visible price range (set in draw)
  let cross = null, draft = null, measure = null, price = o.livePrice;
  const p = o.p;

  // ------------------------------------------------------------ data per timeframe
  function build() {
    D = series(p, st.tf);
    const mv = a => D.last.map(d => a[d]);
    ov = { ema: mv(p.e), hh: mv(p.hh), ll: mv(p.ll), stops: [], marks: [] };
    for (const t of o.trades) {
      const pts = new Map();
      t.path.forEach((v, k) => { const d = t.j + k; if (d < p.n) pts.set(D.map[d], v); });
      ov.stops.push([...pts.entries()].sort((a, b) => a[0] - b[0]));
      ov.marks.push({ w: D.map[t.j], side: t.side, entry: t.entry, open: t.reason === "open", R: t.R,
        xw: t.reason === "open" ? D.n - 1 : D.map[t.exitK], xp: t.reason === "open" ? null : t.exitPx });
    }
  }
  const dur = () => DUR[st.tf];
  const timeOf = i => i <= D.n - 1 ? D.t[Math.max(0, i)] : D.t[D.n - 1] + (i - (D.n - 1)) * dur();
  function idxOfT(t) {
    if (t > D.t[D.n - 1]) return D.n - 1 + Math.round((t - D.t[D.n - 1]) / dur());
    let a = 0, b = D.n - 1;
    while (a < b) { const m = (a + b + 1) >> 1; if (D.t[m] <= t) a = m; else b = m - 1; }
    return a;
  }

  // ------------------------------------------------------------ geometry
  const X = i => pw - (st.end - i) * st.bw - st.bw / 2;
  const idxAt = x => st.end - (pw - x - st.bw / 2) / st.bw;
  const Y = v => (hi - v) / (hi - lo) * ph;
  const V = y => hi - y / ph * (hi - lo);
  function clampEnd() { st.end = clamp(st.end, Math.min(10, D.n - 1), D.n - 1 + pw / st.bw * 0.75); }
  function resetView() {
    st.bw = st.tf === "1w" ? (W < 520 ? 7 : 9) : (W < 520 ? 5 : 8); st.yz = 1;
    st.end = D.n - 1 + Math.round(pw / st.bw * 0.12);
  }

  function resize() {
    W = Math.max(280, wrap.clientWidth);
    const top = wrap.getBoundingClientRect().top;
    H = st.fs ? Math.max(260, innerHeight - top - 52) : Math.round(clamp(innerHeight * 0.56, 320, 640));
    dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    cv.style.width = W + "px"; cv.style.height = H + "px";
    pw = W - AX; ph = H - TH;
    if (st.end == null || st.tfBuilt !== st.tf) { resetView(); st.tfBuilt = st.tf; }
    clampEnd(); dirty();
  }
  const dirty = () => { if (!raf) raf = requestAnimationFrame(draw); };
  const flush = () => { if (raf) { cancelAnimationFrame(raf); draw(); } };   // geometry must be current before reading it

  // ------------------------------------------------------------ drawing helpers
  let C = {};
  function colors() {
    const cs = getComputedStyle(root), g = n => cs.getPropertyValue(n).trim();
    C = { surface: g("--surface"), ink: g("--ink"), ink2: g("--ink-2"), grid: g("--grid"), axis: g("--axis"),
      up: g("--long"), dn: g("--short"), series: g("--series"), warn: g("--warn"), good: g("--good"), bad: g("--bad") };
  }
  const font = (px, w = 500) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  function line(x1, y1, x2, y2, color, w = 1, dash = null) {
    ctx.beginPath(); ctx.setLineDash(dash || []); ctx.strokeStyle = color; ctx.lineWidth = w;
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
  }
  function alpha(color, a) {
    if (color.startsWith("#") && color.length === 7) return color + Math.round(a * 255).toString(16).padStart(2, "0");
    return color;
  }
  function pill(x, y, text, bg, fg, align = "left") {
    ctx.font = font(11, 600);
    const w = ctx.measureText(text).width + 10, h = 17;
    const x0 = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
    ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(x0, y - h / 2, w, h, 4); ctx.fill();
    ctx.fillStyle = fg; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText(text, x0 + 5, y + 0.5);
    return w;
  }
  const short = v => v >= 1e5 ? (v / 1000).toFixed(0) + "k" : v >= 1e4 ? (v / 1000).toFixed(1) + "k" : null;

  // ------------------------------------------------------------ key price lines
  function levels() {
    const L = [];
    if (ok(price)) L.push({ v: price, color: C.series, label: "Fiyat", solid: true });
    if (o.open) {
      L.push({ v: o.open.entry, color: C.ink2, label: "Giriş" });
      L.push({ v: o.open.stop, color: C.warn, label: "Stop" });
    } else if (o.pending) {
      L.push({ v: o.pending.stop, color: C.warn, label: "İlk stop" });
    } else if (o.trig) {
      L.push({ v: o.trig.hi, color: C.up, label: "Long tetik" });
      if (!o.metal) L.push({ v: o.trig.lo, color: C.dn, label: "Short tetik" });
    }
    return L;
  }

  // ------------------------------------------------------------ main draw
  function draw() {
    raf = 0; colors();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.surface; ctx.fillRect(0, 0, W, H);
    const i0 = Math.max(0, Math.floor(idxAt(0)) - 1), i1 = Math.min(D.n - 1, Math.ceil(idxAt(pw)) + 1);
    const L = st.ov.lv ? levels() : [];

    // ---- y range: visible candles + visible overlays + key lines
    let a = Infinity, b = -Infinity;
    const inc = v => { if (ok(v)) { a = Math.min(a, v); b = Math.max(b, v); } };
    for (let i = i0; i <= i1; i++) { inc(D.l[i]); inc(D.h[i]); if (st.ov.ema) inc(ov.ema[i]); if (st.ov.ch) { inc(ov.hh[i]); inc(ov.ll[i]); } }
    if (st.ov.stop) for (const s of ov.stops) for (const [w, v] of s) if (w >= i0 && w <= i1) inc(v);
    if (!Number.isFinite(a)) { inc(D.l[D.n - 1]); inc(D.h[D.n - 1]); }
    const span0 = b - a;
    for (const l of L) if (l.v > a - span0 * 0.6 && l.v < b + span0 * 0.6) inc(l.v);   // keep far levels off-scale
    const pad = (b - a) * 0.08 || b * 0.01, mid = (a + b) / 2, half = ((b - a) / 2 + pad) * st.yz;
    lo = mid - half; hi = mid + half;
    if (st.yz === 1) hi += (hi - lo) * (58 / Math.max(120, ph - 58));   // headroom under the legend

    // ---- grid + price axis ticks
    const step = niceStep(hi - lo, Math.max(3, Math.floor(ph / 56)));
    const dec = Math.max(0, -Math.floor(Math.log10(step)) + (step / 10 ** Math.floor(Math.log10(step)) === 2.5 ? 1 : 0));
    const ticks = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
    ctx.lineWidth = 1;
    for (const v of ticks) line(0, Math.round(Y(v)) + 0.5, pw, Math.round(Y(v)) + 0.5, C.grid);

    // ---- time axis labels + vertical grid
    ctx.font = font(11); ctx.fillStyle = C.ink2; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    let lastX = -1e9;
    for (let i = Math.max(1, i0); i <= i1; i++) {
      const d0 = new Date(D.t[i - 1]), d1 = new Date(D.t[i]);
      if (d0.getUTCMonth() === d1.getUTCMonth()) continue;
      const x = X(i); if (x < 20 || x > pw - 20 || x - lastX < 58) continue;
      const yr = d1.getUTCMonth() === 0;
      if (st.tf === "1w" && !yr && d1.getUTCMonth() % 3) continue;
      line(Math.round(x) + 0.5, 0, Math.round(x) + 0.5, ph, C.grid);
      ctx.fillStyle = yr ? C.ink : C.ink2; ctx.font = font(11, yr ? 700 : 500);
      ctx.fillText(yr ? String(d1.getUTCFullYear()) : MON[d1.getUTCMonth()], x, ph + TH / 2);
      lastX = x;
    }

    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();

    // ---- 20-day channel (fill + dashed borders)
    if (st.ov.ch) {
      ctx.beginPath(); let started = false, back = [];
      for (let i = i0; i <= i1; i++) {
        if (!ok(ov.hh[i]) || !ok(ov.ll[i])) continue;
        const x = X(i);
        if (!started) { ctx.moveTo(x, Y(ov.hh[i])); started = true; } else ctx.lineTo(x, Y(ov.hh[i]));
        back.push([x, Y(ov.ll[i])]);
      }
      for (let k = back.length - 1; k >= 0; k--) ctx.lineTo(back[k][0], back[k][1]);
      ctx.closePath(); ctx.fillStyle = alpha(C.series, 0.06); if (started) ctx.fill();
      for (const [arr, col] of [[ov.hh, C.up], [ov.ll, C.dn]]) {
        ctx.beginPath(); ctx.setLineDash([3, 3]); ctx.strokeStyle = col; ctx.lineWidth = 1; let pen = false;
        for (let i = i0; i <= i1; i++) {
          if (!ok(arr[i])) { pen = false; continue; }
          const x = X(i), y = Y(arr[i]);
          if (!pen) { ctx.moveTo(x - st.bw / 2, y); pen = true; } else { ctx.lineTo(x - st.bw / 2, y); }
          ctx.lineTo(x + st.bw / 2, y);
        }
        ctx.stroke(); ctx.setLineDash([]);
      }
    }

    // ---- support / resistance zones (daily pivots; drawn from their first touch to the right edge)
    if (st.ov.zn) {
      const ref = ok(price) ? price : D.c[D.n - 1];
      for (const z of zones) {
        if (z.hi < lo || z.lo > hi) continue;
        const sup = z.hi < ref, res = z.lo > ref, col = sup ? C.up : res ? C.dn : C.ink2;
        const x0 = Math.max(0, X(D.map[z.from]) - st.bw / 2), y0 = Y(z.hi), y1 = Y(z.lo);
        ctx.fillStyle = alpha(col, 0.13); ctx.fillRect(x0, y0, pw - x0, Math.max(2, y1 - y0));
        line(x0, y0, pw, y0, alpha(col, 0.5), 1); line(x0, y1, pw, y1, alpha(col, 0.5), 1);
        ctx.font = font(10, 700); ctx.fillStyle = col; ctx.textAlign = "right"; ctx.textBaseline = "bottom";
        ctx.fillText(`${sup ? "Destek" : res ? "Direnç" : "Bölge"} ×${z.touches}`, pw - 6, y0 - 1);
      }
    }

    // ---- trade zones (entry -> exit, colored by result)
    if (st.ov.tr) for (const m of ov.marks) {
      if (m.xw < i0 || m.w > i1) continue;
      const x1 = X(m.w) - st.bw / 2, x2 = X(m.xw) + st.bw / 2;
      const endPx = m.xp ?? (ok(price) ? price : D.c[D.n - 1]);
      const win = (endPx - m.entry) * m.side > 0;
      ctx.fillStyle = alpha(win ? C.up : C.dn, 0.10);
      ctx.fillRect(x1, Math.min(Y(m.entry), Y(endPx)), x2 - x1, Math.abs(Y(endPx) - Y(m.entry)));
    }

    // ---- EMA100
    if (st.ov.ema) {
      ctx.beginPath(); ctx.strokeStyle = C.ink2; ctx.lineWidth = 1.6; let pen = false;
      for (let i = i0; i <= i1; i++) {
        if (!ok(ov.ema[i])) { pen = false; continue; }
        if (!pen) { ctx.moveTo(X(i), Y(ov.ema[i])); pen = true; } else ctx.lineTo(X(i), Y(ov.ema[i]));
      }
      ctx.stroke();
    }

    // ---- candles
    const body = Math.max(1, Math.round(st.bw * 0.68));
    for (let i = i0; i <= i1; i++) {
      const up = D.c[i] >= D.o[i], col = up ? C.up : C.dn, x = Math.round(X(i));
      ctx.fillStyle = col;
      ctx.fillRect(x, Math.round(Y(D.h[i])), 1, Math.max(1, Math.round(Y(D.l[i]) - Y(D.h[i]))));
      if (st.bw >= 3) {
        const yT = Math.round(Y(Math.max(D.o[i], D.c[i]))), yB = Math.round(Y(Math.min(D.o[i], D.c[i])));
        ctx.fillRect(x - Math.floor((body - 1) / 2), yT, body, Math.max(1, yB - yT));
      }
    }

    // ---- trailing stops (step line)
    if (st.ov.stop) for (const s of ov.stops) {
      ctx.beginPath(); ctx.strokeStyle = C.warn; ctx.lineWidth = 1.6; let pen = false;
      for (const [w, v] of s) {
        if (w < i0 - 1 || w > i1 + 1) { pen = false; continue; }
        const x = X(w), y = Y(v);
        if (!pen) { ctx.moveTo(x - st.bw / 2, y); pen = true; } else ctx.lineTo(x - st.bw / 2, y);
        ctx.lineTo(x + st.bw / 2, y);
      }
      ctx.stroke();
    }

    // ---- trade markers
    if (st.ov.tr) for (const m of ov.marks) {
      if (m.w >= i0 && m.w <= i1) {
        const x = X(m.w), col = m.side === 1 ? C.up : C.dn;
        const y = m.side === 1 ? Y(D.l[m.w]) + 10 : Y(D.h[m.w]) - 10, s = 6;
        ctx.fillStyle = col; ctx.beginPath();
        if (m.side === 1) { ctx.moveTo(x, y - s); ctx.lineTo(x - s, y + s); ctx.lineTo(x + s, y + s); }
        else { ctx.moveTo(x, y + s); ctx.lineTo(x - s, y - s); ctx.lineTo(x + s, y - s); }
        ctx.closePath(); ctx.fill();
        if (st.bw >= 5) pill(x, m.side === 1 ? y + s + 11 : y - s - 11, m.side === 1 ? "L" : "S", col, "#fff", "center");
      }
      if (!m.open && m.xw >= i0 && m.xw <= i1) {
        const x = X(m.xw), y = Y(m.xp);
        ctx.strokeStyle = C.ink; ctx.lineWidth = 1.6;
        line(x - 4, y - 4, x + 4, y + 4, C.ink, 1.6); line(x - 4, y + 4, x + 4, y - 4, C.ink, 1.6);
        if (st.bw >= 4) {
          const txt = (m.R >= 0 ? "+" : "−") + Math.abs(m.R).toFixed(1) + "R";
          pill(x + 7, m.side === 1 ? y + 12 : y - 12, txt, m.R >= 0 ? C.up : C.dn, "#fff");
        }
      }
    }
    if (o.pending) {
      const x = X(D.n - 1) + st.bw * 1.5, col = o.pending.side === 1 ? C.up : C.dn;
      pill(x, Y(D.c[D.n - 1]), "YENİ " + (o.pending.side === 1 ? "LONG" : "SHORT"), col, "#fff");
    }

    // ---- key level lines
    for (const l of L) if (l.v >= lo && l.v <= hi) line(0, Math.round(Y(l.v)) + 0.5, pw, Math.round(Y(l.v)) + 0.5, l.color, 1, l.solid ? [1, 2] : [6, 4]);

    // ---- user drawings
    const xOfT = t => X(idxOfT(t));
    for (const d of drawings) {
      if (d.type === "h") line(0, Y(d.v), pw, Y(d.v), C.series, 1.5);
      else if (d.type === "t") {
        const x1 = xOfT(d.a.t), y1 = Y(d.a.v), x2 = xOfT(d.b.t), y2 = Y(d.b.v);
        line(x1, y1, x2, y2, C.series, 2);
        ctx.fillStyle = C.series; for (const [x, y] of [[x1, y1], [x2, y2]]) { ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill(); }
      }
    }
    if (draft) {
      const x1 = xOfT(draft.a.t), y1 = Y(draft.a.v);
      ctx.fillStyle = C.series; ctx.beginPath(); ctx.arc(x1, y1, 4, 0, 7); ctx.fill();
      if (draft.cur) line(x1, y1, xOfT(draft.cur.t), Y(draft.cur.v), C.series, 2, [4, 3]);
    }
    if (measure) {
      const b2 = measure.b || measure.cur;
      const x1 = xOfT(measure.a.t), y1 = Y(measure.a.v);
      if (b2) {
        const x2 = xOfT(b2.t), y2 = Y(b2.v), up = b2.v >= measure.a.v, col = up ? C.up : C.dn;
        ctx.fillStyle = alpha(col, 0.14); ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
        ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.strokeRect(Math.min(x1, x2) + 0.5, Math.min(y1, y2) + 0.5, Math.abs(x2 - x1), Math.abs(y2 - y1));
        line(x1, y1, x2, y2, col, 1.5, [4, 3]);
        const pct = (b2.v / measure.a.v - 1) * 100, bars = Math.round(idxOfT(b2.t) - idxOfT(measure.a.t));
        const atr = p.a[p.n - 1], atrs = Math.abs(b2.v - measure.a.v) / atr;
        const txt = `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(2)}% · ${Math.abs(bars)} ${st.tf === "1d" ? "gün" : "hafta"} · ${atrs.toFixed(1)} ATR`;
        ctx.font = font(11, 600);
        const tw = ctx.measureText(txt).width + 10;
        pill(clamp((x1 + x2) / 2, tw / 2 + 2, pw - tw / 2 - 2), clamp(Math.min(y1, y2) - 12, 10, ph - 10), txt, col, "#fff", "center");
      } else { ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(x1, y1, 4, 0, 7); ctx.fill(); }
    }

    // ---- crosshair
    if (cross) {
      const x = Math.round(X(cross.i)) + 0.5;
      line(x, 0, x, ph, C.ink2, 1, [4, 4]);
      line(0, Math.round(cross.y) + 0.5, pw, Math.round(cross.y) + 0.5, C.ink2, 1, [4, 4]);
    }
    ctx.restore();

    // ---- price axis
    ctx.fillStyle = C.surface; ctx.fillRect(pw, 0, AX, H);
    line(pw + 0.5, 0, pw + 0.5, ph, C.axis);
    line(0, ph + 0.5, pw, ph + 0.5, C.axis);
    ctx.font = font(11); ctx.fillStyle = C.ink2; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    for (const v of ticks) { const y = Y(v); if (y > 8 && y < ph - 8) ctx.fillText(short(v) || v.toFixed(dec), pw + 6, y); }

    // tags on the axis: key levels, drawings, crosshair (nudged apart)
    const tags = [];
    for (const l of L) if (l.v >= lo && l.v <= hi) tags.push({ y: Y(l.v), text: o.fmt(l.v), bg: l.color, sub: l.label });
    for (const d of drawings) if (d.type === "h" && d.v >= lo && d.v <= hi) tags.push({ y: Y(d.v), text: o.fmt(d.v), bg: C.series });
    tags.sort((u, w) => u.y - w.y);
    for (let k = 1; k < tags.length; k++) if (tags[k].y - tags[k - 1].y < 18) tags[k].y = tags[k - 1].y + 18;
    for (const t of tags) {
      pill(pw + 2, clamp(t.y, 9, ph - 9), t.text, t.bg, "#fff");
      if (t.sub) { ctx.font = font(10, 600); ctx.fillStyle = t.bg; ctx.textAlign = "right"; ctx.fillText(t.sub, pw - 4, clamp(t.y, 9, ph - 9) - 9); ctx.textAlign = "left"; }
    }
    if (cross) {
      pill(pw + 2, clamp(cross.y, 9, ph - 9), o.fmt(V(cross.y)), C.ink, C.surface);
      const d = new Date(D.t[cross.i]);
      const txt = `${String(d.getUTCDate()).padStart(2, "0")} ${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
      ctx.font = font(11, 600); const tw = ctx.measureText(txt).width + 10;
      pill(clamp(X(cross.i), tw / 2, pw - tw / 2), ph + TH / 2, txt, C.ink, C.surface, "center");
    }

    const xl = X(D.n - 1);
    lastBtn.hidden = xl >= 0 && xl <= pw;               // shown when the latest candle is off-screen
    legend();
  }

  // ------------------------------------------------------------ legend (DOM)
  function legend() {
    const i = cross ? cross.i : D.n - 1;
    const prev = i > 0 ? D.c[i - 1] : D.o[i], ch = (D.c[i] / prev - 1) * 100;
    const d = new Date(D.t[i]), f = o.fmt, cl = D.c[i] >= D.o[i] ? "up" : "dn";
    const parts = [`<b>${o.name}</b> <span class="muted">${st.tf === "1d" ? "1G" : "1H"} · ${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}</span>`,
      `<span class="${cl}">A ${f(D.o[i])} Y ${f(D.h[i])} D ${f(D.l[i])} K ${f(D.c[i])} ${ch >= 0 ? "+" : "−"}${Math.abs(ch).toFixed(2)}%</span>`];
    const extra = [];
    if (st.ov.ema && ok(ov.ema[i])) extra.push(`<span class="muted">EMA100 ${f(ov.ema[i])}</span>`);
    if (st.ov.ch && ok(ov.hh[i])) extra.push(`<span class="up">20g Y ${f(ov.hh[i])}</span> <span class="dn">20g D ${f(ov.ll[i])}</span>`);
    if (st.ov.stop) for (const s of ov.stops) { const hit = s.find(x => x[0] === i); if (hit) extra.push(`<span class="wr">Stop ${f(hit[1])}</span>`); }
    leg.innerHTML = parts.join("<br>") + (extra.length ? "<br>" + extra.join(" ") : "");
  }

  // ------------------------------------------------------------ point helpers
  function snapV(y, i) {
    const v = V(y);
    if (!st.ov.mag || i < 0 || i > D.n - 1) return v;
    let best = v, bd = 16;
    for (const c of [D.o[i], D.h[i], D.l[i], D.c[i]]) { const dd = Math.abs(Y(c) - y); if (dd < bd) { bd = dd; best = c; } }
    return best;
  }
  function pointAt(pt) {
    const i = clamp(Math.round(idxAt(pt.x)), 0, D.n - 1 + 200);
    return { t: timeOf(i), v: snapV(pt.y, i) };
  }
  const crossAt = pt => ({ i: clamp(Math.round(idxAt(pt.x)), 0, D.n - 1), y: clamp(pt.y, 0, ph) });
  function hitDrawing(pt) {
    for (let k = drawings.length - 1; k >= 0; k--) {
      const d = drawings[k];
      if (d.type === "h" && Math.abs(Y(d.v) - pt.y) < 14) return k;
      if (d.type === "t") {
        const x1 = X(idxOfT(d.a.t)), y1 = Y(d.a.v), x2 = X(idxOfT(d.b.t)), y2 = Y(d.b.v);
        const L2 = (x2 - x1) ** 2 + (y2 - y1) ** 2 || 1;
        const u = clamp(((pt.x - x1) * (x2 - x1) + (pt.y - y1) * (y2 - y1)) / L2, 0, 1);
        if (Math.hypot(pt.x - (x1 + u * (x2 - x1)), pt.y - (y1 + u * (y2 - y1))) < 14) return k;
      }
    }
    return -1;
  }

  // ------------------------------------------------------------ input
  const loc = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const ptrs = new Map(); let g = null, lastTap = 0, lastTapX = 0;
  cv.addEventListener("pointerdown", e => {
    flush();
    try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic or already released */ }
    const pt = loc(e); ptrs.set(e.pointerId, pt);
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], xm = (a.x + b.x) / 2;
      g = { mode: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, bw0: st.bw, im: idxAt(xm), xm };
      return;
    }
    if (ptrs.size > 2) return;
    g = { mode: pt.x > pw ? "axis" : "tap", x0: pt.x, y0: pt.y, end0: st.end, yz0: st.yz, moved: false,
      touch: e.pointerType !== "mouse", crossOn: !!cross };
  });
  cv.addEventListener("pointermove", e => {
    const pt = loc(e);
    if (!ptrs.has(e.pointerId)) {                                 // mouse hover
      flush();
      if (e.pointerType === "mouse" && pt.x < pw && pt.y < ph) {
        cross = crossAt(pt);
        if (draft) draft.cur = pointAt(pt);
        if (measure && !measure.b) measure.cur = pointAt(pt);
        dirty();
      }
      return;
    }
    ptrs.set(e.pointerId, pt);
    if (!g) return;
    if (g.mode === "pinch") {
      if (ptrs.size < 2) return;
      const [a, b] = [...ptrs.values()];
      st.bw = clamp(g.bw0 * Math.hypot(a.x - b.x, a.y - b.y) / g.d0, 1.5, 48);
      st.end = g.im + (pw - g.xm - st.bw / 2) / st.bw;
      clampEnd(); dirty(); return;
    }
    const dx = pt.x - g.x0, dy = pt.y - g.y0;
    if (!g.moved && Math.hypot(dx, dy) > 6) {
      g.moved = true;
      if (g.mode === "tap") g.mode = g.touch && g.crossOn ? "cross" : "pan";
    }
    if (!g.moved) return;
    if (g.mode === "pan") { st.end = g.end0 - dx / st.bw; clampEnd(); }
    else if (g.mode === "cross") cross = crossAt(pt);
    else if (g.mode === "axis") st.yz = clamp(g.yz0 * Math.exp(dy / 160), 0.15, 10);
    if (draft && g.mode === "cross") draft.cur = pointAt(pt);
    dirty();
  });
  const up = e => {
    flush();
    const pt = loc(e); ptrs.delete(e.pointerId);
    if (!g) return;
    if (g.mode === "pinch") { if (!ptrs.size) g = null; return; }
    if (!g.moved) {
      const now = Date.now(), dbl = now - lastTap < 320 && Math.abs(pt.x - lastTapX) < 30;
      lastTap = now; lastTapX = pt.x;
      if (g.mode === "axis") { if (dbl) st.yz = 1; }
      else tap(pt, g.touch, dbl);
      dirty();
    }
    g = null;
  };
  cv.addEventListener("pointerup", up);
  cv.addEventListener("pointercancel", e => { ptrs.delete(e.pointerId); g = null; });
  cv.addEventListener("pointerleave", e => { if (e.pointerType === "mouse" && !ptrs.size) { cross = null; dirty(); } });
  cv.addEventListener("wheel", e => {
    e.preventDefault(); flush();
    const pt = loc(e), im = idxAt(pt.x);
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { st.end += (e.deltaX || e.deltaY) / st.bw; }
    else { st.bw = clamp(st.bw * Math.exp(-e.deltaY * 0.0015), 1.5, 48); st.end = im + (pw - pt.x - st.bw / 2) / st.bw; }
    clampEnd(); dirty();
  }, { passive: false });
  cv.addEventListener("contextmenu", e => e.preventDefault());

  function tap(pt, touch, dbl) {
    switch (st.tool) {
      case "none":
        if (dbl) { resetView(); cross = null; }
        else if (touch) cross = cross ? null : crossAt(pt);
        break;
      case "hline": { const i = Math.round(idxAt(pt.x)); drawings.push({ type: "h", v: snapV(pt.y, i) }); save(); break; }
      case "trend":
        if (!draft) draft = { a: pointAt(pt) };
        else { drawings.push({ type: "t", a: draft.a, b: pointAt(pt) }); draft = null; save(); }
        break;
      case "measure":
        if (!measure || measure.b) measure = { a: pointAt(pt) };
        else measure.b = pointAt(pt);
        break;
      case "erase": { const k = hitDrawing(pt); if (k >= 0) { drawings.splice(k, 1); save(); } break; }
    }
    hint();
  }

  // ------------------------------------------------------------ toolbar
  function syncBar() {
    root.querySelectorAll('[data-g="tf"] button').forEach(b => b.setAttribute("aria-pressed", b.dataset.v === st.tf));
    root.querySelectorAll('[data-g="tool"] button').forEach(b => b.setAttribute("aria-pressed", b.dataset.v === st.tool));
    root.querySelectorAll(".cx-chip").forEach(b => b.setAttribute("aria-pressed", !!st.ov[b.dataset.ov]));
    root.classList.toggle("cx-fs", st.fs);
    document.body.classList.toggle("cx-noscroll", st.fs);
  }
  function hint() {
    let t = TOOL_HINT[st.tool];
    if (st.tool === "trend" && draft) t = "Şimdi ikinci noktaya dokun.";
    if (st.tool === "measure" && measure && !measure.b) t = "Şimdi ikinci noktaya dokun.";
    hintEl.textContent = t;
    clearBtn.hidden = !(st.tool === "erase" && drawings.length);
  }
  root.querySelector('[data-g="tf"]').addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b || b.dataset.v === st.tf) return;
    st.tf = b.dataset.v; cross = null; draft = null; measure = null; build(); resize(); syncBar();
  });
  root.querySelector('[data-g="tool"]').addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    st.tool = b.dataset.v; draft = null; if (st.tool !== "measure") measure = null;
    syncBar(); hint(); dirty();
  });
  root.querySelector(".cx-chips").addEventListener("click", e => {
    const b = e.target.closest(".cx-chip"); if (!b) return;
    st.ov[b.dataset.ov] = !st.ov[b.dataset.ov]; syncBar(); dirty();
  });
  root.querySelector('[data-act="fs"]').addEventListener("click", () => {
    st.fs = !st.fs; syncBar(); scrollTo(0, 0); setTimeout(resize, 30);
  });
  clearBtn.addEventListener("click", () => { drawings = []; save(); hint(); dirty(); });
  lastBtn.addEventListener("click", () => { resetView(); dirty(); });
  const ro = new ResizeObserver(() => { if (Math.abs(wrap.clientWidth - W) > 1) resize(); });
  ro.observe(wrap);
  const mq = matchMedia("(prefers-color-scheme: dark)"), onTheme = () => dirty();
  mq.addEventListener("change", onTheme);

  build(); syncBar(); hint(); resize();
  o.onChange?.();
  return {
    setPrice(v) { price = v; dirty(); },
    destroy() { ro.disconnect(); mq.removeEventListener("change", onTheme); document.body.classList.remove("cx-noscroll"); },
  };
}
