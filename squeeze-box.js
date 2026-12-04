// V1.0.0 — อินดี้ "กรอบ Squeeze" (BB ใน Keltner + ADX): ตีกรอบเหลืองรอบช่วงที่ราคาอัดตัว
// เกณฑ์แท่ง squeeze: BB(20,2σ) อยู่ใต้ KC(EMA20 ±1.5×ATR14) ทั้งขอบบน/ล่าง และ ADX(14) < 20
// ต้องอัดต่อเนื่อง ≥ minBars = max(12, min(120, round(6*3600/secPerBar))) แล้วคัดกรอบยาวสุดที่ไม่ทับกัน
// ค่าคงที่ทั้งหมดเขียนไว้ในคอมเมนต์ ไม่มีช่องตัวเลขในเมนู · สีเหลืองเท่านั้น (ผ่าน OI_SW.drawBoxes)
(function (root) {
  'use strict';

  const VERSION = '1.0.1';

  // ---------- ค่าคงที่ของอัลกอริทึม ----------
  const BB_N = 20, BB_K = 2;          // BB: SMA20 ± 2σ (σ ประชากร หาร n)
  const KC_N = 20, KC_K = 1.5;        // Keltner: EMA20 ± 1.5×ATR(14)
  const ADX_N = 14, ADX_MAX = 20, ATR_N = 14;  // ADX Wilder < 20 = อัดตัว
  // V1.0.1: แก้เกณฑ์ความยาว — squeeze จับ "การบีบตัว" ไม่ใช่การยืนกรอบนาน 6 ชม.
  // วัดจากข้อมูลจริง (ทอง พ.ย.–ธ.ค.): รัน squeeze ยาวสุด M15=15 แท่ง, M5=24, M1=27
  // เกณฑ์เดิม (อย่างน้อย 6 ชม.) จึงไม่มีกรอบผ่านเลยบน M1/M5/M15
  const MIN_BARS_ANY = 10;            // พื้นขั้นต่ำ 10 แท่ง
  const MIN_BARS_CAP = 24;            // เพดาน 24 แท่ง
  const MIN_BARS_SEC = 2 * 3600;      // เป้าหมาย 2 ชั่วโมงของแท่งจริง
  const MAX_BOXES = 16;               // เท่ากับ OI_SW.MAX_BOXES
  const MIN_BARS_FEED = 40;           // ข้อมูลขั้นต่ำก่อนคำนวณ

  // วินาทีต่อแท่ง (เหมือน OI_SW.secPerBar แต่คงไว้ให้ compute ใช้เดี่ยวได้)
  function secPerBar(B) {
    return (B && B.length > 1 && B[1].time > B[0].time) ? B[1].time - B[0].time : 900;
  }

  // ATR แบบ Wilder — ลอจิกเดียวกับ OI_SW.atrArr เป๊ะ (ใช้เป็นค่าตั้งต้นเวลาไม่มีตัวช่วย)
  function wilderAtr(B, p) {
    p = p || ATR_N;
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

  function emaArr(vals, p) {
    const a = 2 / (p + 1), out = new Array(vals.length);
    let e = null;
    for (let i = 0; i < vals.length; i++) { e = e === null ? vals[i] : a * vals[i] + (1 - a) * e; out[i] = e; }
    return out;
  }

  // Bollinger Bands: คืน [upper, lower] (null ก่อนข้อมูลครบ 20 แท่ง)
  function bbArr(B, n, k) {
    const up = new Array(B.length).fill(null), lo = new Array(B.length).fill(null);
    let s1 = 0, s2 = 0;
    for (let i = 0; i < B.length; i++) {
      const c = B[i].close; s1 += c; s2 += c * c;
      if (i >= n) { const o = B[i - n].close; s1 -= o; s2 -= o * o; }
      if (i >= n - 1) {
        const m = s1 / n;
        let v = s2 / n - m * m;
        if (v < 0) v = 0;
        const sd = Math.sqrt(v);
        up[i] = m + k * sd; lo[i] = m - k * sd;
      }
    }
    return [up, lo];
  }

  // ADX(14) แบบ Wilder: +DM/-DM/TR ลดด้วย 1/p, DX แล้วเฉลี่ยด้วย 1/p
  function adxArr(B, p) {
    const n = B.length, out = new Array(n).fill(null);
    if (n < p + 2) return out;
    let k = 0, smTR = 0, smP = 0, smN = 0, adx = null, dxN = 0, dxSum = 0;
    for (let i = 1; i < n; i++) {
      const pc = B[i - 1].close, up = B[i].high - B[i - 1].high, dn = B[i - 1].low - B[i].low;
      const pd = (up > dn && up > 0) ? up : 0, nd = (dn > up && dn > 0) ? dn : 0;
      const tr = Math.max(B[i].high - B[i].low, Math.abs(B[i].high - pc), Math.abs(B[i].low - pc));
      k++;
      if (k <= p) {
        smTR += tr; smP += pd; smN += nd;
        if (k < p) continue;                 // ยังไม่ครบ p แท่ง = ยังไม่มีค่า DI
      } else {
        smTR = smTR - smTR / p + tr; smP = smP - smP / p + pd; smN = smN - smN / p + nd;
      }
      if (!(smTR > 0)) continue;
      const dip = 100 * smP / smTR, din = 100 * smN / smTR, s = dip + din;
      const dx = s > 0 ? 100 * Math.abs(dip - din) / s : 0;
      dxN++;
      if (dxN < p) { dxSum += dx; continue; }  // ต้องมี DX ครบ p ตัวก่อนได้ ADX
      if (dxN === p) { dxSum += dx; adx = dxSum / p; }
      else adx = (adx * (p - 1) + dx) / p;
      out[i] = adx;
    }
    return out;
  }

  // compute(B[, atrFn]) — บริสุทธิ์ ไม่แตะ DOM/กราฟ · atrFn ตั้งต้น = wilderAtr (UI ส่ง OI_SW.atrArr เข้ามา)
  function compute(B, atrFn) {
    const n = B ? B.length : 0;
    if (n < MIN_BARS_FEED) return [];
    const A = (typeof atrFn === 'function' ? atrFn : wilderAtr)(B, ATR_N);
    const sec = secPerBar(B);
    const minBars = Math.max(MIN_BARS_ANY, Math.min(MIN_BARS_CAP, Math.round(MIN_BARS_SEC / sec)));

    const bb = bbArr(B, BB_N, BB_K), bU = bb[0], bL = bb[1];
    const closes = new Array(n);
    for (let i = 0; i < n; i++) closes[i] = B[i].close;
    const ema = emaArr(closes, KC_N);
    const adx = adxArr(B, ADX_N);

    // แท่ง squeeze = BB อยู่ใน Keltner ทั้งสองขอบ + ADX < 20
    const sq = new Array(n).fill(false);
    for (let i = 0; i < n; i++) {
      if (bU[i] === null || !(A[i] > 0) || adx[i] === null) continue;
      sq[i] = bU[i] <= ema[i] + KC_K * A[i] && bL[i] >= ema[i] - KC_K * A[i] && adx[i] < ADX_MAX;
    }

    // รันของแท่ง squeeze ต่อเนื่อง
    const runs = [];
    let a = -1;
    for (let i = 0; i <= n; i++) {
      if (i < n && sq[i]) { if (a < 0) a = i; continue; }
      if (a >= 0) {
        if (i - a >= minBars) {
          let lo = B[a].low, hi = B[a].high;
          for (let j = a + 1; j < i; j++) { if (B[j].low < lo) lo = B[j].low; if (B[j].high > hi) hi = B[j].high; }
          runs.push({ a: a, j: i - 1, lo: lo, hi: hi });
        }
        a = -1;
      }
    }

    // คัดกรอบทับ: เก็บรันที่ยาวสุดก่อน แล้วเก็บเฉพาะที่ไม่ทับรันที่เลือกแล้ว
    runs.sort((x, y) => (y.j - y.a) - (x.j - x.a));
    const chosen = [];
    for (let c = 0; c < runs.length; c++) {
      const r = runs[c];
      let free = true;
      for (let q = 0; q < chosen.length; q++) {
        if (!(r.j < chosen[q].a || r.a > chosen[q].j)) { free = false; break; }
      }
      if (free) chosen.push(r);
    }
    chosen.sort((x, y) => x.a - y.a);
    return chosen.slice(-MAX_BOXES).map(z => ({
      t0: B[z.a].time,
      t1: B[z.j].time,
      lo: Math.round(z.lo * 100) / 100,
      hi: Math.round(z.hi * 100) / 100,
      bars: z.j - z.a + 1,
      lv: z.j >= n - 2                 // รันยังดำเนินมาจนถึงแท่งท้าย ๆ = กรอบสด
    }));
  }

  // ให้ node ทดสอบได้ (require แล้วเรียก compute โดยไม่ต้องมีหน้าเว็บ)
  if (typeof module === 'object' && module.exports) module.exports = { compute, version: VERSION };

  // ---------- ส่วน UI (ทำงานเฉพาะในเบราว์เซอร์ของแอป) ----------
  if (typeof window === 'undefined' || !window.OI) return;
  const O = root.OI;
  if (!O || !O.chart || !O.series || !root.OI_SW) return;
  const SW = root.OI_SW;

  const KEY = 'oi_sw_sqz' + (O.psfx || '');   // สถานะเปิด/ปิด + กรอบล่าสุด
  let on = true, zones = [], sig = '', calcAt = 0, tfKey = '';

  // สถานะที่จำไว้
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') {
      if (raw.on === false) on = false;
      // ใช้กรอบเดิมได้เฉพาะของ symbol/TF เดียวกัน ไม่งั้นรูปจะผิดราคา
      if (Array.isArray(raw.z) && raw.sym === O.sym && raw.tf === (O.tf || '')) zones = raw.z;
    }
  } catch (e) {}
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify({ on: on, sym: O.sym, tf: O.tf, at: Date.now(), z: zones })); } catch (e) {}
  };

  function draw(ctx, w, h) {
    if (!on) return;
    const tf = O.tf || '';
    if (tf !== tfKey) { tfKey = tf; sig = ''; }
    const B = SW.bars();
    const ok = !!(B && B.length >= MIN_BARS_FEED);
    if (ok) {
      const stamp = tf + '|' + B.length + '|' + B[B.length - 1].time;
      if (stamp !== sig || Date.now() - calcAt > 5000) {   // ไม่คำนวณทุกเฟรม
        const isNewBar = stamp !== sig;
        zones = compute(B, SW.atrArr);
        sig = stamp; calcAt = Date.now();
        if (isNewBar) save();                             // เก็บลงเครื่องเฉพาะแท่งใหม่ กันเขียนถี่
      }
    }
    if (!zones.length) return;
    SW.drawBoxes(ctx, w, h, zones, ok ? B[B.length - 1].time : null);
  }

  const invalidate = () => { try { O.markDirty(); } catch (e) {} };

  // ---------- ปุ่มในกลุ่ม "อินดี้ไซเวย์" ----------
  SW.menu.add({
    id: 'sqz',
    title: 'กรอบไซเวย์ (Squeeze)',
    info: 'BB(20,2σ) อยู่ใน Keltner EMA20±1.5×ATR14 และ ADX(14)<20 ต่อเนื่อง 10–24 แท่ง (2 ชม.บน M15) ' +
          '(พื้น 12 แท่ง เพดาน 120 แท่ง) · เก็บกรอบยาวสุดที่ไม่ทับกัน ≤ ' + MAX_BOXES + ' กรอบ · จำกรอบไว้ในเครื่อง',
    defOn: on,
    onToggle(v) { on = v; sig = ''; save(); invalidate(); }
  });

  SW.attach(draw);
  root.OISqzBox = { version: VERSION, compute: compute, get zones() { return zones; }, get enabled() { return on; } };
})(typeof window === 'undefined' ? globalThis : window);
