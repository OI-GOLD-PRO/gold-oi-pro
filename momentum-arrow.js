// V4.9.180 — อินดี้ "Momentum Arrow (ลูกศรแรงเหวี่ยง)": วัดโมเมนตัมของแท่งที่ปิดแล้ว แล้วบอกทิศ/แรงเป็นลูกศร 5 สถานะ
//  - ค่าวัด = ความชัน linear regression ของราคาปิด 20 แท่งล่าสุด ÷ ATR(14) → หน่วย ATR/แท่ง
//  - 5 สถานะ: ขึ้นแรง ↑ เขียว #20ca88 | เฉียงขึ้น ↗ เขียวเหลือง #8bc34a | ทรงตัว → เหลือง #f2d24b
//              เฉียงลง ↘ ส้มอ่อน #ffb98a | ลงแรง ↓ แดง #ef5350
//    ขอบที่ซ้ำกัน (±0.10, ±0.25) ให้ bucket ที่แรงกว่าตัดสิน: +0.25 → ↑ · +0.10 → ↗ · −0.10 → ↘ · −0.25 → ↓
//  - กันกะพริบ: สลับลูกศรเมื่อ bucket ใหม่ค้าง 2 แท่งปิดติดกันเท่านั้น (ยังคำนวณครบ 5 สถานะเหมือนเดิม)
// V4.9.180: บนกราฟวาดเฉพาะลูกศร "ทรงตัว →" สีเหลือง #f2d24b — up1/up2/down1/down2 คำนวณต่อแต่ไม่วาดลูกศร
//  ป้าย maBadge ยังโชว์สถานะปัจจุบันครบทุกสถานะ (ลูกศร/ชื่อ/ค่า ATR/แท่ง) ตามเดิม
//  - ข้อมูลไม่ครบ 21 แท่ง หรือ ATR หาค่าไม่ได้ = ไม่วาดลูกศร (ป้ายขึ้น —) · ราคานิ่ง (ATR = 0) = ทรงตัว ไม่ปล่อย NaN
//  - ใช้แท่งของ TF ที่เปิดอยู่ · รีคำนวณเมื่อแท่งปิด/สลับ TF (สลับ TF = คำนวณใหม่ทั้งชุด debounce เริ่มนับใหม่)
// V4.9.179: ลูกศรล้วน — ถอด marker ของ lightweight-charts ออกทั้งชุด (เดิมวาดวงกลมทึบ + ตัวอักษรลูกศรซ้อน)
//  วาดอักษรบน canvas overlay ตัวเดียวกับแถบ OI (O.hooks) ใต้แท่งปิดแต่ละแท่ง — V4.9.180 เหลือเฉพาะ → สีเหลือง
//  x = timeScale().timeToCoordinate(time) · y = series.priceToCoordinate(low) + 16px (ใต้ไส้ล่าง ไม่ทับกลางแท่ง)
//  overlay ถูกวาดใหม่เองเมื่อเลื่อน/ซูม/ย่อขยาย (index.html เทียบ key ของ visible range + ขนาดกราฟ) และเมื่อ interval 1200ms สั่ง O.markDirty()
// วาดอย่างเดียว — ไม่มีสัญญาณเข้า/ออก ไม่แจ้งเตือน
(() => {
  'use strict';
  const root = typeof window === 'undefined' ? globalThis : window;
  const LEN = 20, ATRN = 14, CONFIRM = 2, LOOKBACK = 300;
  // V4.9.196: แท่งใหญ่ห้ามเป็น "ทรงตัว" (ลูกศรเหลือง) — ไส้ ≥ 0.6×ATR หรือ range ≥ 1.5×ATR = แท่งใหญ่
  const BIG_BODY = 0.6, BIG_RANGE = 1.5;
  // V4.9.179: ค่าคงที่ของการวาดลูกศร (อยู่ระดับโมดูล เพราะ drawArrows ถูกเรียกได้ตอน headless ด้วย)
  const ARROW_FONT = 13, ARROW_DY = 16; // 13px อ่านบนมือถือได้ · ยื่นลง 16px จาก low ของแท่ง
  const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,"Courier New",monospace';

  // ---------- สูตร (บริสุทธิ์ — เทส headless ผ่าน window.OI_momentumArrow) ----------
  const STATES = {
    up2: { arrow: '↑', color: '#20ca88', label: 'ขึ้นแรง' },
    up1: { arrow: '↗', color: '#8bc34a', label: 'เฉียงขึ้น' },
    flat: { arrow: '→', color: '#f2d24b', label: 'ทรงตัว' },
    down1: { arrow: '↘', color: '#ffb98a', label: 'เฉียงลง' },
    down2: { arrow: '↓', color: '#ef5350', label: 'ลงแรง' }
  };
  // ค่าไม่ใช่ตัวเลข (NaN/Infinity) = ไม่มีสถานะ ไม่ใช่ทรงตัว — กัน NaN หลุดออกไป
  function bucket(v) {
    if (!Number.isFinite(v)) return null;
    if (v >= 0.25) return 'up2';
    if (v >= 0.10) return 'up1';
    if (v > -0.10) return 'flat';
    if (v > -0.25) return 'down1';
    return 'down2';
  }
  // ATR(14) แบบ Wilder: ค่าแรก = เฉลี่ย TR 14 แท่งแรก แล้วต่อด้วย (atr×13 + tr)/14
  function atrArray(bars) {
    const out = new Array(bars.length).fill(null);
    let sum = 0, atr = null, n = 0;
    for (let i = 1; i < bars.length; i++) {
      const b = bars[i], p = bars[i - 1];
      if (!Number.isFinite(b.high) || !Number.isFinite(b.low) || !Number.isFinite(p.close)) continue;
      const tr = Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close));
      if (atr === null) { sum += tr; n++; if (n === ATRN) { atr = sum / ATRN; out[i] = atr; } }
      else { atr = (atr * (ATRN - 1) + tr) / ATRN; out[i] = atr; }
    }
    return out;
  }
  const XBAR = (LEN - 1) / 2;
  const XSUM = LEN * (LEN * LEN - 1) / 12; // Σ(x−x̄)² ของ x = 0…19 (= 665)
  function slopeAt(closes, i) {
    let num = 0;
    // Σ(x−x̄)y ตรง ๆ · Σ(x−x̄) = 0 จึงไม่ต้องลบ ȳ อีก
    for (let k = 0; k < LEN; k++) num += (k - XBAR) * closes[i - LEN + 1 + k];
    return num / XSUM;
  }
  // แท่งปิดเท่านั้นที่ส่งเข้ามา · คืน { ready, value, raw, state, points:[{time, close, value, raw, state}] }
  function compute(bars) {
    const B = (bars || []).filter(b => b && Number.isFinite(b.close) && Number.isFinite(b.time));
    const empty = { ready: false, value: null, raw: null, state: null, points: [] };
    if (B.length < LEN + 1) return empty; // ต้องมี 21 แท่งปิดขึ้นไป
    const atr = atrArray(B), closes = B.map(b => b.close);
    let confirmed = null, candKey = null, cand = 0;
    const points = [];
    for (let i = LEN; i < B.length; i++) {
      const a = atr[i];
      if (!Number.isFinite(a)) continue; // ATR หาค่าไม่ได้ → แท่งนี้ไม่มีลูกศร (null ต้องไม่ผ่านเพราะ null >= 0 เป็นจริง)
      const sl = slopeAt(closes, i);
      const v = a > 0 ? sl / a : 0; // ATR = 0 (ราคานิ่ง) → 0 = ทรงตัว ไม่ปล่อย NaN/Infinity
      const b = bucket(v);
      if (b === null) continue;
      if (confirmed === null) { confirmed = b; candKey = null; cand = 0; }
      else if (b === confirmed) { cand = 0; candKey = null; }
      else {
        if (b === candKey) cand++; else { candKey = b; cand = 1; }
        if (cand >= CONFIRM) { confirmed = b; cand = 0; candKey = null; }
      }
      // V4.9.179: เก็บ low ไว้ด้วย — ใช้เป็นพิกัด y ให้ลูกศรอยู่ใต้แท่งจริง (ไม่ลอยทับกลางแท่ง)
      // V4.9.196: แท่งใหญ่ที่เพิ่งปิด → ไม่ให้เป็นทรงตัว (เหลือง) · ทิศตามแท่งนั้น (เขียว/แดงแบบเฉียง)
      let st = confirmed;
      if (st === 'flat' && a > 0) {
        const br = B[i];
        const body = Math.abs(br.close - br.open), range = br.high - br.low;
        if ((Number.isFinite(body) && body >= BIG_BODY * a) || range >= BIG_RANGE * a) st = br.close >= br.open ? 'up1' : 'down1';
      }
      points.push({ time: B[i].time, close: closes[i], low: B[i].low, value: v, raw: b, state: st });
    }
    if (!points.length) return empty;
    const last = points[points.length - 1];
    return { ready: true, value: last.value, raw: last.raw, state: last.state, points };
  }

  const api = {
    get cfg() { return cfg; },
    compute, bucket, slopeAt, atrArray, refresh, paint, clear, drawArrows,
    constants: { LEN, ATRN, CONFIRM, LOOKBACK }, STATES
  };
  root.OI_momentumArrow = api; // เทส headless ใช้ได้โดยไม่ต้องมีกราฟ
  const O = root.OI;
  if (!O || !O.chart) return;

  // ---------- ค่าตั้งต่อเครื่อง ----------
  const KEY = 'oi_momarrow' + (O.psfx || '');
  const cfg = { on: !root.OI_NEWDEV }; // V4.9.29 กติกาเดิม: เครื่องใหม่ปิดเป็นค่าเริ่ม · เครื่องเดิมจำค่าเดิม
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  cfg.on = cfg.on === true;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ on: cfg.on })); } catch (e) {} };

  // ---------- วาดบนกราฟ ----------
  // V4.9.179: ไม่มี marker แล้ว — ลูกศรล้วนบน canvas overlay (O.hooks ชั้นเดียวกับแถบ OI ใน index.html)
  let series = null, badge = null, lastRes = null, hooked = false;
  function ensureSeries() {
    if (series) return series;
    if (!O.chart || !O.chart.addLineSeries) return null;
    // เส้นโปร่งใสของตัวเอง — marker ไม่ชนกับอินดี้อื่น และไม่ดึงสเกลราคา
    series = O.chart.addLineSeries({ color: 'rgba(0,0,0,0)', lineWidth: 1, lastValueVisible: false,
      priceLineVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null });
    return series;
  }
  function ensureBadge() {
    if (badge) return badge;
    badge = document.createElement('div');
    badge.id = 'maBadge';
    badge.style.cssText = 'position:absolute;left:8px;bottom:30px;z-index:5;pointer-events:none;display:none;align-items:center;gap:6px;padding:4px 8px;border-radius:8px;background:rgba(16,26,40,.86);border:1px solid rgba(255,255,255,.14);font:700 12px/1.2 var(--mono),monospace;white-space:nowrap;max-width:calc(100% - 24px)';
    (document.getElementById('wrap') || document.body).append(badge);
    return badge;
  }
  // วาดลูกศร 1 ชุด — บริสุทธิ์พอให้เทส headless ตรวจได้ (coord = { x: time→x|null, y: price→y|null })
  function drawArrows(c, w, plotH, pts, coord) {
    if (!c || !coord || !pts || !pts.length || !(plotH > 0)) return 0;
    let n = 0;
    c.save();
    c.beginPath(); c.rect(0, 0, w, plotH); c.clip();
    c.font = '700 ' + ARROW_FONT + 'px ' + MONO;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const p of pts) {
      // V4.9.180: วาดเฉพาะแท่งที่สถานะทรงตัว (flat) → สีเหลือง · สถานะอื่นไม่วาดบนกราฟ
      if (p.state !== 'flat') continue;
      const st = STATES.flat;
      const x = coord.x(p.time);
      if (x === null || x === undefined) continue;   // แท่งอยู่นอกหน้าจอ → ข้าม
      if (x < -20 || x > w + 20) continue;
      const yb = coord.y(p.low);
      if (yb === null || yb === undefined) continue;
      const y = yb + ARROW_DY;
      if (y < 8 || y > plotH - 4) continue;          // ลูกศรตกขอบล่างของ plot → ไม่วาด
      c.fillStyle = st.color;
      c.fillText(st.arrow, x, y);
      n++;
    }
    c.restore();
    return n;
  }
  // ชั้นวาดของเรา — index.html เรียกซ้ำทุกครั้งที่กราฟเลื่อน/ซูม/ย่อขยาย
  function paintLayer(c, w, h) {
    if (!cfg.on || !lastRes || !lastRes.ready || !series || !O.chart || typeof O.chart.timeScale !== 'function') return 0;
    const ts = O.chart.timeScale();
    const plotH = Math.max(0, h - (typeof ts.height === 'function' ? ts.height() : 0));
    return drawArrows(c, w, plotH, lastRes.points.slice(-LOOKBACK),
      { x: t => ts.timeToCoordinate(t), y: pr => series.priceToCoordinate(pr) });
  }
  function ensureHook() {
    if (hooked) return true;
    const hooks = O.hooks || O.bgHooks;
    if (!hooks || typeof hooks.push !== 'function') return false;
    hooks.push(paintLayer);
    hooked = true;
    return true;
  }
  function redraw() {
    try {
      if (typeof O.markDirty === 'function') O.markDirty();
      else if (typeof root.OIHistoryZonesRedraw === 'function') root.OIHistoryZonesRedraw();
    } catch (e) {}
  }
  function clear() {
    lastRes = null;
    if (series) { try { series.setData([]); } catch (e) {} }
    if (badge) { badge.style.display = 'none'; badge.textContent = ''; }
    redraw();
  }
  function paint(res) {
    lastRes = res;
    const s = ensureSeries(), el = ensureBadge();
    if (!s || !el) return;
    if (!res.ready) {
      try { s.setData([]); } catch (e) {}
      el.style.display = 'flex';
      el.textContent = '— ไม่มีข้อมูล (ต้องมีแท่งปิด 21 แท่ง)';
      el.style.color = '#8a93ad';
      el.style.font = '700 11px/1.2 var(--mono),monospace';
      ensureHook(); redraw();
      return;
    }
    const pts = res.points.slice(-LOOKBACK);
    // V4.9.179: เส้นโปร่งใสเหลือไว้เป็น anchor พิกัดราคาเท่านั้น (autoscale ปิด ไม่ดึงสเกลกราฟ) — ไม่มี marker
    try { s.setData(pts.map(p => ({ time: p.time, value: p.close }))); } catch (e) {}
    const st = STATES[res.state] || STATES.flat;
    const sign = res.value >= 0 ? '+' : '';
    const arrow = document.createElement('span');
    arrow.textContent = st.arrow;
    arrow.style.cssText = 'color:' + st.color + ';font-size:16px';
    const name = document.createElement('span');
    name.textContent = st.label;
    name.style.color = st.color;
    const val = document.createElement('span');
    val.textContent = sign + res.value.toFixed(3) + ' ATR/แท่ง';
    val.style.color = '#c9d4e2';
    el.style.display = 'flex';
    el.style.color = '';
    el.replaceChildren(arrow, name, val);
    ensureHook(); redraw();
  }

  // ---------- รีเฟรช ----------
  let signature = '';
  function refresh() {
    if (!cfg.on) { clear(); return; }
    if (document.hidden) return;
    const raw = O.rawBars || [];
    const id = [O.tf, O.displayedTF, raw.length, raw[0]?.[0], raw[raw.length - 1]?.[0], O.adj, cfg.on].join('|');
    if (id === signature) return;
    signature = id;
    const bars = (O.chartBars ? O.chartBars() : []).slice(0, -1); // เฉพาะแท่งที่ปิดแล้ว
    if (!bars.length) { clear(); return; }
    paint(compute(bars)); // สลับ TF → ชุดแท่งใหม่ → debounce เริ่มนับใหม่เอง
  }

  // ---------- แถวในเมนูอินดี้เดิม (แบบเดียวกับ sideways.js/dealerbox.js) ----------
  const $ = id => document.getElementById(id);
  function section() {
    const d = document.createElement('div');
    d.id = 'maBox'; d.className = 'gsbox';
    // V4.9.180: gsinfo บอกตรง ๆ ว่าโชว์บนกราฟเฉพาะลูกศรทรงตัว (→ เหลือง) — สถานะอื่นดูที่ป้าย
    d.innerHTML = '<div class="row"><button class="gsb' + (cfg.on ? ' on' : '') + '" data-ma="on">' +
      '<i style="background:#20ca88"></i>ลูกศรแรงเหวี่ยง (Momentum Arrow)</button></div>' +
      '<div class="gsinfo" id="maInfo">ความชันปิด 20 แท่ง ÷ ATR(14) · ↑ ≥ +0.25 · ↗ +0.10 · → −0.10…+0.10 · ↘ −0.10 · ↓ ≤ −0.25<br>' +
      'โชว์บนกราฟเฉพาะลูกศรทรงตัว → สีเหลือง (สถานะอื่นบอกในป้ายเท่านั้น) · สลับเมื่อค้าง 2 แท่งปิด · วาดอย่างเดียว ไม่มีสัญญาณ</div>';
    return d;
  }
  function mount() {
    const m = $('indMenu');
    if (!m || m.hidden || $('maBox')) return;
    const box = section(), anchor = m.querySelector('.t');
    anchor ? anchor.after(box) : m.prepend(box);
  }
  const menu = $('indMenu');
  if (menu) {
    new MutationObserver(() => mount()).observe(menu, { childList: true });
    menu.addEventListener('click', e => {
      const button = e.target.closest('[data-ma]');
      if (!button) return;
      cfg.on = !cfg.on;
      save();
      $('maBox')?.remove(); mount();
      signature = ''; refresh();
    });
    mount();
  }

  if (typeof setInterval === 'function') setInterval(refresh, 1200);
  refresh();
})();
