// V4.9.177: ชุดทดสอบ Momentum Arrow (momentum-arrow.js) — node ล้วน ไม่ต้องมีเบราว์เซอร์
// ตรวจ: bucket 5 สถานะ + ขอบ ±0.10/±0.25 · debounce 2 แท่งปิด · แท่งไม่ครบ 21 · ATR = 0 ไม่ปล่อย NaN
const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict');
const code = fs.readFileSync(__dirname + '/../momentum-arrow.js', 'utf8');

// โหลดแบบ headless: ไม่มี window.OI → โมดูลคืนเฉพาะสูตร ไม่แตะกราฟ/DOM
const win = {};
vm.runInContext(code, vm.createContext({
  window: win,
  document: { getElementById: () => null, hidden: false, createElement: () => ({ style: {}, append() {}, remove() {} }) },
  localStorage: { getItem: () => null, setItem() {} },
  MutationObserver: class { observe() {} },
  setInterval: () => 0,
  console
}));
const M = win.OI_momentumArrow;
assert(M && typeof M.compute === 'function', 'โมดูลต้องเปิด window.OI_momentumArrow ให้เทสได้');

const cases = [];
const check = (name, fn) => { fn(); cases.push(name); };
// แท่งปิดสังเคราะห์: close ตามลำดับ, high/low ห่างกัน range (ค่าเริ่มต้น 0.5)
const mk = (closes, range = 0.5) => closes.map((c, i) => ({ time: 1000 + i * 60, open: c, close: c, high: c + range / 2, low: c - range / 2 }));
const ramp = (n, step, base = 100) => Array.from({ length: n }, (_, i) => base + i * step);
const finiteAll = res => assert(res.points.every(p => Number.isFinite(p.value) && Number.isFinite(p.close)), 'ห้ามมี NaN ในจุดที่วาด');

// 1) ราคานิ่ง → ทรงตัว (เหลือง) ไม่มี NaN
check('flat → ทรงตัว (flat) ไม่มี NaN', () => {
  const r = M.compute(mk(Array(40).fill(100)));
  assert.equal(r.ready, true);
  assert.equal(r.raw, 'flat'); assert.equal(r.state, 'flat');
  assert.equal(r.value, 0); finiteAll(r);
  assert.equal(M.STATES[r.state].color, '#f2d24b');
});

// 2) ขาขึ้นชัด → เขียว ↑ (ขอบ +0.25 พอดี → bucket แรง)
check('ขาขึ้นชัด (+0.25 พอดี) → up2 เขียว #20ca88', () => {
  const r = M.compute(mk(ramp(40, 0.125))); // slope 0.125/แท่ง ÷ ATR 0.5 = 0.25
  assert.equal(r.ready, true);
  assert.equal(r.value, 0.25);
  assert.equal(r.raw, 'up2'); assert.equal(r.state, 'up2');
  assert.equal(M.STATES[r.state].color, '#20ca88');
  assert.equal(M.STATES[r.state].arrow, '↑');
  finiteAll(r);
});

// 3) ขาลงชัด → แดง ↓ (ขอบ −0.25 พอดี)
check('ขาลงชัด (−0.25 พอดี) → down2 แดง #ef5350', () => {
  const r = M.compute(mk(ramp(40, -0.125)));
  assert.equal(r.value, -0.25);
  assert.equal(r.raw, 'down2'); assert.equal(r.state, 'down2');
  assert.equal(M.STATES[r.state].color, '#ef5350');
  assert.equal(M.STATES[r.state].arrow, '↓');
  finiteAll(r);
});

// 4) เฉียงขึ้น / เฉียงลง
check('เฉียงขึ้น (+0.125) → up1 เขียวเหลือง #8bc34a', () => {
  const r = M.compute(mk(ramp(40, 0.0625))); // 0.0625 ÷ 0.5 = 0.125
  assert.equal(r.value, 0.125);
  assert.equal(r.state, 'up1');
  assert.equal(M.STATES[r.state].color, '#8bc34a');
  assert.equal(M.STATES[r.state].arrow, '↗');
});
check('เฉียงลง (−0.125) → down1 ส้มอ่อน #ffb98a', () => {
  const r = M.compute(mk(ramp(40, -0.0625)));
  assert.equal(r.value, -0.125);
  assert.equal(r.state, 'down1');
  assert.equal(M.STATES[r.state].color, '#ffb98a');
  assert.equal(M.STATES[r.state].arrow, '↘');
});

// 5) ขอบbucket: ±0.10 และ ±0.25 (ขอบซ้ำให้ฝั่งแรงตัดสิน) + ค่าที่ไม่ใช่ตัวเลข
check('ขอบ ±0.10 / ±0.25 และค่าไม่ใช่ตัวเลข', () => {
  assert.equal(M.bucket(0.25), 'up2');
  assert.equal(M.bucket(0.2501), 'up2');
  assert.equal(M.bucket(0.2499), 'up1');
  assert.equal(M.bucket(0.10), 'up1');
  assert.equal(M.bucket(0.1001), 'up1');
  assert.equal(M.bucket(0.0999), 'flat');
  assert.equal(M.bucket(0), 'flat');
  assert.equal(M.bucket(-0.0999), 'flat');
  assert.equal(M.bucket(-0.10), 'down1');   // −0.10 → เฉียงลง (ไม่ใช่ทรงตัว)
  assert.equal(M.bucket(-0.1001), 'down1');
  assert.equal(M.bucket(-0.2499), 'down1');
  assert.equal(M.bucket(-0.25), 'down2');   // −0.25 → ลงแรง
  assert.equal(M.bucket(-10), 'down2');
  assert.equal(M.bucket(NaN), null, 'NaN ต้องไม่มีสถานะ ไม่ใช่ทรงตัว');
  assert.equal(M.bucket(Infinity), null);
});

// 6) debounce: สไปค์แท่งเดียวไม่พลิกสถานะ · ค้าง 2 แท่งจึงพลิก
check('สไปค์แรงแท่งเดียวไม่พลิกลูกศร (debounce)', () => {
  const b = mk(ramp(45, 0.25));            // ขาขึ้นชัด — แท่งก่อนสไปค์ state = up2
  b[44].low = b[44].close - 20;            // แท่งปิดล่าสุดมีไส้ลึก → ATR พุ่ง → bucket ร่วง
  const r = M.compute(b);
  const prev = r.points.at(-2).state;
  assert.equal(prev, 'up2');
  assert.equal(r.points.at(-1).raw !== prev, true, 'แท่งสไปค์ต้องทำให้ bucket ดิบเปลี่ยนจริง');
  assert.equal(r.points.at(-1).state, prev, 'แท่งเดียวต้องไม่พลิกสถานะ');
  assert.equal(r.state, prev);

  // ไส้ลึกทำให้ ATR พุ่งค้างหลายแท่ง (ผลจริง ไม่ใช่บั๊ก) — ส่วน "ค้าง 2 แท่งจึงสลับ" ตรวจในเคสถัดไป
});
check('bucket ใหม่ค้าง 2 แท่งปิดจึงสลับ + สถานะตรงกับกติกาทั้งชุด', () => {
  const b = mk(Array.from({ length: 60 }, (_, i) => (i < 25 ? 100 : 100 - (i - 24) * 0.25)));
  const r = M.compute(b);
  // replay กติกาอิสระจาก bucket ดิบ: ใหม่ต้องค้าง CONFIRM แท่งติดกัน
  let st = null, key = null, cnt = 0;
  for (const p of r.points) {
    if (st === null) { st = p.raw; key = null; cnt = 0; }
    else if (p.raw === st) { cnt = 0; key = null; }
    else { if (p.raw === key) cnt++; else { key = p.raw; cnt = 1; } if (cnt >= 2) { st = p.raw; cnt = 0; key = null; } }
    assert.equal(p.state, st, 'สถานะที่แท่งเวลา ' + p.time);
  }
  const flips = [];
  for (let i = 1; i < r.points.length; i++) if (r.points[i].state !== r.points[i - 1].state) flips.push(i);
  assert.ok(flips.length > 0, 'ชุดนี้ต้องมีการสลับสถานะให้ตรวจ');
  for (const i of flips) {
    assert.equal(r.points[i].raw, r.points[i].state, 'สลับได้เฉพาะแท่งที่ bucket ดิบตรงกับสถานะใหม่');
    assert.equal(r.points[i - 1].raw, r.points[i].state, 'แท่งก่อนหน้าต้องเป็น bucket ใหม่เดียวกัน (ค้าง 2 แท่ง)');
  }
});

// 7) แท่งปิดไม่ครบ 21 → ไม่มีสถานะ
check('ซีรีส์ < 21 แท่ง → ไม่มีสถานะ (ไม่วาด)', () => {
  for (const n of [0, 1, 14, 20]) {
    const r = M.compute(mk(ramp(n, 0.125)));
    assert.equal(r.ready, false); assert.equal(r.state, null); assert.equal(r.value, null);
    assert.equal(r.points.length, 0);
  }
  const ok = M.compute(mk(ramp(21, 0.125))); // 21 แท่งปิด = เริ่มมีสถานะ
  assert.equal(ok.ready, true);
  assert.equal(ok.points.length, 1);
  assert.equal(ok.points[0].time, 1000 + 20 * 60);
  assert.equal(M.compute(undefined).ready, false);
});

// 8) ราคาคงที่สนิท (ATR = 0) → ทรงตัว ไม่มี NaN/Infinity
check('ราคาคงที่ (ATR = 0) → ทรงตัว ไม่มี NaN', () => {
  const r = M.compute(mk(Array(30).fill(2000), 0));
  assert.equal(r.ready, true);
  assert.equal(r.state, 'flat');
  assert.equal(r.value, 0);
  assert(r.points.every(p => Number.isFinite(p.value)), 'ATR = 0 ต้องไม่ปล่อย Infinity/NaN');
  assert.equal(M.STATES[r.state].color, '#f2d24b');
});

// 9) ATR หาค่าไม่ได้ (high/low ไม่ใช่ตัวเลข) → ไม่มีสถานะ
check('ATR หาค่าไม่ได้ → ไม่มีสถานะ', () => {
  const b = mk(ramp(40, 0.125));
  for (const x of b) { x.high = NaN; x.low = NaN; }
  const r = M.compute(b);
  assert.equal(r.ready, false); assert.equal(r.state, null);
});

// 10) ความชันใช้เฉพาะ 20 แท่งล่าสุด (แท่งที่หลุดหน้าต่างไปแล้วไม่เปลี่ยนค่า)
check('ใช้เฉพาะ 20 แท่งล่าสุดของหน้าต่าง', () => {
  const closes = ramp(40, 0.125), i = closes.length - 1;
  const a = M.slopeAt(closes, i);
  assert(Math.abs(a - 0.125) < 1e-12, 'ราคาไต่ 0.125/แท่ง ต้องได้ slope 0.125');
  const outside = closes.slice(); outside[i - 20] -= 5; // แท่งที่ 21 นับจากท้าย = หลุดหน้าต่าง
  assert(Math.abs(M.slopeAt(outside, i) - a) < 1e-12, 'แท่งนอกหน้าต่าง 20 ต้องไม่เปลี่ยนความชัน');
  const inside = closes.slice(); inside[i - 19] -= 5; // แท่งแรกในหน้าต่าง
  assert(Math.abs(M.slopeAt(inside, i) - a) > 1e-6, 'แท่งในหน้าต่างต้องมีผล');
});

// ---------- ต่อกับกราฟ/เมนูจริงแบบ headless (แท่ง → marker → ป้าย → เมนู → localStorage) ----------
function runtime(series, opts = {}) {
  const store = opts.store || new Map(), handlers = {}, made = [];
  const menu = { hidden: false, box: null, addEventListener(k, f) { handlers[k] = f; }, querySelector: () => null, prepend(d) { menu.box = d; } };
  const chart = { data: null, marks: null, series: 0 };
  const O = {
    tf: opts.tf || '15m', displayedTF: opts.tf || '15m', psfx: '_t', adj: 0,
    chartBars: () => series, rawBars: series.map(b => [b.time, b.open, b.high, b.low, b.close, 0]),
    chart: { addLineSeries: () => { chart.series++; return { setData: d => { chart.data = d; }, setMarkers: m => { chart.marks = m; } }; } },
  };
  const win = { OI: O, OI_NEWDEV: opts.newdev !== false };
  const document = {
    hidden: false,
    getElementById: id => id === 'indMenu' ? menu : undefined,
    createElement: () => { const el = { style: {}, textContent: '', children: [], append() {}, remove() {}, replaceChildren(...c) { el.children = c; } }; made.push(el); return el; },
    body: { append() {} },
    addEventListener() {},
  };
  vm.runInContext(code, vm.createContext({
    window: win, document, localStorage: { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v) },
    MutationObserver: class { observe() {} }, setInterval: () => 0, setTimeout: () => {}, console,
  }));
  const badge = () => made.find(e => String(e.style.cssText || '').includes('position:absolute'));
  return { api: win.OI_momentumArrow, chart, menu, handlers, store, O, badge };
}

// 11) วาดบนกราฟ: marker ลูกศรสีตามสถานะใต้แท่งปิด + ป้ายบอกค่า ATR/แท่ง
check('วาด marker + ป้ายสถานะบนกราฟ', () => {
  const bars = mk(ramp(60, -0.0625)); // ไหลลง 0.0625 ÷ ATR 0.5 = −0.125 → เฉียงลง
  const g = runtime(bars);
  g.api.cfg.on = true;
  g.api.refresh();
  assert.equal(g.chart.series, 1, 'ใช้เส้นของตัวเอง 1 เส้น');
  assert.ok(g.chart.marks.length > 0 && g.chart.marks.length <= g.api.constants.LOOKBACK);
  assert.equal(g.chart.data.length, g.chart.marks.length);
  assert(g.chart.data.every(d => Number.isFinite(d.value) && d.value > 0), 'marker ต้องเกาะราคาจริงของแท่ง');
  assert(g.chart.marks.every(m => m.position === 'belowBar' && m.color === '#ffb98a' && m.text === '↘'));
  assert.equal(g.chart.marks.at(-1).time, bars.at(-2).time, 'ลูกศรล่าสุด = แท่งปิดล่าสุด (ไม่ใช่แท่งที่กำลังก่อตัว)');

  const b = g.badge();
  assert.equal(b.style.display, 'flex');
  assert.equal(b.children[0].textContent, '↘');
  assert.equal(b.children[1].textContent, 'เฉียงลง');
  assert.equal(b.children[2].textContent, '-0.125 ATR/แท่ง');
  // สลับ TF (ชุดแท่งใหม่) → คำนวณใหม่ทั้งชุด debounce เริ่มนับใหม่
  const down = mk(ramp(60, -0.125));
  g.O.tf = '1h'; g.O.displayedTF = '1h'; g.O.chartBars = () => down; g.O.rawBars = down.map(x => [x.time, x.open, x.high, x.low, x.close, 0]);
  g.api.refresh();
  assert(g.chart.marks.every(m => m.color === '#ef5350' && m.text === '↓'), 'สลับ TF ต้องคำนวณใหม่ทั้งชุด');
  assert.equal(g.badge().children[1].textContent, 'ลงแรง');
});

// 12) ข้อมูลยังไม่พอ → ไม่วาดลูกศร แสดง —
check('แท่งไม่ครบ 21 → ไม่วาด และขึ้น —', () => {
  const g = runtime(mk(ramp(12, 0.125)));
  g.api.cfg.on = true;
  g.api.refresh();
  assert.equal(g.chart.marks.length, 0, 'ยังไม่ต้องมี marker');
  assert.equal(g.badge().textContent.includes('—'), true, 'ป้ายต้องขึ้น —');
});

// 13) ปิด/เปิดจากเมนูอินดี้เดิม + จำค่าต่อเครื่อง + เครื่องใหม่ปิดเป็นค่าเริ่ม
check('เมนูอินดี้ + จำค่า + OI_NEWDEV', () => {
  const store = new Map();
  const g = runtime(mk(ramp(40, 0.125)), { store });
  assert.equal(g.api.cfg.on, false, 'เครื่องใหม่ (OI_NEWDEV) ต้องปิดเป็นค่าเริ่มต้น');
  assert(g.menu.box && String(g.menu.box.innerHTML).includes('Momentum Arrow'), 'ต้องมีแถวในเมนูอินดี้');
  g.handlers.click({ target: { closest: sel => sel === '[data-ma]' ? {} : null } }); // แตะ = เปิด
  assert.equal(g.api.cfg.on, true);
  assert.equal(JSON.parse(store.get('oi_momarrow_t')).on, true, 'จำค่าเปิดไว้ในเครื่อง');
  assert.ok(g.chart.marks.length > 0, 'เปิดแล้วต้องวาด');
  g.handlers.click({ target: { closest: sel => sel === '[data-ma]' ? {} : null } }); // แตะอีก = ปิด
  assert.equal(g.api.cfg.on, false);
  assert.equal(g.chart.marks.length, 0, 'ปิดแล้วต้องล้าง marker');
  assert.equal(g.badge().style.display, 'none');
  const again = runtime(mk(ramp(40, 0.125)), { store: new Map(store) });
  assert.equal(again.api.cfg.on, false, 'เปิดแอปใหม่ต้องได้ค่าที่จำไว้');
  const old = runtime(mk(ramp(40, 0.125)), { store: new Map([['oi_momarrow_t', '{"on":true}']]), newdev: false });
  assert.equal(old.api.cfg.on, true, 'เครื่องเดิมที่เคยเปิดไว้ต้องจำค่าเปิด');
});

console.log('momentum-arrow: ' + cases.length + ' เคสผ่าน');
for (const c of cases) console.log('  ✓ ' + c);
