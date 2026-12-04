// V4.9.178 — อินดี้ "กรอบไซด์เวย์" (ATR): ตีกรอบสีเหลืองรอบช่วงที่ราคาแกว่งแคบ
// เกณฑ์: ความสูงกรอบไม่เกิน k×ATR(14)×√(แท่ง/14) ต่อเนื่อง ≥ N ชม. แล้วคัดกรอบยาวสุดที่ไม่ทับกัน
// V4.9.175: จำกรอบไว้ในเครื่อง (เก็บเป็นเวลา) · V4.9.176: เหลือง/แก้ M1 M5 · V4.9.177: ไม่มีตัวเลขบนกรอบ
// V4.9.178: ย้ายปุ่มเข้ากลุ่ม "อินดี้ไซเวย์" และใช้ไลบรารีกลาง sideways-lib.js
(function (root) {
  'use strict';
  const O = root.OI;
  if (!O || !O.chart || !O.series || !root.OI_SW) return;
  const SW = root.OI_SW;

  const KEY = 'oi_sideways' + (O.psfx || '');
  const ZKEY = 'oi_sideways_zones' + (O.psfx || '');
  const MIN_BARS_ANY = 12;
  const KEEP_MS = 12 * 3600e3;
  const MAX_BOXES = SW.MAX_BOXES;

  let on = true, kAtr = 2.2, minH = 6;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') {
      if (raw.on === false) on = false;
      if (+raw.k >= 1.2 && +raw.k <= 6) kAtr = +raw.k;
      if (+raw.h >= 1 && +raw.h <= 48) minH = +raw.h;
    }
  } catch (e) {}

  let zones = [], sig = '', calcAt = 0, tfKey = '', finds = 0;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ on, k: kAtr, h: minH })); } catch (e) {} };

  let zstore = {};
  try { zstore = JSON.parse(localStorage.getItem(ZKEY) || 'null') || {}; } catch (e) { zstore = {}; }
  let saveAt = 0;
  function persist(now) {
    if (now && Date.now() - saveAt < 4000) return;
    saveAt = Date.now();
    try { localStorage.setItem(ZKEY, JSON.stringify(zstore)); } catch (e) {}
  }
  function loadZones(tf) {
    const s = zstore[(O.sym || '') + '|' + tf];
    zones = (s && Array.isArray(s.z)) ? s.z : [];
    finds = zones.length;
  }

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

  function compute(B) {
    const n = B.length;
    if (n < 40) return [];
    const A = atrArr(B, 14);
    const sec = SW.secPerBar(B);
    const capBars = sec <= 60 ? 60 : 120;
    const minBars = Math.max(MIN_BARS_ANY, Math.min(capBars, Math.round(minH * 3600 / sec)));
    const cands = [];
    for (let a = 20; a < n - minBars; a++) {
      if (!(A[a] > 0)) continue;
      let hi = B[a].high, lo = B[a].low, j = a;
      const unit = kAtr * A[a];
      while (j + 1 < n) {
        const nh = hi > B[j + 1].high ? hi : B[j + 1].high;
        const nl = lo < B[j + 1].low ? lo : B[j + 1].low;
        const grow = (j + 2 - a) / 14;
        if (nh - nl > unit * (grow > 1 ? Math.sqrt(grow) : 1)) break;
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
    return chosen.slice(-MAX_BOXES).map(z => ({
      t0: B[z.a].time, t1: B[z.j].time,
      lo: Math.round(z.lo * 100) / 100, hi: Math.round(z.hi * 100) / 100,
      bars: z.j - z.a + 1, lv: z.j >= n - 2
    }));
  }

  function draw(ctx, w, h) {
    if (!on) return;
    const tf = O.tf || '';
    if (tf !== tfKey) { tfKey = tf; sig = ''; loadZones(tf); }
    const B = SW.bars();
    const barsOk = !!(B && B.length >= 40);
    if (barsOk) {
      const stamp = tf + '|' + B.length + '|' + B[B.length - 1].time + '|' + kAtr + '|' + minH;
      if (stamp !== sig || Date.now() - calcAt > 5000) {
        const prev = zstore[(O.sym || '') + '|' + tf];
        const sameParams = prev && prev.k === kAtr && prev.h === minH;
        const fresh = compute(B);
        sig = stamp; calcAt = Date.now();
        const keepOld = sameParams && !fresh.length && prev.z && prev.z.length && Date.now() - (prev.at || 0) < KEEP_MS;
        if (!keepOld) {
          zones = fresh; finds = fresh.length;
          zstore[(O.sym || '') + '|' + tf] = { sym: O.sym, tf, k: kAtr, h: minH, at: Date.now(), z: fresh };
          persist(true);
        }
      }
    }
    if (!zones.length) return;
    const lastT = barsOk ? B[B.length - 1].time : null;
    SW.drawBoxes(ctx, w, h, zones, lastT);
  }

  // ---------- ปุ่มในกลุ่ม "อินดี้ไซเวย์" ----------
  const menuCtl = SW.menu.add({
    id: 'atr',
    title: 'กรอบไซเวย์ (ATR)',
    info: 'ราคาแกว่งในกรอบสูงไม่เกิน 2.2×ATR(14) ติดกัน 6 ชม. (M1 จำกัด 60 แท่ง · TF สูงพื้น 12 แท่ง) · จำกรอบไว้ในเครื่อง',
    defOn: on,
    extra: '<div class="row ps"><label>กรอบสูงไม่เกิน <input data-swk type="number" inputmode="decimal" min="1.2" max="6" step="0.1" value="' + kAtr + '" style="width:64px"> × ATR</label>' +
           '<label>ต่อเนื่อง <input data-swh type="number" inputmode="numeric" min="1" max="48" step="1" value="' + minH + '" style="width:64px"> ชม.</label></div>',
    onToggle(v) { on = v; save(); invalidate(); }
  });
  function paintInfo() {
    const el = document.getElementById('swInfo');
    if (el) el.textContent = 'สีเหลือง = กรอบไซเวย์ · แสดง ' + (zones.length || 0) + ' กรอบ · บันทึกไว้ในเครื่องแล้ว เปิดแอปใหม่ขึ้นทันที';
  }

  const menu = document.getElementById('indMenu');
  if (menu) {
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
      save(); sig = ''; zones = []; invalidate();
    });
  }

  function invalidate() { try { O.markDirty(); } catch (e) {} }

  loadZones(O.tf || '');
  SW.attach(draw);
  setInterval(() => { if (on && !document.hidden) invalidate(); }, 1500);
  root.OISideways = { compute, get zones() { return zones; }, get enabled() { return on; } };
})(typeof window === 'undefined' ? globalThis : window);
