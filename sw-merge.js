// V4.9.193 — อินดี้ "กรอบไซเวย์ (รวม)": รวมกรอบจาก Value Area + Squeeze + Pool ที่เปิดอยู่ เป็นกรอบเดียว
// กติกา: กรอบที่ใกล้กันทั้งเวลาและราคา → ตีรวมเป็นกรอบเดียว (bbox) · ลูกศรเหลือง (ทรงตัว) ที่ใกล้หรืออยู่ในกรอบ → รวบเข้าด้วย
// pool: ใช้กรอบดิบตามที่คำนวณได้ ไม่เผื่อระยะเพิ่ม
// ใช้ตัวช่วยจาก sideways-lib.js (OI_SW): bars/atrArr/secPerBar/drawBoxes/menu.add/attach
(function (root) {
  'use strict';

  const DEF_P = 0.3;   // ระยะราคาที่ถือว่า "ใกล้" ของกรอบ (× ATR14)
  const DEF_T = 20;    // ระยะเวลาที่ถือว่า "ใกล้" (แท่ง)
  const DEF_A = 0.2;   // ระยะราคาที่ถือว่า "ใกล้" ของลูกศรเหลือง (× ATR14)
  const MIN_BARS = 40;

  // ---------- หัวใจ: รวมกรอบ (บริสุทธิ์ ทั้งหมดเป็นวินาที/ราคา ใช้เทสใน node ได้) ----------
  // zones  [{t0,t1,lo,hi}] · arrows [{time, close}] · opt {tTol(วินาที), pTol(ราคา), aTol(ราคา)}
  function mergeZones(zones, arrows, opt) {
    opt = opt || {};
    const tTol = +opt.tTol > 0 ? +opt.tTol : 0;
    const pTol = +opt.pTol > 0 ? +opt.pTol : 0;
    const aTol = +opt.aTol > 0 ? +opt.aTol : 0;
    const z = (zones || []).filter(q => q && isFinite(q.t0) && isFinite(q.t1) && isFinite(q.lo) && isFinite(q.hi));
    const n = z.length;
    const parent = [];
    for (let i = 0; i < n; i++) parent[i] = i;
    const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const uni = (i, j) => { const a = find(i), b = find(j); if (a !== b) parent[b] = a; };
    const tGap = (a, b) => Math.max(0, Math.max(a.t0, b.t0) - Math.min(a.t1, b.t1));
    const pGap = (a, b) => Math.max(0, Math.max(a.lo, b.lo) - Math.min(a.hi, b.hi));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (tGap(z[i], z[j]) <= tTol && pGap(z[i], z[j]) <= pTol) uni(i, j);
      }
    }
    const groups = new Map();
    for (let i = 0; i < n; i++) {
      const r = find(i), g = groups.get(r);
      if (!g) groups.set(r, { t0: z[i].t0, t1: z[i].t1, lo: z[i].lo, hi: z[i].hi, boxes: 1 });
      else {
        g.t0 = Math.min(g.t0, z[i].t0); g.t1 = Math.max(g.t1, z[i].t1);
        g.lo = Math.min(g.lo, z[i].lo); g.hi = Math.max(g.hi, z[i].hi); g.boxes++;
      }
    }
    const out = [...groups.values()];
    // ลูกศรเหลือง: ใกล้หรือในกรอบ → ขยายกรอบให้ครอบเวลา+ราคาของลูกศร
    for (const a of (arrows || [])) {
      if (!a || !isFinite(a.time) || !isFinite(a.close)) continue;
      let best = null, bestD = Infinity;
      for (const g of out) {
        const dt = Math.max(0, Math.max(g.t0, a.time) - Math.min(g.t1, a.time));
        const dp = Math.max(0, Math.max(g.lo, a.close) - Math.min(g.hi, a.close));
        if (dt <= tTol && dp <= aTol) {
          const d = dt + dp;
          if (d < bestD) { bestD = d; best = g; }
        }
      }
      if (best) {
        best.t0 = Math.min(best.t0, a.time); best.t1 = Math.max(best.t1, a.time);
        best.lo = Math.min(best.lo, a.close); best.hi = Math.max(best.hi, a.close);
        best.arrows = (best.arrows || 0) + 1;
      }
    }
    return out.sort((x, y) => x.t0 - y.t0).map(g => ({
      t0: g.t0, t1: g.t1,
      lo: Math.round(g.lo * 100) / 100, hi: Math.round(g.hi * 100) / 100,
      bars: g.boxes, arrows: g.arrows || 0
    }));
  }

  if (typeof module === 'object' && module.exports) module.exports = { mergeZones };

  // ---------- ส่วน UI (เบราว์เซอร์เท่านั้น) ----------
  if (typeof window === 'undefined' || !window.OI) return;
  const O = root.OI, SW = root.OI_SW;
  if (!O || !O.chart || !O.series || !SW) return;

  const KEY = 'oi_sw_merge' + (O.psfx || '');
  let on = true, pNear = DEF_P, tNear = DEF_T, aNear = DEF_A;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') {
      if (raw.on === false) on = false;
      if (+raw.p >= 0 && +raw.p <= 3) pNear = +raw.p;
      if (+raw.t >= 0 && +raw.t <= 200) tNear = Math.round(+raw.t);
      if (+raw.a >= 0 && +raw.a <= 3) aNear = +raw.a;
    }
  } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ on, p: pNear, t: tNear, a: aNear })); } catch (e) {} };

  // ค่าที่ผู้ใช้ตั้งในเมนูของ VA (ถ้าไม่เคยตั้ง = ค่าเริ่มต้นของโมดูล)
  function vaOpt() {
    try {
      const raw = JSON.parse(localStorage.getItem('oi_sw_va' + (O.psfx || '')) || 'null');
      if (raw && typeof raw === 'object') return { overlapPct: +raw.ov || 60, minBlocks: +raw.mb || 4 };
    } catch (e) {}
    return { overlapPct: 60, minBlocks: 4 };
  }

  // V4.9.194: คำนวณกรอบเองจากแท่งจริงทุกครั้ง ไม่ต้องพึ่งการเปิดอินดิ้ตัวเก่า (pool = กรอบดิบ ไม่เผื่อ)
  function srcZones(B) {
    const out = [];
    const add = (mod, tag, fn) => {
      if (!mod) return;
      let z = [];
      try { z = fn(mod) || []; } catch (e) { z = []; }
      for (const q of z) if (q && isFinite(q.t0) && isFinite(q.t1) && isFinite(q.lo) && isFinite(q.hi)) out.push({ t0: q.t0, t1: q.t1, lo: q.lo, hi: q.hi, src: tag });
    };
    add(root.OISWVa, 'va', m => m.compute(B, vaOpt(), SW.secPerBar));
    add(root.OISqzBox, 'sqz', m => m.compute(B, SW.atrArr));
    add(root.OIPoolBox, 'pool', m => m.compute(B));
    return out;
  }

  // ลูกศรเหลือง = สถานะทรงตัว (flat) จาก momentum-arrow
  function yellowArrows(B, tMin) {
    const M = root.OI_momentumArrow;
    if (!M || !M.compute) return [];
    let pts = [];
    try { pts = (M.compute(B) || {}).points || []; } catch (e) { return []; }
    return pts.filter(p => p.state === 'flat' && isFinite(p.time) && isFinite(p.close) && p.time >= tMin);
  }

  let merged = [], sig = '', calcAt = 0;
  function draw(ctx, w, h) {
    if (!on) return;
    const B = SW.bars();
    if (!B || B.length < MIN_BARS) { merged = []; return; }
    const stamp = (O.tf || '') + '|' + B.length + '|' + B[B.length - 1].time + '|' + pNear + '|' + tNear + '|' + aNear;
    if (stamp !== sig || Date.now() - calcAt > 5000) {
      const zones = srcZones(B);
      sig = stamp; calcAt = Date.now();
      if (!zones.length) { merged = []; }
      else {
        const A = SW.atrArr(B, 14), atr = A[A.length - 1] || 0;
        const sec = SW.secPerBar(B);
        if (!(atr > 0)) { merged = []; }
        else {
          const tTol = tNear * sec;
          const tMin = Math.min(...zones.map(q => q.t0)) - tTol;
          merged = mergeZones(zones, yellowArrows(B, tMin), { tTol, pTol: pNear * atr, aTol: aNear * atr });
        }
      }
    }
    if (!merged.length) return;
    SW.drawBoxes(ctx, w, h, merged.slice(-SW.MAX_BOXES), B[B.length - 1].time);
  }

  // ---------- เมนู ƒx: กลุ่มอินดี้ไซเวย์ ----------
  SW.menu.add({
    id: 'merge',
    title: 'กรอบไซเวย์ (รวม)',
    info: 'คำนวณกรอบของ Value Area + Squeeze + Pool เองจากแท่งจริง (ไม่ต้องเปิดอินดิ้ตัวเก่า) แล้วรวมเป็นกรอบเดียว · กรอบที่ใกล้กันทั้งเวลาและราคา (ไม่เกินระยะที่ตั้ง) ตีรวมกัน · ลูกศรเหลือง (ทรงตัว) ที่ใกล้หรืออยู่ในกรอบถูกรวบเข้าด้วย · pool ใช้กรอบดิบไม่เผื่อ',
    defOn: on,
    extra: '<div class="row ps">' +
      '<label>รวมกรอบ ≤ <input data-swm-p type="number" inputmode="decimal" min="0" max="3" step="0.1" value="' + pNear + '" style="width:56px"> ×ATR</label>' +
      '<label>ห่าง ≤ <input data-swm-t type="number" inputmode="numeric" min="0" max="200" step="1" value="' + tNear + '" style="width:56px"> แท่ง</label>' +
      '<label>ลูกศร ≤ <input data-swm-a type="number" inputmode="decimal" min="0" max="3" step="0.1" value="' + aNear + '" style="width:56px"> ×ATR</label></div>',
    onToggle(v) { on = v; save(); invalidate(); }
  });

  const menu = document.getElementById('indMenu');
  if (menu) menu.addEventListener('change', e => {
    const pi = e.target.closest('[data-swm-p]'), ti = e.target.closest('[data-swm-t]'), ai = e.target.closest('[data-swm-a]');
    if (pi) { const v = Number(pi.value); if (!(v >= 0 && v <= 3)) { pi.value = pNear; return; } pNear = Math.round(v * 10) / 10; }
    else if (ti) { const v = Number(ti.value); if (!(Number.isInteger(v) && v >= 0 && v <= 200)) { ti.value = tNear; return; } tNear = v; }
    else if (ai) { const v = Number(ai.value); if (!(v >= 0 && v <= 3)) { ai.value = aNear; return; } aNear = Math.round(v * 10) / 10; }
    else return;
    save(); sig = ''; invalidate();
  });

  function invalidate() { try { O.markDirty(); } catch (e) {} }

  SW.attach(draw);
  setInterval(() => { if (on && !document.hidden) invalidate(); }, 1500);
  root.OISWMerge = { mergeZones, get zones() { return merged; }, get enabled() { return on; } };
})(typeof window === 'undefined' ? globalThis : window);
