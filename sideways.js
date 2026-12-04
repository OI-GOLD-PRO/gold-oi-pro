// V4.9.173 — อินดี้ "กรอบไซด์เวย์": ตีกรอบสีชมพูรอบช่วงที่ราคาแกว่งแคบ
// เกณฑ์เดียวกับรายงาน XAUUSD M15 (4 ธ.ค. 2026): ความสูงกรอบไม่เกิน k×ATR(14) ณ แท่งเริ่ม
// ต่อเนื่องกันอย่างน้อย N ชั่วโมง แล้วคัดเอากรอบยาวที่สุดที่ไม่ทับกัน
// วาดอย่างเดียว — ไม่มีสัญญาณเข้า/ออก ไม่แจ้งเตือน
(function (root) {
  'use strict';
  const O = root.OI;
  if (!O || !O.chart || !O.series) return;

  const KEY = 'oi_sideways' + (O.psfx || '');
  const PINK = '#ff5cc8';
  const FILL = 'rgba(255,92,200,.07)';
  const FILL_CUR = 'rgba(255,92,200,.14)';
  const MAX_BOXES = 16;

  let on = true, kAtr = 2.2, minH = 6;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') {
      if (raw.on === false) on = false;
      if (+raw.k >= 1.2 && +raw.k <= 6) kAtr = +raw.k;
      if (+raw.h >= 1 && +raw.h <= 48) minH = +raw.h;
    }
  } catch (e) {}

  let zones = [], sig = '', calcAt = 0, requestUpdate = () => {}, font = '10px monospace', finds = 0;
  let barsCache = [], barsKey = '', barsAt = 0;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ on, k: kAtr, h: minH })); } catch (e) {} };
  const invalidate = () => { try { O.markDirty(); } catch (e) {} requestUpdate(); };

  // ATR(14) แบบ Wilder — ค่าเดียวกับที่ใช้ในรายงาน
  function atrArr(B, p) {
    const out = new Array(B.length), a = 1 / p;
    let v = null;
    for (let i = 0; i < B.length; i++) {
      const b = B[i], pc = i ? B[i - 1].close : b.close;
      const tr = Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
      v = v === null ? tr : v + a * (tr - v);
      out[i] = v;
    }
    return out;
  }

  // หากรอบ: ทุกแท่งเริ่ม ขยายไปข้างหน้าจนความสูงเกิน k×ATR · เก็บเฉพาะกรอบที่ยาวพอ · กรอบยาวสุดก่อน
  function compute(B) {
    const n = B.length;
    if (n < 40) return [];
    const A = atrArr(B, 14);
    const sec = (B[1] && B[1].time > B[0].time) ? B[1].time - B[0].time : 900;
    // พื้นขั้นต่ำ 24 แท่ง — TF สูง (H1/H4/D1) 6 ชม. คิดเป็นไม่กี่แท่ง ถ้าไม่มีพื้นจะได้กรอบเล็กเต็มจอ
    const minBars = Math.max(12, Math.min(400, Math.round(minH * 3600 / sec)));
    const cands = [];
    for (let a = 20; a < n - minBars; a++) {
      if (!(A[a] > 0)) continue;
      let hi = B[a].high, lo = B[a].low, j = a;
      const cap = kAtr * A[a];
      while (j + 1 < n) {
        const nh = hi > B[j + 1].high ? hi : B[j + 1].high;
        const nl = lo < B[j + 1].low ? lo : B[j + 1].low;
        if (nh - nl > cap) break;
        hi = nh; lo = nl; j++;
      }
      if (j - a + 1 >= minBars) cands.push([j - a + 1, a, j, lo, hi]);
    }
    cands.sort((x, y) => y[0] - x[0]);
    const chosen = [];
    for (let c = 0; c < cands.length; c++) {
      const a = cands[c][1], j = cands[c][2];
      let free = true;
      for (let q = 0; q < chosen.length; q++) {
        if (!(j < chosen[q].a || a > chosen[q].j)) { free = false; break; }
      }
      if (free) chosen.push({ a, j, lo: cands[c][3], hi: cands[c][4] });
    }
    chosen.sort((x, y) => x.a - y.a);
    return chosen.slice(-MAX_BOXES);
  }

  function draw(ctx, w, h) {
    if (!on) return;
    // จำแท่งไว้ชั่วคราว — อย่าให้ต้อง map แท่งใหม่ทุกเฟรมตอนลาก/ซูมกราฟ
    const raw = O.rawBars || [];
    const bkey = O.tf + '|' + O.displayedTF + '|' + raw.length + '|' + (raw.length ? raw[raw.length - 1][0] : 0);
    if (bkey !== barsKey || Date.now() - barsAt > 2000) {
      barsCache = O.chartBars ? O.chartBars() : [];
      barsKey = bkey; barsAt = Date.now();
    }
    const B = barsCache;
    if (!B || !B.length || B.length < 40) { zones = []; return; }
    const stamp = O.tf + '|' + B.length + '|' + B[B.length - 1].time + '|' + kAtr + '|' + minH;
    if (stamp !== sig || Date.now() - calcAt > 4000) {
      zones = compute(B);
      sig = stamp; calcAt = Date.now(); finds = zones.length;
      try { paintInfo(); } catch (e) {}
    }
    if (!zones.length) return;

    const ts = O.chart.timeScale();
    const step = ts.options().barSpacing || 6;
    const W = Math.min(w, ts.width() || w);
    const vr = ts.getVisibleLogicalRange ? ts.getVisibleLogicalRange() : null;
    const lastIdx = B.length - 1;

    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, h); ctx.clip();
    ctx.font = font;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    for (let q = 0; q < zones.length; q++) {
      const z = zones[q];
      if (vr && (z.j < vr.from - 2 || z.a > vr.to + 2)) continue;
      const xa = ts.logicalToCoordinate(z.a);
      const xb = ts.logicalToCoordinate(z.j);
      const yt = O.series.priceToCoordinate(z.hi);
      const yb = O.series.priceToCoordinate(z.lo);
      if (xa === null || xb === null || yt === null || yb === null) continue;
      let left = Math.min(xa, xb) - step / 2, right = Math.max(xa, xb) + step / 2;
      if (right < -40 || left > W + 40) continue;
      if (left < -4000) left = -4000;
      if (right > W + 4000) right = W + 4000;
      const top = Math.min(yt, yb);
      const bh = Math.max(Math.abs(yb - yt), 3);
      const live = z.j >= lastIdx - 1;

      ctx.fillStyle = live ? FILL_CUR : FILL;
      ctx.fillRect(left, top, right - left, bh);
      ctx.strokeStyle = PINK;
      ctx.lineWidth = live ? 2 : 1.3;
      ctx.setLineDash([]);
      ctx.strokeRect(left + 0.5, top + 0.5, Math.max(right - left - 1, 1), Math.max(bh - 1, 1));

      // ป้ายราคากรอบ — วาดเฉพาะกรอบที่กว้างพอให้ตัวหนังสืออ่านออก
      const span = right - left;
      if (span > 52) {
        const label = z.lo.toFixed(1) + '–' + z.hi.toFixed(1) + (span > 130 ? ' · ' + hoursText(B, z) : '');
        ctx.fillStyle = 'rgba(12,14,18,.72)';
        const tw = ctx.measureText(label).width;
        const ty = top - 4 > 12 ? top - 4 : top + 13;
        ctx.fillRect(left + 3, ty - 10, tw + 6, 13);
        ctx.fillStyle = PINK;
        ctx.fillText(label, left + 6, ty);
      }
    }
    ctx.restore();
  }

  // ---------- ปุ่มในเมนู ƒx ----------
  const $ = id => document.getElementById(id);
  function paintInfo() {
    const el = $('swInfo');
    if (el) el.textContent = 'พบ ' + finds + ' กรอบในกราฟที่โหลดอยู่ · สีชมพู = กรอบไซด์เวย์ (กรอบหนา = กรอบที่ยังไม่หลุด)';
  }
  function hoursText(bars, z) {
    const sec = bars.length > 1 ? bars[1].time - bars[0].time : 900;
    return (Math.round((z.j - z.a + 1) * sec / 360) / 10) + 'ชม.';
  }

  function mount() {
    const m = $('indMenu');
    if (!m || m.hidden || $('swBox')) return;
    const el = document.createElement('div');
    el.id = 'swBox';
    el.className = 'gsbox';
    el.innerHTML =
      '<div class="row"><button data-swbtn class="gsb' + (on ? ' on' : '') + '">' +
      '<i style="background:' + PINK + '"></i>กรอบไซด์เวย์ (เส้นชมพู)</button></div>' +
      '<div class="row ps"><label>กรอบสูงไม่เกิน <input data-swk type="number" inputmode="decimal" min="1.2" max="6" step="0.1" value="' + kAtr + '" style="width:64px"> × ATR</label>' +
      '<label>ต่อเนื่อง <input data-swh type="number" inputmode="numeric" min="1" max="48" step="1" value="' + minH + '" style="width:64px"> ชม.</label></div>' +
      '<div class="gsinfo" id="swInfo">กรอบไซด์เวย์: ช่วงที่ราคาแกว่งในกรอบแคบต่อเนื่องกัน แล้วมีแรงแตะกรอบทั้งสองข้าง<br>'
      + 'ค่าเริ่มต้น 2.2 × ATR(14) · 6 ชม. = 24 แท่งบน M15 · TF สูง (H1/H4/D1) ใช้พื้นขั้นต่ำ 12 แท่ง<br>'
      + 'วาดอย่างเดียว ไม่มีสัญญาณ ไม่แจ้งเตือน</div>';
    const anchor = m.querySelector('.t');
    if (anchor) anchor.after(el); else m.appendChild(el);
    paintInfo();
  }

  const menu = $('indMenu');
  if (menu) {
    new MutationObserver(mount).observe(menu, { childList: true });
    menu.addEventListener('click', e => {
      if (!e.target.closest('[data-swbtn]')) return;
      on = !on; save();
      $('swBox')?.remove(); mount(); invalidate();
    });
    menu.addEventListener('change', e => {
      const ki = e.target.closest('[data-swk]'), hi = e.target.closest('[data-swh]');
      if (ki) {
        const v = Number(ki.value);
        if (!(v >= 1.2 && v <= 6)) { ki.value = kAtr; return; }
        kAtr = Math.round(v * 10) / 10;
      } else if (hi) {
        const v = Number(hi.value);
        if (!(Number.isInteger(v) && v >= 1 && v <= 48)) { hi.value = minH; return; }
        minH = v;
      } else return;
      save(); zones = []; sig = ''; $('swBox')?.remove(); mount(); invalidate();
    });
    mount();
  }

  // ---------- ต่อเข้ากับกราฟ ----------
  if (O.series.attachPrimitive) {
    const renderer = {
      draw: target => target.useMediaCoordinateSpace(s => draw(s.context, s.mediaSize.width, s.mediaSize.height))
    };
    O.series.attachPrimitive({
      attached(p) { requestUpdate = p.requestUpdate; requestUpdate(); },
      detached() { requestUpdate = () => {}; },
      paneViews: () => [{ zOrder: () => 'top', renderer: () => renderer }]
    });
  } else {
    O.hooks?.push((ctx, w, h) => draw(ctx, w, h - O.chart.timeScale().height()));
  }

  setInterval(() => { if (on && !document.hidden) invalidate(); }, 1500);
  root.OISideways = { compute, get zones() { return zones; }, get enabled() { return on; } };
})(typeof window === 'undefined' ? globalThis : window);
