// mr-box.js — อินดี้ "กรอบไซด์เวย์ (Mean Reversion)": ตีกรอบเหลืองรอบช่วงที่ผลตอบแทนกลับตัว (mean reverting)
// เกณฑ์: lag-1 autocorrelation ของ log-return < -0.05 และ Variance Ratio(5, ไม่ทับซ้อน) < 0.95 ต่อเนื่อง >= minBars
// minBars = max(12, min(120, round(6 ชม. / วินาทีต่อแท่ง))) · คัดกรอบยาวสุดที่ไม่ทับกัน · cap 16 กรอบ
(function (root) {
  'use strict';
  const O = root.OI, SW = root.OI_SW;

  const WIN = 60;        // หน้าต่างคำนวณ (แท่ง) สำหรับ ac1 และ VR
  const AC_MAX = -0.05;  // เกณฑ์ lag-1 autocorrelation สูงสุด (ต้องน้อยกว่านี้)
  const VR_MAX = 0.95;   // เกณฑ์ Variance Ratio(5) สูงสุด (ต้องน้อยกว่านี้)
  const VR_K = 5;        // จำนวนแท่งที่รวมกันใน Variance Ratio
  const MIN_BARS = 12;   // พื้นกรอบสั้นสุด (แท่ง)
  const MAX_MIN_BARS = 120; // เพดานกรอบสั้นสุด (แท่ง) — TF เล็กมากจะไม่ยืดเกินนี้
  const HOURS = 6;       // ความต่อเนื่องขั้นต่ำ (ชั่วโมง) ก่อนแปลงเป็นแท่ง
  const KEEP_MS = 12 * 3600e3; // เก็บกรอบเดิมไว้กี่ มส. เมื่อคำนวณใหม่แล้วว่าง

  // วินาทีต่อแท่ง: ใช้ของไลบรารีถ้ามี (โหมดเบราว์เซอร์) ไม่งั้นเดาจากแท่งเอง (โหมด node)
  function secOf(B) {
    if (SW && SW.secPerBar) return SW.secPerBar(B);
    return (B && B.length > 1 && B[1].time > B[0].time) ? B[1].time - B[0].time : 900;
  }

  // สหสัมพันธ์แบบ Pearson · คืน NaN เมื่อคำนวณไม่ได้ (ข้อมูลว่าง / ค่าคงที่)
  function pearson(x, y) {
    const n = x.length;
    if (n < 2) return NaN;
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) { sx += x[i]; sy += y[i]; }
    const mx = sx / n, my = sy / n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) {
      const dx = x[i] - mx, dy = y[i] - my;
      sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
    }
    if (!(sxx > 0) || !(syy > 0)) return NaN; // ผลตอบแทนคงที่ → หารศูนย์
    return sxy / Math.sqrt(sxx * syy);
  }

  // variance แบบตัวอย่าง (n-1) · คืน NaN ถ้ามีค่าน้อยกว่า 2
  function variance(a) {
    const n = a.length;
    if (n < 2) return NaN;
    let s = 0;
    for (let i = 0; i < n; i++) s += a[i];
    const m = s / n;
    let v = 0;
    for (let i = 0; i < n; i++) { const d = a[i] - m; v += d * d; }
    return v / (n - 1);
  }

  // สถานะไซด์เวย์ของแต่ละแท่ง (1 = ไซด์เวย์) — คำนวณไม่ได้ถือว่าไม่ใช่
  function calcStates(B) {
    const n = B.length, sy = new Uint8Array(n);
    if (n < WIN + 2) return sy;
    const r = new Float64Array(n);
    for (let i = 1; i < n; i++) r[i] = Math.log(B[i].close / B[i - 1].close);
    const xs = [], ys = [], win = [], sums = [];
    for (let i = WIN + 1; i < n; i++) {
      const base = i - WIN; // หน้าต่าง = r[base .. i-1] (WIN ค่า)
      xs.length = 0; ys.length = 0; win.length = 0; sums.length = 0;
      for (let k = 0; k < WIN; k++) {
        const v = r[base + k];
        if (!Number.isFinite(v)) { win.length = 0; break; }
        win.push(v);
        if (k < WIN - 1) { xs.push(v); ys.push(r[base + k + 1]); }
      }
      if (!win.length || xs.some(v => !Number.isFinite(v)) || ys.some(v => !Number.isFinite(v))) continue;
      const ac1 = pearson(xs, ys);
      // V1.0.1: ผลรวมแบบ “ไม่ทับซ้อน” (WIN/VR_K = 12 ชุด) — แบบทับซ้อนมี bias ต่ำติดลบ
      // (วัดบน iid 200k ตัวอย่าง: E[VR] = 0.923 ทั้งที่ค่าจริง 1.00) ทำให้ธง random walk เป็นไซด์เวย์ 25%
      for (let k = 0; k + VR_K <= WIN; k += VR_K) {
        let s = 0;
        for (let j = 0; j < VR_K; j++) s += win[k + j];
        sums.push(s);
      }
      const v1 = variance(win), vk = variance(sums);
      const vr = (v1 > 0 && Number.isFinite(vk)) ? vk / (VR_K * v1) : NaN;
      if (Number.isFinite(ac1) && Number.isFinite(vr) && ac1 < AC_MAX && vr < VR_MAX) sy[i] = 1;
    }
    return sy;
  }

  // บริสุทธิ์: รับแท่ง [{time,open,high,low,close}] คืน zones [{t0,t1,lo,hi,bars,lv}]
  function compute(B) {
    if (!B || B.length < WIN + 2) return [];
    const n = B.length;
    const sec = secOf(B);
    const minBars = Math.max(MIN_BARS, Math.min(MAX_MIN_BARS, Math.round(HOURS * 3600 / sec)));
    const MAXB = (SW && SW.MAX_BOXES) || 16;
    const sy = calcStates(B);

    // รวมแท่งไซด์เวย์ที่ติดกันเป็นช่วง
    const runs = [];
    let a = -1;
    for (let i = 0; i < n; i++) {
      if (sy[i]) { if (a < 0) a = i; }
      else if (a >= 0) { runs.push([a, i - 1]); a = -1; }
    }
    if (a >= 0) runs.push([a, n - 1]);

    const cands = [];
    for (let q = 0; q < runs.length; q++) {
      const s = runs[q][0], e = runs[q][1];
      if (e - s + 1 < minBars) continue;
      let lo = B[s].low, hi = B[s].high;
      for (let i = s + 1; i <= e; i++) {
        if (B[i].low < lo) lo = B[i].low;
        if (B[i].high > hi) hi = B[i].high;
      }
      cands.push({ s, e, lo, hi, bars: e - s + 1 });
    }

    // คัดกรอบทับ: เก็บกรอบยาวสุดที่ไม่ทับกันก่อน
    cands.sort((x, y) => y.bars - x.bars);
    const chosen = [];
    for (let c = 0; c < cands.length; c++) {
      let free = true;
      for (let q = 0; q < chosen.length; q++) {
        if (!(cands[c].e < chosen[q].s || cands[c].s > chosen[q].e)) { free = false; break; }
      }
      if (free) chosen.push(cands[c]);
    }
    chosen.sort((x, y) => x.s - y.s);
    return chosen.slice(-MAXB).map(z => ({
      t0: B[z.s].time, t1: B[z.e].time,
      lo: Math.round(z.lo * 100) / 100, hi: Math.round(z.hi * 100) / 100,
      bars: z.bars, lv: z.e >= n - 2
    }));
  }

  // ให้ node require ไปทดสอบได้ (ส่วน UI ไม่ถูกแตะ)
  if (typeof module === 'object' && module.exports) module.exports = { compute, calcStates };

  // ---------- ส่วน UI (เบราว์เซอร์เท่านั้น) ----------
  if (!O || !O.chart || !O.series || !SW) return;

  const KEY = 'oi_sw_mr' + (O.psfx || '');
  let on = true, st = {}; // st["sym|tf"] = {at, z}
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') {
      if (raw.on === false) on = false;
      if (raw.st && typeof raw.st === 'object') st = raw.st;
    }
  } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ on, st })); } catch (e) {} };

  let zones = [], sig = '', calcAt = 0, tfKey = '';
  const slot = () => (O.sym || '') + '|' + (O.tf || '');
  function loadZones() {
    const s = st[slot()];
    zones = (s && Array.isArray(s.z)) ? s.z : [];
  }

  function draw(ctx, w, h) {
    if (!on) return;
    const tf = O.tf || '';
    if (tf !== tfKey) { tfKey = tf; sig = ''; loadZones(); }
    const B = SW.bars();
    const ok = !!(B && B.length >= WIN + 2);
    if (ok) {
      const stamp = tf + '|' + B.length + '|' + B[B.length - 1].time;
      if (stamp !== sig || Date.now() - calcAt > 5000) {
        const prev = st[slot()];
        const fresh = compute(B);
        sig = stamp; calcAt = Date.now();
        // คำนวณใหม่แล้วว่าง: เก็บกรอบเดิมไว้ชั่วคราว (กันกรอบหายตอนตลาดนิ่ง)
        const keepOld = !fresh.length && prev && prev.z && prev.z.length && Date.now() - (prev.at || 0) < KEEP_MS;
        if (!keepOld) {
          zones = fresh;
          st[slot()] = { at: Date.now(), z: fresh };
          save();
        }
      }
    }
    if (!zones.length) return;
    SW.drawBoxes(ctx, w, h, zones, ok ? B[B.length - 1].time : null);
  }

  // ---------- ปุ่มในกลุ่ม "อินดี้ไซเวย์" ----------
  SW.menu.add({
    id: 'mr',
    title: 'กรอบไซเวย์ (Mean Reversion)',
    info: 'กรอบเหลือง = ผลตอบแทนกลับตัว: lag-1 autocorr ของ log-return < -0.05 และ Variance Ratio(5) < 0.95 ' +
          'ติดกัน 6 ชม. (พื้น 12 แท่ง · เพดาน 120 แท่ง) · แสดงไม่เกิน 16 กรอบ · จำกรอบไว้ในเครื่อง',
    defOn: on,
    onToggle(v) { on = v; save(); invalidate(); }
  });

  function invalidate() { try { O.markDirty(); } catch (e) {} }

  loadZones();
  SW.attach(draw);
  root.OIMrBox = { compute, get zones() { return zones; }, get enabled() { return on; } };
})(typeof window === 'undefined' ? globalThis : window);
