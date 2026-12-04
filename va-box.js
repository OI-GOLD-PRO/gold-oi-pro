// V4.9.178 — อินดี้ "กรอบไซด์เวย์ (Value Area)": กรอบสมดุลแบบ Market Profile
// นิยาม: แบ่งแท่งเป็นบล็อกเวลา 30 นาที ต่อบล็อกหา Value Area (VA = ช่วงราคาที่ราคาใช้เวลา 70%)
// กรอบ = รันบล็อกต่อเนื่อง (≥ 4 บล็อก = 2 ชม.) ที่ VA ซ้อนทับ VA ก่อนหน้ ≥ 60% ของ VA ที่เล็กกว่า
// → ราคา "รับค่า" ในแถบเดิมต่อเนื่อง = ไซด์เวย์แบบมีเหตุผล (ยอมรับราคา) ไม่ใช่แค่แกว่งแคบ
// ใช้เฉพาะราคา+เวลา ไม่ต้องมี volume · วาดเหลืองผ่าน OI_SW.drawBoxes
(function (root) {
  'use strict';

  const BLOCK_BARS = 6;        // บล็อกละ 6 แท่งของ TF ที่ดู (M15 = 90 นาที) — ให้ทุก TF ได้บล็อกขนาดเท่ากันทางสถิติ
  const MIN_BARS_IN_BLOCK = 2; // บล็อกที่มีแท่งน้อยกว่านี้ = ข้าม (เว้นช่วงข้อมูล/ปลายช่วง)
  const VA_PCT = 70;           // % ของเวลาที่นับเป็น Value Area
  const ROWS_PER_BAR = 6;      // แท่งเดียวคร่อมได้ไม่เกินนี้แถว (กันฮิสโตแกรมบวม)
  const DEF_OVERLAP = 60;      // ทับกันขั้นต่ำ (%) ของ VA ที่เล็กกว่า
  const DEF_MINBLOCKS = 4;     // บล็อกต่อเนื่องขั้นต่ำ (4 บล็อก = 2 ชม.)
  const MAX_BOXES = 16;
  const VERSION = '1.0.0';

  // ---------- ฮิสโตแกรม + VA ของหนึ่งบล็อก ----------
  function blockVA(bars, step) {
    const rows = new Map(); // rowIndex → นับ
    let lo = Infinity, hi = -Infinity;
    for (const b of bars) {
      let r0 = Math.floor(b.low / step), r1 = Math.floor(b.high / step);
      if (r1 - r0 + 1 > ROWS_PER_BAR) { const mid = (b.low + b.high) / 2; r0 = Math.floor(mid / step) - 2; r1 = r0 + ROWS_PER_BAR - 1; }
      for (let r = r0; r <= r1; r++) rows.set(r, (rows.get(r) || 0) + 1);
      if (b.low < lo) lo = b.low;
      if (b.high > hi) hi = b.high;
    }
    if (!rows.size) return null;
    const keys = [...rows.keys()].sort((a, b) => a - b);
    let poc = keys[0];
    for (const k of keys) if (rows.get(k) > rows.get(poc)) poc = k;
    const total = keys.reduce((s, k) => s + rows.get(k), 0);
    let low = poc, high = poc, inc = rows.get(poc);
    while (inc < total * VA_PCT / 100 && (low > keys[0] || high < keys[keys.length - 1])) {
      const below = low > keys[0] ? rows.get(low - 1) : -1;
      const above = high < keys[keys.length - 1] ? rows.get(high + 1) : -1;
      if (above > below || (above === below && above > 0)) inc += rows.get(++high);
      else inc += rows.get(--low);
    }
    return { lo: low * step + step / 2, hi: (high + 1) * step - step / 2, allLo: lo, allHi: hi };
  }

  function overlapPct(a, b) {
    const o = Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);
    if (!(o > 0)) return 0;
    const small = Math.min(a.hi - a.lo, b.hi - b.lo);
    return small > 0 ? 100 * o / small : 0;
  }

  // compute(B[, opt]) — opt = { overlapPct, minBlocks } (ทั้งคู่เป็นตัวเลข)
  function compute(B, opt, secPerBar) {
    opt = opt || {};
    const ov = +opt.overlapPct > 0 && +opt.overlapPct <= 100 ? +opt.overlapPct : DEF_OVERLAP;
    const minB = Math.max(2, Math.round(+opt.minBlocks || DEF_MINBLOCKS));
    const n = B ? B.length : 0;
    if (n < 40) return [];
    const sec = (typeof secPerBar === 'function' ? secPerBar(B) :
      (B[1] && B[1].time > B[0].time ? B[1].time - B[0].time : 900));
    const BLOCK_SEC = sec * BLOCK_BARS;

    // ความกว้างแถว: ATR(14) ตัวล่าสุด / 6 (คิดครั้งเดียวต่อ compute)
    const pc0 = B[0].close;
    let a = null;
    for (let i = 0; i < n; i++) {
      const b = B[i], pc = i ? B[i - 1].close : pc0;
      const tr = Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
      a = a === null ? tr : a + (tr - a) / 14;
    }
    const step = Math.max(0.5, Math.round((a / 6) * 100) / 100);

    // จัดบล็อก
    const blocks = new Map(); // blockIdx → bars
    for (const b of B) {
      const idx = Math.floor(b.time / BLOCK_SEC);
      let arr = blocks.get(idx);
      if (!arr) { arr = []; blocks.set(idx, arr); }
      arr.push(b);
    }

    // VA ต่อบล็อก (เรียงตามเวลา)
    const idxs = [...blocks.keys()].sort((x, y) => x - y);
    const vaBy = new Map();
    for (const idx of idxs) {
      const bars = blocks.get(idx);
      if (bars.length < MIN_BARS_IN_BLOCK) continue;
      const va = blockVA(bars, step);
      if (va) vaBy.set(idx, va);
    }

    // รันบล็อกต่อเนื่องที่ VA ทับซ้อนพอ
    const boxes = [];
    let run = null;
    for (let k = 0; k < idxs.length; k++) {
      const idx = idxs[k], va = vaBy.get(idx);
      const cont = run && idx === run.lastIdx + 1;
      if (!va) { run = null; continue; }
      if (run && cont && overlapPct(run.prevVA, va) >= ov) {
        run.lastIdx = idx; run.prevVA = va;
        run.lo = Math.min(run.lo, va.lo); run.hi = Math.max(run.hi, va.hi);
        run.blocks++;
      } else {
        if (run && run.blocks >= minB) boxes.push(run);
        run = { firstIdx: idx, lastIdx: idx, prevVA: va, lo: va.lo, hi: va.hi, blocks: 1 };
      }
    }
    if (run && run.blocks >= minB) boxes.push(run);

    return boxes.slice(-MAX_BOXES).map(bx => ({
      t0: bx.firstIdx * BLOCK_SEC, t1: (bx.lastIdx + 1) * BLOCK_SEC,
      lo: Math.round(bx.lo * 100) / 100, hi: Math.round(bx.hi * 100) / 100,
      bars: bx.blocks, lv: bx.lastIdx === idxs[idxs.length - 1]
    }));
  }

  if (typeof module === 'object' && module.exports) module.exports = { compute, version: VERSION };
  // (โหมด node: compute(B, opt) ใช้เวลาต่อแท่งจาก B เอง — ไม่ต้องส่ง secPerBar)

  // ---------- ส่วน UI ----------
  if (typeof window === 'undefined' || !window.OI) return;
  const O = root.OI, SW = root.OI_SW;
  if (!O || !O.chart || !O.series || !SW) return;

  const KEY = 'oi_sw_va' + (O.psfx || '');
  let on = true, ov = DEF_OVERLAP, minB = DEF_MINBLOCKS;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') {
      if (raw.on === false) on = false;
      if (+raw.ov >= 10 && +raw.ov <= 100) ov = +raw.ov;
      if (+raw.mb >= 2 && +raw.mb <= 24) minB = +raw.mb;
    }
  } catch (e) {}

  let zones = [], sig = '', calcAt = 0;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ on, ov, mb: minB, sym: O.sym, tf: O.tf, at: Date.now(), z: zones })); } catch (e) {} };

  function draw(ctx, w, h) {
    if (!on) return;
    const B = SW.bars();
    if (!B || B.length < 40) { zones = []; return; }
    const stamp = (O.tf || '') + '|' + B.length + '|' + B[B.length - 1].time + '|' + ov + '|' + minB;
    if (stamp !== sig || Date.now() - calcAt > 5000) {
      zones = compute(B, { overlapPct: ov, minBlocks: minB }, SW.secPerBar);
      sig = stamp; calcAt = Date.now(); save();
    }
    if (!zones.length) return;
    SW.drawBoxes(ctx, w, h, zones, B[B.length - 1].time);
  }

  SW.menu.add({
    id: 'va',
    title: 'กรอบไซเวย์ (Value Area)',
    info: 'Market Profile: บล็อกละ 6 แท่งของ TF ที่ดู (M15 = 90 นาที) หา VA (ช่วงที่ราคาใช้เวลา 70%) กรอบ = บล็อกต่อเนื่องที่ VA ซ้อนทับกัน ≥ ' + DEF_OVERLAP + '% อย่างน้อย ' + DEF_MINBLOCKS + ' บล็อก — ใช้เฉพาะราคา+เวลา ไม่ใช้ volume',
    defOn: on,
    extra: '<div class="row ps"><label>VA ทับกันขั้นต่ำ <input data-swva-ov type="number" inputmode="numeric" min="10" max="100" step="5" value="' + ov + '" style="width:60px"> %</label>' +
           '<label>บล็อกขั้นต่ำ <input data-swva-mb type="number" inputmode="numeric" min="2" max="24" step="1" value="' + minB + '" style="width:56px"></label></div>',
    onToggle(v) { on = v; save(); }
  });
  const menu = document.getElementById('indMenu');
  if (menu) menu.addEventListener('change', e => {
    const ovi = e.target.closest('[data-swva-ov]'), mbi = e.target.closest('[data-swva-mb]');
    if (ovi) { const v = Number(ovi.value); if (!(v >= 10 && v <= 100)) { ovi.value = ov; return; } ov = v; }
    else if (mbi) { const v = Number(mbi.value); if (!(v >= 2 && v <= 24)) { mbi.value = minB; return; } minB = Math.round(v); }
    else return;
    save();
  });

  SW.attach(draw);
  root.OISWVa = { compute, get zones() { return zones; }, get enabled() { return on; } };
})(typeof window === 'undefined' ? globalThis : window);
