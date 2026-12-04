// V4.9.178 — อินดี้ "กรอบไซด์เวย์ (OI Walls)": กรอบเหลืองระหว่างกำแพง Put ล่างกับ Call บนที่ใกล้ราคาที่สุด
// ใช้กำแพง OI สดจาก wallbreak.js (top-3 Call + top-3 Put ใน ±$60 รอบราคา) เป็น "เหตุ" ที่ราคาถูกหนุนให้วิ่งในกรอบ
// โซนนี้เป็นกรอบของ "ตอนนี้" — กำแพงเปลี่ยนทุกวัน จึงไม่มีกรอบย้อนหลังให้วาด
(function (root) {
  'use strict';
  const O = root.OI;
  if (!O || !O.chart || !O.series || !root.OI_SW) return;
  const SW = root.OI_SW;
  const KEY = 'oi_sw_walls' + (O.psfx || '');
  const HOURS = 12; // ความยาวกรอบย้อนหลัง (ชม.)

  let on = true;
  try { if (localStorage.getItem(KEY) === '0') on = false; } catch (e) {}

  let box = null, sig = '';

  function nearestWalls() {
    const W = root.OI_wbreak && root.OI_wbreak.walls;
    if (!W || !W.length) return null;
    const ref = O.lastClose;
    if (ref == null) return null;
    let top = null, bot = null;
    for (const w of W) {
      if (!(w.p > 0)) continue;
      if (w.p >= ref && (top === null || w.p < top)) top = w.p;   // Call wall ที่ต่ำที่สุดเหนือราคา
      if (w.p <= ref && (bot === null || w.p > bot)) bot = w.p;   // Put wall ที่สูงที่สุดใต้ราคา
    }
    if (top === null && bot === null) return null;
    if (top === null || bot === null) return null;                 // ต้องมีทั้งสองฝั่งถึงจะเรียกกรอบได้
    return { lo: Math.min(top, bot), hi: Math.max(top, bot) };
  }

  function draw(ctx, w, h) {
    if (!on) return;
    const B = SW.bars();
    if (!B || B.length < 40) { box = null; return; }
    const wl = nearestWalls();
    const stamp = wl ? wl.lo.toFixed(2) + '|' + wl.hi.toFixed(2) : 'none';
    if (stamp !== sig) {
      sig = stamp;
      if (wl) {
        const sec = SW.secPerBar(B);
        const back = Math.max(4, Math.round(HOURS * 3600 / sec));
        box = { t0: B[B.length - 1 - Math.min(back, B.length - 1)].time, t1: B[B.length - 1].time,
                lo: Math.round(wl.lo * 100) / 100, hi: Math.round(wl.hi * 100) / 100, bars: back, lv: true };
      } else box = null;
    }
    if (!box) return;
    SW.drawBoxes(ctx, w, h, [box], box.t1); // ทางสีเข้มตลอด (เป็นกรอบปัจจุบัน)
  }

  SW.menu.add({
    id: 'walls',
    title: 'กรอบไซด์เวย์ (OI Walls)',
    info: 'กรอบระหว่างกำแพง Put ใต้ราคากับ Call เหนือราคา (top-3 ±$60 จาก wallbreak) — โซนที่ OI กดให้ราคาวิ่งอยู่ในนี้ · มีเฉพาะทองที่มีข้อมูล OI และแสดงเฉพาะกรอบปัจจุบัน',
    defOn: on,
    onToggle(v) { on = v; try { localStorage.setItem(KEY, v ? '1' : '0'); } catch (e) {} }
  });

  SW.attach(draw);
  root.OISWWalls = { get box() { return box; }, get enabled() { return on; } };
})(typeof window === 'undefined' ? globalThis : window);
