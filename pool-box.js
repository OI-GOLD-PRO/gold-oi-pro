// V4.9.179 — อินดี้ "กรอบ liquidity pool" (equal highs / equal lows) ในกลุ่มอินดี้ไซเวย์
// แนวคิด: swing high 2-2 ตั้งแต่ 2 จุดขึ้นไปที่ราคาไล่เลี่ยกัน (≤ 0.35×ATR14) = pool เหนือ (liquid)
//         swing low 2-2 เช่นกัน = pool ใต้ · เจอทั้งคู่ในหน้าต่าง 36 แท่งเดียวกัน → ตีกรอบเหลือง
// ใช้ตัวช่วยจาก sideways-lib.js (OI_SW): bars/atrArr/secPerBar/drawBoxes/menu.add/attach
(function (root) {
  'use strict';
  const SW = root.OI_SW;            // ใน node ไม่มี (compute จึงมีตัวช่วยสำรองในไฟล์นี้)

  // ---------- ค่าคงที่ (ปรับได้ที่นี่ที่เดียว) ----------
  const PIV = 2;                    // fractal 2-2: ต้องสูงกว่า/ต่ำกว่าเพื่อนบ้าน 2 แท่งซ้าย + 2 แท่งขวา
  const WIN = 36;                   // ความยาวหน้าต่างกรอบ (แท่ง)
  const LOOK = 60;                  // หน้าต่างค้นหา pool (แท่ง) — pool ต้องเกิดใน 60 แท่งล่าสุด
  const TOL_K = 0.35;               // ราคา pivot ต่างกันไม่เกิน 0.35×ATR14 จึงนับเป็น pool เดียว
  const MIN_BARS = 40;              // ข้อมูลน้อยกว่านี้ไม่คำนวณ
  const ROUND = 100;                // ปัดราคาเป็นทศนิยม 2 ตำแหน่ง

  // ---------- ตัวช่วย (ใช้ของไลบรารีถ้ามี, ไม่งั้นคำนวณเองเพื่อให้เทสใน node ได้) ----------
  function atr14(B) {
    if (SW && SW.atrArr) return SW.atrArr(B, 14);
    const out = new Array(B.length), a = 1 / 14;
    let v = null;
    for (let i = 0; i < B.length; i++) {
      const b = B[i], pc = i ? B[i - 1].close : b.close;
      const tr = Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
      v = v === null ? tr : v + a * (tr - v);
      out[i] = v;
    }
    return out;
  }

  function pivotHi(B, i) {
    const h = B[i].high;
    return h > B[i - 1].high && h > B[i - 2].high && h > B[i + 1].high && h > B[i + 2].high;
  }
  function pivotLo(B, i) {
    const l = B[i].low;
    return l < B[i - 1].low && l < B[i - 2].low && l < B[i + 1].low && l < B[i + 2].low;
  }

  // กลุ่ม pivot ที่ราคาไล่เลี่ยกัน: เรียงราคาแล้วกวาดหน้าต่างกว้าง ≤ tol, เอากลุ่มที่มีสมาชิกมากสุด
  // (เสมอ → เอากลุ่มที่แคบสุด) แล้วคืนราคาเฉลี่ย · ไม่ถึง 2 จุด = null
  function cluster(vals, tol) {
    if (vals.length < 2) return null;
    const v = vals.slice().sort((a, b) => a - b);
    let best = null;
    for (let i = 0; i < v.length; i++) {
      let sum = 0, j = i;
      while (j < v.length && v[j] - v[i] <= tol) { sum += v[j]; j++; }
      const cnt = j - i, span = v[j - 1] - v[i];
      if (cnt >= 2 && (!best || cnt > best.cnt || (cnt === best.cnt && span < best.span))) {
        best = { cnt, span, p: sum / cnt };
      }
    }
    return best ? best.p : null;
  }

  // ---------- หัวใจ: หา pool บน/ล่างในหน้าต่าง 36 แท่ง เลื่อนทีละแท่ง ----------
  // คืน [{t0,t1,lo,hi,bars,lv}] เวลาเป็นวินาที (chart time) · บริสุทธิ์ ไม่แตะ DOM/localStorage
  function compute(B) {
    const n = B && B.length ? B.length : 0;
    if (n < MIN_BARS) return [];
    const A = atr14(B);
    const seq = new Array(n);
    for (let i = 0; i < n; i++) seq[i] = B[i].time;

    // pivot ต้องมีเพื่อนบ้านครบ 2 ข้าง → ใช้ได้เฉพาะ i ใน [2, n-3]
    const ph = new Array(n), pl = new Array(n);
    for (let i = PIV; i < n - PIV; i++) { ph[i] = pivotHi(B, i); pl[i] = pivotLo(B, i); }

    const cands = [];
    for (let b = 0; b + WIN - 1 <= n - 1; b++) {
      const e = b + WIN - 1;
      const tol = TOL_K * A[e];
      if (!(tol > 0)) continue;
      // เก็บ pivot ในหน้าต่าง · กติกา LOOK(60) แท่งนับย้อนจากปลายหน้าต่าง และ WIN(36) < LOOK
      // จึงผ่านเสมอ (ถ้าอนาคตขยาย WIN เกิน 60 ต้องคุมเพิ่มตรงนี้)
      const i0 = Math.max(b, e - LOOK + 1, PIV);
      const hiP = [], loP = [];
      for (let i = i0; i <= e && i <= n - PIV - 1; i++) {
        if (ph[i]) hiP.push(B[i].high);
        if (pl[i]) loP.push(B[i].low);
      }
      const hi = cluster(hiP, tol), lo = cluster(loP, tol);
      if (hi === null || lo === null) continue;
      if (!(hi > lo)) continue;                       // pool บนต้องอยู่เหนือ pool ล่างจริง
      cands.push({ b, e, hi, lo });
    }

    // คัดกรอบทับ: กรอบยาวเท่ากันหมด (WIN แท่ง) → เอากรอบใหม่สุดก่อน แล้วเว้นช่วงไม่ให้ทับกัน
    cands.sort((x, y) => y.b - x.b);
    const chosen = [];
    for (let c = 0; c < cands.length && chosen.length < 512; c++) {
      const z = cands[c];
      let free = true;
      for (let q = 0; q < chosen.length; q++) {
        if (!(z.e < chosen[q].b || z.b > chosen[q].e)) { free = false; break; }
      }
      if (free) chosen.push(z);
    }
    chosen.sort((x, y) => x.b - y.b);

    const cap = (SW && SW.MAX_BOXES) || 16;
    return chosen.slice(-cap).map((z, idx, arr) => ({
      t0: seq[z.b], t1: seq[z.e],
      lo: Math.round(z.lo * ROUND) / ROUND, hi: Math.round(z.hi * ROUND) / ROUND,
      bars: WIN,
      lv: idx === arr.length - 1            // หน้าต่างสุดท้าย = กรอบใหม่สุดที่เก็บไว้ (ไฮไลต์เข้ม)
    }));
  }

  if (typeof module === 'object' && module.exports) module.exports = { compute };

  // ---------- ส่วน UI (เบราว์เซอร์เท่านั้น) ----------
  if (typeof window === 'undefined' || !window.OI) return;
  const O = root.OI;
  if (!O || !O.chart || !O.series || !root.OI_SW) return;

  const KEY = 'oi_sw_pool' + (O.psfx || '');
  let on = true;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY + '_on') || 'null');
    if (raw === false) on = false;
  } catch (e) {}

  let zstore = {};
  try { zstore = JSON.parse(localStorage.getItem(KEY) || 'null') || {}; } catch (e) { zstore = {}; }

  let zones = [], sig = '', calcAt = 0, tfKey = '', saveAt = 0;
  function persist() {
    if (Date.now() - saveAt < 4000) return;
    saveAt = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(zstore)); } catch (e) {}
  }
  function loadZones(tf) {
    const s = zstore[(O.sym || '') + '|' + tf];
    zones = (s && Array.isArray(s.z)) ? s.z : [];
  }

  function draw(ctx, w, h) {
    if (!on) return;
    const tf = O.tf || '';
    if (tf !== tfKey) { tfKey = tf; sig = ''; loadZones(tf); }
    const B = SW.bars();
    const ok = !!(B && B.length >= MIN_BARS);
    if (ok) {
      // คำนวณใหม่เมื่อข้อมูล/เวลาแท่งเปลี่ยน หรือทุก 5 วิ — ไม่คำนวณทุกเฟรม
      const stamp = tf + '|' + (O.sym || '') + '|' + B.length + '|' + B[B.length - 1].time;
      if (stamp !== sig || Date.now() - calcAt > 5000) {
        const fresh = compute(B);
        sig = stamp; calcAt = Date.now();
        zones = fresh;
        zstore[(O.sym || '') + '|' + tf] = { sym: O.sym, tf, at: Date.now(), z: fresh };
        persist();
      }
    }
    if (!zones.length) return;
    SW.drawBoxes(ctx, w, h, zones, ok ? B[B.length - 1].time : null);
  }

  SW.menu.add({
    id: 'pool',
    title: 'กรอบไซเวย์ (Pool)',
    info: 'swing 2-2 ตั้งแต่ 2 จุดที่ราคาห่างกันไม่เกิน 0.35×ATR(14) = pool เหนือ/ใต้ · เจอ pool ทั้งคู่ในหน้าต่าง 36 แท่ง → กรอบเหลือง · เก็บกรอบใหม่สุดไม่ทับกัน สูงสุด ' +
          SW.MAX_BOXES + ' กรอบ · จำกรอบไว้ในเครื่อง',
    defOn: on,
    onToggle(v) {
      on = v;
      try { localStorage.setItem(KEY + '_on', JSON.stringify(on)); } catch (e) {}
      invalidate();
    }
  });

  function invalidate() { try { O.markDirty(); } catch (e) {} }

  loadZones(O.tf || '');
  SW.attach(draw);
  root.OIPoolBox = { compute, get zones() { return zones; }, get enabled() { return on; } };
})(typeof window === 'undefined' ? globalThis : window);
