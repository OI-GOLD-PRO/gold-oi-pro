// V4.9.176 — อินดี้ "กรอบไซด์เวย์" (เส้นสีเหลือง): ตีกรอบสีชมพูรอบช่วงที่ราคาแกว่งแคบ
// เกณฑ์เดียวกับรายงาน XAUUSD M15 (4 ธ.ค. 2026): ความสูงกรอบไม่เกิน k×ATR(14) ณ แท่งเริ่ม
// ต่อเนื่องกันอย่างน้อย N ชั่วโมง แล้วคัดเอากรอบยาวที่สุดที่ไม่ทับกัน
// V4.9.175: จำกรอบที่เจอไว้ในเครื่อง (เก็บเป็น "เวลา" ไม่ใช่ลำดับแท่ง) → เปิดแอปใหม่มีกรอบทันที
//           และไม่ล้างกรอบทิ้งเมื่อแท่งที่โหลดมามีไม่พอ/ว่างชั่วคราว
// วาดอย่างเดียว — ไม่มีสัญญาณเข้า/ออก ไม่แจ้งเตือน
(function (root) {
  'use strict';
  const O = root.OI;
  if (!O || !O.chart || !O.series) return;

  const KEY = 'oi_sideways' + (O.psfx || '');         // ค่าตั้ง (เปิด/ปิด, k, ชั่วโมง)
  const ZKEY = 'oi_sideways_zones' + (O.psfx || '');  // กรอบที่เจอแล้ว (จำข้ามการเปิดแอป)
  const PINK = '#ffd400';                    // V4.9.176: กรอบสีเหลือง (เดิมชมพู #ff5cc8)
  const FILL = 'rgba(255,212,0,.08)';
  const FILL_CUR = 'rgba(255,212,0,.16)';
  const MAX_BOXES = 16;
  const MIN_BARS_ANY = 12;   // พื้นขั้นต่ำของทุก TF (H1/H4/D1 ไม่ให้กรอบถี่เกิน)
  const KEEP_MS = 12 * 3600e3; // กรอบที่จำไว้ใช้ได้ 12 ชม. ก่อนจะยอมให้ของใหม่ที่ว่างกว่าทับ

  let on = true, kAtr = 2.2, minH = 6;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') {
      if (raw.on === false) on = false;
      if (+raw.k >= 1.2 && +raw.k <= 6) kAtr = +raw.k;
      if (+raw.h >= 1 && +raw.h <= 48) minH = +raw.h;
    }
  } catch (e) {}

  // ---------- ของที่จำไว้: { "SYM|TF": { sym, tf, k, h, at, z:[{t0,t1,lo,hi,bars,lv}] } } ----------
  let store = {};
  try {
    const raw = JSON.parse(localStorage.getItem(ZKEY) || 'null');
    if (raw && typeof raw === 'object') store = raw;
  } catch (e) { store = {}; }
  let saveAt = 0;
  function persist(now) {
    if (now && Date.now() - saveAt < 4000) return; // ไม่เขียนถี่เกินไป
    saveAt = Date.now();
    try { localStorage.setItem(ZKEY, JSON.stringify(store)); } catch (e) {}
  }

  let zones = [], sig = '', calcAt = 0, tfKey = '', requestUpdate = () => {};
  let barsCache = [], barsKey = '', barsAt = 0, finds = 0;
  const font = '10px monospace';
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ on, k: kAtr, h: minH })); } catch (e) {} };
  const invalidate = () => { try { O.markDirty(); } catch (e) {} requestUpdate(); };
  const storeKey = tf => (O.sym || '') + '|' + tf;

  function loadZones(tf) {
    const s = store[storeKey(tf)];
    zones = (s && Array.isArray(s.z)) ? s.z : [];
    finds = zones.length;
  }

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

  // หากรอบ: ทุกแท่งเริ่ม ขยายไปข้างหน้าจนความสูงเกินเพดาน · เก็บเฉพาะกรอบที่ยาวพอ · กรอบยาวสุดก่อน
  // เพดานความสูง = k × ATR(14) × √(จำนวนแท่ง / 14)
  //   ทำไมต้องมี √: กรอบ 14 แท่งใช้ k เท่าเดิม (ตรงกับความหมายของ ATR) แต่กรอบ 72–120 แท่ง
  //   (M5/M1) กว้างกว่าตามธรรมชาติ ถ้าใช้ k คงที่กรอบจะไม่มีทางผ่านเลย
  //   การขยายแบบ √ คือสเกลเดียวกับที่ระยะทางของ random walk โตตามจำนวนแท่ง
  // คืนค่าเป็น "เวลา" ของแท่งแรก/สุดท้าย เพื่อให้จำข้ามการโหลดใหม่ได้
  function compute(B) {
    const n = B.length;
    if (n < 40) return [];
    const A = atrArr(B, 14);
    const sec = (B[1] && B[1].time > B[0].time) ? B[1].time - B[0].time : 900;
    // อย่างน้อยตามชั่วโมงที่ตั้ง แต่มีเพดานจำนวนแท่ง — วัดจากข้อมูลจริงแล้ว:
    //   M1  กรอบเกิดได้ถึง ~60 แท่ง (1 ชม.) 90 แท่งขึ้นไปไม่เคยเกิด → เพดาน 60
    //   M5+ เพดาน 120 แท่ง (6 ชม. บน M5 = 72 แท่ง ยังอยู่ใต้เพดาน)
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
        // เพดานอ้างอิงขอบเขตของ ATR (14 แท่ง) — กรอบ 1–14 แท่งใช้ k เท่าเดิม หลังจากนั้นขยายตาม √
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

    // แท่งของ TF ที่แสดง — จำไว้ 2 วิ ไม่ต้อง map ใหม่ทุกเฟรม
    const raw = O.rawBars || [];
    const bkey = tf + '|' + O.displayedTF + '|' + raw.length + '|' + (raw.length ? raw[raw.length - 1][0] : 0);
    if (bkey !== barsKey || Date.now() - barsAt > 2000) {
      barsCache = O.chartBars ? O.chartBars() : [];
      barsKey = bkey; barsAt = Date.now();
    }
    const B = barsCache;
    const barsOk = !!(B && B.length >= 40);

    if (barsOk) {
      const stamp = tf + '|' + B.length + '|' + B[B.length - 1].time + '|' + kAtr + '|' + minH;
      if (stamp !== sig || Date.now() - calcAt > 5000) {
        const prev = store[storeKey(tf)];
        const sameParams = prev && prev.k === kAtr && prev.h === minH;
        const fresh = compute(B);
        sig = stamp; calcAt = Date.now();
        // กรอบที่คำนวณได้ว่าง + ยังมีของเดิมที่ยังสดและค่าตรงกัน → เก็บของเดิมไว้ (อย่าล้าง)
        const keepOld = sameParams && !fresh.length && prev.z && prev.z.length && Date.now() - (prev.at || 0) < KEEP_MS;
        if (!keepOld) {
          zones = fresh; finds = fresh.length;
          store[storeKey(tf)] = { sym: O.sym, tf, k: kAtr, h: minH, at: Date.now(), z: fresh };
          persist(true);
        }
        try { paintInfo(); } catch (e) {}
      }
    }
    if (!zones.length) return;

    const ts = O.chart.timeScale();
    const step = ts.options().barSpacing || 6;
    const W = Math.min(w, ts.width() || w);
    const lastT = barsOk ? B[B.length - 1].time : null;

    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, h); ctx.clip();
    ctx.font = font;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    for (let q = 0; q < zones.length; q++) {
      const z = zones[q];
      const xa = ts.timeToCoordinate(z.t0);
      const xb = ts.timeToCoordinate(z.t1);
      const yt = O.series.priceToCoordinate(z.hi);
      const yb = O.series.priceToCoordinate(z.lo);
      if (xa === null || xb === null || yt === null || yb === null) continue;
      const left = Math.min(xa, xb) - step / 2, right = Math.max(xa, xb) + step / 2;
      if (right < -40 || left > W + 40) continue;
      const top = Math.min(yt, yb);
      const bh = Math.max(Math.abs(yb - yt), 3);
      const live = lastT === null ? !!z.lv : z.t1 >= lastT;

      ctx.fillStyle = live ? FILL_CUR : FILL;
      ctx.fillRect(left, top, right - left, bh);
      ctx.strokeStyle = PINK;
      ctx.lineWidth = live ? 2 : 1.3;
      ctx.setLineDash([]);
      ctx.strokeRect(left + 0.5, top + 0.5, Math.max(right - left - 1, 1), Math.max(bh - 1, 1));

      // ป้ายราคากรอบ — วาดเฉพาะกรอบที่กว้างพอให้ตัวหนังสืออ่านออก
      const span = right - left;
      if (span > 52) {
        const label = z.lo.toFixed(1) + '–' + z.hi.toFixed(1) + (span > 130 && z.bars ? ' · ' + hoursText(z) : '');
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
    if (el) el.textContent = 'สีเหลือง = กรอบไซด์เวย์ · แสดง ' + (zones.length || 0) + ' กรอบ · บันทึกไว้ในเครื่องแล้ว เปิดแอปใหม่ขึ้นทันที';
  }
  function hoursText(z) {
    const B = barsCache;
    const sec = (B && B.length > 1 && B[1].time > B[0].time) ? B[1].time - B[0].time : 900;
    return (Math.round(z.bars * sec / 360) / 10) + 'ชม.';
  }

  function mount() {
    const m = $('indMenu');
    if (!m || m.hidden || $('swBox')) return;
    const el = document.createElement('div');
    el.id = 'swBox';
    el.className = 'gsbox';
    el.innerHTML =
      '<div class="row"><button data-swbtn class="gsb' + (on ? ' on' : '') + '">' +
      '<i style="background:' + PINK + '"></i>กรอบไซด์เวย์ (เส้นเหลือง)</button></div>' +
      '<div class="row ps"><label>กรอบสูงไม่เกิน <input data-swk type="number" inputmode="decimal" min="1.2" max="6" step="0.1" value="' + kAtr + '" style="width:64px"> × ATR</label>' +
      '<label>ต่อเนื่อง <input data-swh type="number" inputmode="numeric" min="1" max="48" step="1" value="' + minH + '" style="width:64px"> ชม.</label></div>' +
      '<div class="gsinfo" id="swInfo">กรอบไซด์เวย์: ช่วงที่ราคาแกว่งในกรอบแคบต่อเนื่องกัน แล้วมีแรงแตะกรอบทั้งสองข้าง<br>' +
      'ค่าเริ่มต้น 2.2 × ATR(14) · 6 ชม. = 24 แท่งบน M15 · TF สูงพื้น 12 แท่ง · TF ต่ำ (M1) ไม่เกิน 120 แท่ง<br>' +
      'กรอบที่เจอจะถูกจำไว้ในเครื่อง — เปิดแอปใหม่ขึ้นทันที ไม่ต้องรอคำนวณ<br>' +
      'วาดอย่างเดียว ไม่มีสัญญาณ ไม่แจ้งเตือน</div>';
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
      save(); sig = ''; zones = []; $('swBox')?.remove(); mount(); invalidate();
    });
    mount();
  }

  loadZones(O.tf || '');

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
  root.OISideways = {
    compute,
    get zones() { return zones; },
    get enabled() { return on; },
    get store() { return store; },
    clearSaved() { store = {}; try { localStorage.removeItem(ZKEY); } catch (e) {} zones = []; invalidate(); }
  };
})(typeof window === 'undefined' ? globalThis : window);
