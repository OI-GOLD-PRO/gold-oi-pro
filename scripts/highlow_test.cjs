// V4.9.188 — ชุดทดสอบอินดิ้ "Swing High/Low โครงสร้างตลาด · 1 สัปดาห์" (highlow.js) — node ล้วน ไม่ต้องมีเบราว์เซอร์
// ตรวจ: pivot ยืนยันแล้วเท่านั้น · โครงสร้าง HH/HL/LH/LL · หน้าต่าง 7 วันตามเวลาแท่งจริง · ตัวกันรก
//       ไม่มีเส้นทั้งในซอร์สและบน canvas · AI id-only (ราคาจากโค้ด) · ทางเซิร์ฟเวอร์ ai_hl + fallback เดิม
const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict');
const here = __dirname;
const code = fs.readFileSync(here + '/../highlow.js', 'utf8');

// ---------- แท่งสังเคราะห์: ฐานเรียบ 4190–4200 + spike 6 จุด (pivot 2/2 ชัดเจน) ----------
const T0 = 86400 * 20834 + 5 * 3600;
const bar = (time, high, low, close) => ({ time, open: close, high, low, close });
const ZIG = [];
for (let i = 0; i < 29; i++) ZIG.push(bar(T0 + i * 900, 4200.5, 4200, 4200.25));
ZIG[3].high = 4210; ZIG[3].close = 4210;   // H
ZIG[7].low = 4190; ZIG[7].close = 4190;    // L
ZIG[11].high = 4225; ZIG[11].close = 4225; // HH
ZIG[15].low = 4194; ZIG[15].close = 4194;  // HL
ZIG[19].high = 4205; ZIG[19].close = 4205; // LH
ZIG[23].low = 4180; ZIG[23].close = 4180;  // LL
// แท่งสุดท้าย (28) เป็นแท่งก่อตัว — ไม่มีแท่งขวาครบ จึงต้องไม่เป็น swing

// ---------- หน้าต่าง 7 วัน: แท่ง 15m 700 แท่ง + spike เก่า/ใหม่ ----------
const WIN = [];
for (let i = 0; i < 700; i++) WIN.push(bar(T0 + i * 900, 4210, 4200, 4205));
WIN[10].high = 4300; WIN[10].close = 4300; // เก่า 7.38 วัน — ต้องถูกตัด
WIN[12].low = 4100; WIN[12].close = 4100;  // เก่า — ต้องถูกตัด
WIN[690].high = 4230; WIN[690].close = 4230; // ในหน้าต่าง
WIN[695].low = 4180; WIN[695].close = 4180;  // ในหน้าต่าง

// ---------- โหลดแบบ headless ----------
const g = {};
vm.runInContext(code, vm.createContext({
  window: g, document: { getElementById: () => null, hidden: false, createElement: () => ({ style: {}, append() {}, remove() {} }) },
  localStorage: { getItem: () => null, setItem() {} }, MutationObserver: class { observe() {} },
  setInterval: () => 0, setTimeout: () => 0, clearTimeout() {}, AbortController: class { abort() {} }, console
}));
const M = g.OI_highlow;
assert(M && typeof M.compute === 'function', 'ต้องเปิด OI_highlow.compute ให้เทสได้');

const cases = [];
const check = (name, fn) => cases.push({ name, fn });

// 1) normalize
check('normalize: เรียงเวลา · ยุบเวลาซ้ำ (ค่าหลังชนะ) · ทิ้งแท่งเสีย', () => {
  const dirty = [ZIG[3], bar(T0, NaN, 4190, 4200), { time: 'x', high: 1, low: 0 }, ZIG[0], ZIG[0]];
  const norm = M.normalize(dirty);
  assert.equal(norm.length, 2, 'แท่งเสียถูกทิ้ง แท่งซ้ำถูกยุบ');
  assert.equal(JSON.stringify(norm.map(b => b.time)), JSON.stringify([ZIG[0].time, ZIG[3].time]), 'เรียงเก่า → ใหม่');
  assert.equal(M.compute([bar(T0, 4205, 4198, 4200), bar(T0, 4299, 4100, 4200)]).bars, 1, 'ยุบเหลือแท่งเดียว');
});

// 2) pivot ยืนยันแล้วเท่านั้น
check('swing ยืนยันแล้วเท่านั้น: pivot 2/2 · แท่งก่อตัว/ปลายไม่นับ · high เท่ากันไม่นับ', () => {
  assert.equal(M.swingsOf(ZIG.slice(0, -1)).length, 6, '6 pivots ยืนยันครบ');
  const spike = ZIG.concat([bar(ZIG[ZIG.length - 1].time + 900, 4300, 4290, 4295)]);
  assert.equal(M.compute(spike).swings.some(s => s.price === 4300), false, 'แท่งปลายยังไม่มีแท่งขวาครบ = ไม่ใช่ swing');
  assert.equal(M.swingsOf(ZIG.slice(0, -1)).map(s => s.time).join(), M.swingsOf(spike.slice(0, -1)).map(s => s.time).join(), 'แท่งใหม่ไม่เปลี่ยน pivot เดิม');
  const flat = [bar(T0, 4200, 4190, 4195), bar(T0 + 900, 4210, 4192, 4200), bar(T0 + 1800, 4210, 4191, 4205),
    bar(T0 + 2700, 4202, 4193, 4198), bar(T0 + 3600, 4201, 4194, 4196)];
  assert.equal(M.swingsOf(flat).some(s => s.kind === 'H'), false, '4210 สองแท่งติดกัน = ไม่ใช่ swing high');
  assert.equal(M.swingsOf(ZIG.slice(0, 4)).length, 0, '4 แท่ง (< 2*2+1) ไม่มี swing');
});

// 3) โครงสร้างตลาด
check('โครงสร้างตลาด: HH/HL/LH/LL ถูกคู่ (เทียบ swing ชนิดเดียวกันก่อนหน้า) · ตัวแรก = H/L', () => {
  const labeled = M.structureOf(M.swingsOf(ZIG.slice(0, -1)));
  assert.equal(JSON.stringify(labeled.map(s => [s.kind, s.struct, s.price])), JSON.stringify([
    ['H', 'H', 4210], ['L', 'L', 4190], ['H', 'HH', 4225], ['L', 'HL', 4194], ['H', 'LH', 4205], ['L', 'LL', 4180]
  ]), 'H4210→4225 = HH · L4190→4194 = HL · H4225→4205 = LH · L4194→4180 = LL');
  const input = [{ time: 1, price: 100, kind: 'L' }, { time: 2, price: 90, kind: 'H' }];
  const out = M.structureOf(input);
  assert.equal(JSON.stringify(out.map(s => s.struct)), JSON.stringify(['L', 'H']), 'ตัวแรกของชนิด = H/L');
  assert.equal('struct' in input[0], false, 'ไม่แก้ object เดิม');
  // เท่ากัน: high เท่าเดิม = LH · low เท่าเดิม = HL (ไม่ใช่ HH/LL)
  const tie = M.structureOf([{ time: 1, price: 100, kind: 'H' }, { time: 2, price: 100, kind: 'H' },
    { time: 3, price: 50, kind: 'L' }, { time: 4, price: 50, kind: 'L' }]);
  assert.equal(JSON.stringify(tie.map(s => s.struct)), JSON.stringify(['H', 'LH', 'L', 'HL']));
});

// 4) หน้าต่าง 7 วัน
check('หน้าต่าง 7 วัน: จาก lastBar.time ไม่ใช่ "ตอนนี้" · จุดเก่าถูกตัด · จุดใหม่สุดอยู่', () => {
  const r = M.compute(WIN);
  const lastTime = WIN[WIN.length - 1].time;
  assert.equal(r.lastTime, lastTime);
  assert.equal(r.windowFrom, lastTime - 604800);
  assert.equal(M.windowFrom(lastTime), lastTime - M.constants.WEEK);
  const all = M.structureOf(M.swingsOf(WIN.slice(0, -1)));
  assert.equal(all.length, 4, 'pivot ยืนยันทั้งหมด 4 จุด (เก่า 2 ใหม่ 2)');
  assert.equal(r.all, 4);
  assert.equal(JSON.stringify(r.levels.map(l => l.price).sort((a, b) => a - b)), JSON.stringify([4180, 4230]), 'เหลือเฉพาะจุดในหน้าต่าง');
  assert.equal(r.levels.find(l => l.price === 4230).struct, 'LH', 'high ใหม่ 4230 เทียบ high เก่า 4300 = LH');
  assert.equal(r.levels.find(l => l.price === 4180).struct, 'HL', 'low ใหม่ 4180 เทียบ low เก่า 4100 = HL');
  assert.equal(r.swings.every(s => s.time >= r.windowFrom), true);
  const r2 = M.compute(WIN);
  assert.equal(r2.windowFrom, r.windowFrom, 'ตลาดปิดกี่วันก็ยึดแท่งล่าสุด');
});

// 5) ขอบหน้าต่าง: จุดที่เวลา = lastTime − WEEK ต้องอยู่ · เก่ากว่านั้น 1 วินาทีตัด
check('ขอบหน้าต่าง: swing ที่เวลา lastTime−604800 อยู่ · เก่ากว่า 1 วินาทีตัด', () => {
  const last = 2_000_000_000;
  const swings = [
    { time: last - 604801, price: 90, kind: 'L', struct: 'L' },
    { time: last - 604800, price: 100, kind: 'H', struct: 'H' },
    { time: last - 60, price: 95, kind: 'L', struct: 'LL' }
  ];
  const kept = M.weekOf(swings, last, 0.5);
  assert.equal(kept.some(s => s.price === 90), false, 'เก่ากว่า 7 วัน = ตัด');
  assert.equal(kept.some(s => s.price === 100), true, 'ขอบพอดี = อยู่');
  assert.equal(kept.some(s => s.price === 95), true);
});

// 6) ตัวกันรก
check('กันรก: ใหม่สุดได้สิทธิ์ · จุดราคาใกล้ถูกตัด · gap 0/NaN เก็บหมด · คืนเรียงเก่า→ใหม่', () => {
  const s = [{ time: 1, price: 100 }, { time: 2, price: 105 }, { time: 3, price: 118 }, { time: 4, price: 112 }];
  assert.equal(JSON.stringify(M.thinSwings(s, 10).map(x => x.price)), JSON.stringify([100, 112]), '118/105 ใกล้ 112 ถูกตัด ใหม่สุดชนะ');
  assert.equal(M.thinSwings(s, 0).length, 4, 'gap 0 = เก็บทั้งหมด');
  assert.equal(M.thinSwings(s, NaN).length, 4, 'gap ไม่ใช่ตัวเลข = เก็บทั้งหมด');
  assert.equal(M.thinSwings([], 10).length, 0);
  const capped = M.weekOf([{ time: 1, price: 550, kind: 'H' }, { time: 2, price: 501, kind: 'H' }, { time: 3, price: 503, kind: 'H' },
    { time: 4, price: 505, kind: 'H' }, { time: 5, price: 507, kind: 'H' }, { time: 6, price: 509, kind: 'H' },
    { time: 7, price: 511, kind: 'H' }], 10, 0.01);
  assert.ok(capped.length <= M.constants.MAX_PER_SIDE, 'ไม่เกิน 5 จุด/ฝั่ง');
  assert.equal(capped.some(s => s.price === 550), true, 'จุดสุดของสัปดาห์ต้องอยู่');
  assert.equal(capped.some(s => s.price === 511), true, 'จุดใหม่สุดต้องอยู่');
});

// 7) compute: จำนวน/รหัส/ราคา/แท็ก
check('compute: 6 swing · id ใหม่สุด = SH1/SL1 · ราคา/โครงสร้างตรง · touches ≥ 1', () => {
  const r = M.compute(ZIG);
  assert.equal(r.bars, 29);
  assert.equal(r.swings.length, 6);
  assert.equal(JSON.stringify(r.swings.map(s => s.id)), JSON.stringify(['SH3', 'SL3', 'SH2', 'SL2', 'SH1', 'SL1']), 'id นับจากใหม่สุดต่อฝั่ง');
  assert.equal(JSON.stringify(r.swings.map(s => s.struct)), JSON.stringify(['H', 'L', 'HH', 'HL', 'LH', 'LL']));
  assert.equal(r.levels.find(l => l.id === 'SH1').price, 4205);
  assert.equal(r.levels.find(l => l.id === 'SL1').price, 4180);
  assert.equal(r.levels.find(l => l.id === 'SH1').kind, 'SH');
  assert.match(r.levels.find(l => l.id === 'SH2').tag, /Swing High HH/);
  assert.equal(r.levels.every(l => Number.isFinite(l.dist) && l.touches >= 1), true, 'dist = last − price · touches นับแท่งจริง');
});

// 8) ไม่มีระดับเส้นวันในผลลัพธ์
check('ไม่มีเส้นในผลลัพธ์: levels มีแต่ swing · ไม่มี id DH/DL/PDH/PDL', () => {
  const r = M.compute(ZIG);
  assert.equal(r.levels.length, r.swings.length);
  assert.equal(r.levels.some(l => /^(DH|DL|PDH|PDL)/.test(l.id)), false);
  assert.equal(r.levels.every(l => ['SH', 'SL'].includes(l.kind)), true);
  assert.equal(r.ready, true);
});

// 9) ข้อมูลน้อย/เสีย
check('ข้อมูลน้อย/เสีย: 0 แท่ง = not ready · แท่งเดียวไม่ throw · NaN ถูกกรอง', () => {
  assert.equal(M.compute([]).ready, false);
  assert.equal(M.compute(undefined).ready, false);
  const one = M.compute([bar(T0, 4205, 4198, 4200)]);
  assert.equal(one.ready, true);
  assert.equal(one.swings.length, 0);
  assert.equal(one.atr, null);
  const dirty = M.compute([bar(T0, NaN, 4190, 4200), bar(T0 + 900, 4210, 4195, 4200), { time: 'x', high: 1, low: 0 }]);
  assert.equal(dirty.bars, 1);
});

// 10) touches นับเฉพาะ 7 วัน
check('touches นับเฉพาะแท่งในหน้าต่าง 7 วัน (แท่งเก่าแตะราคาเดิมไม่ถูกนับ)', () => {
  const old = [];
  for (let i = 0; i < 10; i++) old.push(bar(T0 - 9 * 86400 + i * 900, 4181, 4179, 4180));
  const r = M.compute(old.concat(ZIG));
  const lv = r.levels.find(l => l.price === 4180);
  assert.equal(lv.id, 'SL1');
  assert.equal(lv.touches, 1, 'นับเฉพาะแท่ง pivot (แท่งเก่า 10 แท่งอยู่นอกหน้าต่าง)');
});

// 11) ค่าคงที่
check('ค่าคงที่: K 2 · WEEK 7 วัน · MAX_PER_SIDE 5 · GAP_ATR 0.3 · AI_BARS 30 · ai_hl', () => {
  const c = M.constants;
  assert.equal(c.K, 2);
  assert.equal(c.WEEK, 7 * 86400);
  assert.equal(c.MAX_PER_SIDE, 5);
  assert.equal(c.GAP_ATR, 0.3);
  assert.equal(c.AI_BARS, 30);
  assert.equal(c.AI_SERVER, 'ai_hl');
  assert.equal(c.AI_ENDPOINT, 'https://api.deepseek.com/chat/completions');
  assert.equal(/ห้ามใส่ราคา/.test(c.AI_SYSTEM), true);
  assert.equal(/HH\/HL\/LH\/LL/.test(c.AI_SYSTEM), true);
  assert.equal(/ไม่มีการวาดเส้น/.test(c.AI_SYSTEM), true);
});

// 12) ATR
check('ATR(14): แท่งเรียบ range 10 = 10 · ข้อมูลไม่พอ = null', () => {
  const flat = [];
  for (let i = 0; i < 20; i++) flat.push(bar(T0 + i * 900, 4210, 4200, 4205));
  assert.equal(M.atrOf(flat), 10);
  assert.equal(M.atrOf([bar(T0, 4210, 4200, 4205)]), null);
});

// 13) id ไม่ชนกัน + ฝั่งละ ≤ 5
check('id ไม่ซ้ำ · ฝั่งละไม่เกิน 5 · ใหม่สุดต่อฝั่งเป็น 1', () => {
  const r = M.compute(WIN);
  const ids = r.swings.map(s => s.id);
  assert.equal(new Set(ids).size, ids.length);
  const h = r.swings.filter(s => s.kind === 'H'), l = r.swings.filter(s => s.kind === 'L');
  assert.ok(h.length <= 5 && l.length <= 5);
  assert.equal(h[h.length - 1].id, 'SH1');
  assert.equal(l[l.length - 1].id, 'SL1');
});

// ---------- AI: id-only · payload · เส้นทาง error ----------
// 14) validateAiAnswer
check('AI: id ผีถูกทิ้ง · ราคาที่ AI ใส่มาถูกเมิน · id ซ้ำถูกทิ้ง · rank เรียงใหม่ · ตัดตาม limit', () => {
  const r = M.compute(ZIG);
  const ids = r.levels.map(l => l.id);
  const answer = { ranking: [
    { id: ids[1], rank: 2, why: 'กันที่ 4999.99', price: 4999.99 },
    { id: 'GHOST', rank: 1, why: 'สร้างขึ้นเอง' },
    { id: ids[0], rank: 1, why: 'จุดใหม่สุด' },
    { id: ids[1], rank: 3, why: 'ซ้ำ' },
    { id: ids[2], rank: 3, why: 'รับ' }
  ] };
  const picks = M.validateAiAnswer(answer, r.levels, 3);
  assert.equal(JSON.stringify(picks.map(p => p.id)), JSON.stringify([ids[0], ids[1], ids[2]]), 'ทิ้ง GHOST/ตัวซ้ำ + เรียงตาม rank');
  assert.equal(JSON.stringify(picks.map(p => p.rank)), JSON.stringify([1, 2, 3]), 'rank ถูกลำดับใหม่ 1..n');
  assert.equal(picks[1].price, r.levels.find(l => l.id === ids[1]).price, 'ราคามาจากตารางโค้ด ไม่ใช่ 4999.99');
  assert.equal(M.validateAiAnswer(null, r.levels, 3).length, 0);
  assert.equal(M.validateAiAnswer({ ranking: 'x' }, r.levels, 3).length, 0);
  assert.equal(M.validateAiAnswer({ ranking: [{ id: 'NOPE' }] }, r.levels, 3).length, 0);
});

// 15) why/note
check('AI: why ตัด 160 ตัว · ไม่มี why = สตริงว่าง · note ถูกส่งกลับ', async () => {
  const levels = M.compute(ZIG).levels;
  const picks = M.validateAiAnswer({ ranking: [{ id: levels[0].id, rank: 1, why: 'x'.repeat(400) }] }, levels, 3);
  assert.equal(picks[0].why.length, 160);
  assert.equal(M.validateAiAnswer({ ranking: [{ id: levels[0].id }] }, levels, 3)[0].why, '');
  const res = await M.aiScan({ key: 'k', levels, fetchFn: async () => ({ ok: true, status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ranking: [{ id: levels[0].id, rank: 1 }], note: 'ok' }) } }] }) }) });
  assert.equal(res.ok, true);
  assert.equal(res.note, 'ok');
  assert.equal(res.shown, levels.length);
});

// 16) payload
check('payload: levels ตรงกับที่คำนวณ · ไม่มีคีย์ · bars ≤ 30 · มี tf/last/atr14/want', async () => {
  const r = M.compute(ZIG);
  let seen = null;
  await M.aiServerScan({ levels: r.levels, bars: ZIG, tf: '15m', last: r.last, atr: r.atr,
    serverFn: async (api, p) => { seen = p; return { ok: true, picks: [{ id: r.levels[0].id, rank: 1 }] }; } });
  const raw = JSON.stringify(seen);
  assert.equal(/sk-/.test(raw), false, 'ไม่มีคีย์ใน payload');
  assert.equal(JSON.stringify(seen.levels.map(l => l.id)), JSON.stringify(r.levels.map(l => l.id)));
  assert.equal(seen.levels.every(l => !/^(DH|DL|PDH|PDL)/.test(l.id)), true, 'ไม่มี id ระดับเส้นวัน');
  assert.equal(seen.levels.every(l => ['SH', 'SL'].includes(l.type)), true);
  assert.ok(seen.bars.length <= M.constants.AI_BARS);
  assert.equal(seen.tf, '15m');
  assert.equal(Number.isFinite(seen.last), true);
  assert.equal(seen.want, 3);
  assert.equal(seen.window_days, 7);
  assert.equal('key' in seen, false);
  const body = M.aiPayload({ levels: r.levels, bars: ZIG }, 3);
  const user = body.messages[1].content;
  const parsed = JSON.parse(user.slice(user.indexOf('{'), user.lastIndexOf('}') + 1));
  assert.equal(parsed.levels.length, r.levels.length);
  assert.equal(body.response_format.type, 'json_object');
});

// 17) aiScan errors
check('aiScan: ไม่มีคีย์ = ไม่ยิง · 401 auth · 500 http · ไม่ใช่ JSON badjson · คำตอบเสีย badanswer · id ผี nopick · เน็ต network', async () => {
  let calls = 0;
  assert.equal((await M.aiScan({ key: '', levels: M.compute(ZIG).levels, fetchFn: () => { calls++; } })).error, 'nokey');
  assert.equal(calls, 0, 'ไม่มีคีย์ = ห้ามยิง request');
  const levels = M.compute(ZIG).levels;
  const call = fn => M.aiScan({ key: 'k', levels, fetchFn: fn });
  assert.equal((await call(async () => ({ ok: false, status: 401 }))).error, 'auth');
  assert.equal((await call(async () => ({ ok: false, status: 500 }))).error, 'http');
  assert.equal((await call(async () => ({ ok: true, status: 200, text: async () => 'ไม่ใช่ json' }))).error, 'badjson');
  assert.equal((await call(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: 'nope' } }] }) }))).error, 'badanswer');
  const ghost = JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ranking: [{ id: 'GHOST', rank: 1 }] }) } }] });
  assert.equal((await call(async () => ({ ok: true, status: 200, text: async () => ghost }))).error, 'nopick');
  assert.equal((await call(async () => { throw new TypeError('Failed to fetch'); })).error, 'network');
  assert.equal((await M.aiScan({ key: 'k', levels: [], fetchFn: async () => ({}) })).error, 'nolevels');
});

// 18) aiServerScan
check('AI ผ่านเซิร์ฟเวอร์: เรียก api=ai_hl · สำเร็จ · ราคามาจากโค้ด', async () => {
  const r = M.compute(ZIG);
  let api = null;
  const res = await M.aiServerScan({ levels: r.levels, bars: ZIG, tf: '15m', last: r.last, atr: r.atr,
    serverFn: async (a) => { api = a; return { ok: true, picks: [{ id: 'SH2', rank: 1, why: 'HH' }] }; } });
  assert.equal(api, 'ai_hl');
  assert.equal(res.ok, true);
  assert.equal(res.via, 'server');
  assert.equal(res.picks[0].price, 4225, 'ราคาจากตารางโค้ด');
});

// 19) เซิร์ฟเวอร์ตอบข้อความปกติ = ไม่ fallback
check('เซิร์ฟเวอร์ตอบ "กำลังวิเคราะห์" = แสดงข้อความ ไม่ fallback (ไม่จ่ายซ้ำ)', async () => {
  const r = M.compute(ZIG);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, bars: ZIG, key: 'sk-test', serverFn: async () => ({ error: 'กำลังวิเคราะห์อยู่ — รอสักครู่' }),
    fetchFn: async () => { direct++; } });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'server');
  assert.match(res.message, /กำลังวิเคราะห์/);
  assert.equal(direct, 0);
});

// 20) bad api + คีย์สำรอง = fallback เดิม
check('bad api + คีย์สำรอง: fallback DeepSeek ตรง · serverError=noapi · ราคายังจากโค้ด', async () => {
  const r = M.compute(ZIG);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, bars: ZIG, key: 'sk-test', limit: 3,
    serverFn: async () => ({ error: 'bad api' }),
    fetchFn: async () => { direct++; return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ranking: [{ id: 'SL2', rank: 1 }] }) } }] }) }; } });
  assert.equal(res.ok, true);
  assert.equal(res.via, 'key');
  assert.equal(res.serverError, 'noapi');
  assert.equal(direct, 1);
  assert.equal(res.picks[0].price, 4194);
});

// 21) เซิร์ฟเวอร์สำเร็จ = ไม่ยิงตรง
check('เซิร์ฟเวอร์สำเร็จ = ไม่ยิง DeepSeek ตรงเลย', async () => {
  const r = M.compute(ZIG);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, bars: ZIG, key: 'sk-test',
    serverFn: async () => ({ ok: true, picks: [{ id: 'SH1', rank: 1 }] }),
    fetchFn: async () => { direct++; } });
  assert.equal(res.ok, true);
  assert.equal(res.via, 'server');
  assert.equal(direct, 0);
});

// 22) ซอร์ส: ห้ามมีเส้น/คีย์/ตรรกะวันเทรด
check('ซอร์ส: ไม่มี createPriceLine/priceLine/moveTo/lineTo/setLineDash · ไม่มี PDH/PDL/DH/DL · ไม่มี sessionOf · ไม่มีคีย์', () => {
  assert.equal(/createPriceLine|priceLine/.test(code), false, 'ห้ามสร้าง price line');
  assert.equal(/\bmoveTo\s*\(/.test(code), false, 'ห้าม moveTo');
  assert.equal(/\blineTo\s*\(/.test(code), false, 'ห้าม lineTo');
  assert.equal(/\bsetLineDash\s*\(/.test(code), false, 'ห้ามเส้นประ');
  assert.equal(/\bstroke\s*\(/.test(code), false, 'ห้าม stroke');
  assert.equal(/PDH|PDL/.test(code), false, 'ไม่มี PDH/PDL');
  assert.equal(/['"]DH['"]|['"]DL['"]/.test(code), false, 'ไม่มี DH/DL');
  assert.equal(/sessionOf/.test(code), false, 'ไม่มีตรรกะวันเทรด 05:00 แล้ว');
  assert.equal(/sk-[A-Za-z0-9]{16,}/.test(code), false, 'ไม่มีคีย์จริงในโค้ด');
});

// ---------- runtime ปลอม: กราฟ + เมนู ƒx + localStorage ----------
function mkCtx() {
  const calls = [], ops = { moveTo: 0, lineTo: 0, stroke: 0, arc: 0, setLineDash: 0, fillRect: 0 };
  const c = { calls, ops, strokeStyle: '', fillStyle: '', globalAlpha: 1, lineWidth: 1, font: '', textAlign: '', textBaseline: '',
    save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
    moveTo() { ops.moveTo++; }, lineTo() { ops.lineTo++; }, stroke() { ops.stroke++; }, arc() { ops.arc++; },
    fill() {}, fillRect() { ops.fillRect++; }, setLineDash() { ops.setLineDash++; },
    measureText: t => ({ width: String(t).length * 6 }),
    fillText(t, x, y) { calls.push({ t, x, y, c: c.fillStyle }); } };
  return c;
}
function runtime(bars, opts = {}) {
  const store = opts.store || new Map(), handlers = {}, registry = new Map();
  const width = opts.width || 900;
  const menu = { hidden: false, id: 'indMenu', addEventListener(k, f) { handlers[k] = f; }, querySelector: () => null,
    prepend(d) { menu.box = d; }, remove() {} };
  registry.set('indMenu', menu);
  const makeEl = () => {
    const el = { _id: '', style: {}, textContent: '', className: '', innerHTML: '', append() {}, setAttribute() {},
      remove() { registry.delete(el._id); } };
    Object.defineProperty(el, 'id', { get: () => el._id, set(v) { el._id = v; registry.set(v, el); } });
    return el;
  };
  const status = makeEl(); status.id = 'hlStatus';
  const picks = makeEl(); picks.id = 'hlPicks';
  const xOf = t => { const i = bars.findIndex(b => b.time === t); return i < 0 ? null : 20 + i * (width - 40) / (bars.length - 1); };
  const ts = { height: () => 30, width: () => width, timeToCoordinate: xOf };
  const px = p => 400 - (p - 4200) * 2;
  const O = { tf: '15m', displayedTF: '15m', psfx: '_t', adj: 0, tzShift: 7 * 3600, hooks: [],
    series: { priceToCoordinate: px }, markDirty() {}, chartBars: () => bars, chart: { timeScale: () => ts } };
  if (typeof opts.aiCall === 'function') O.aiCall = opts.aiCall;
  const win = { OI: O, OI_NEWDEV: opts.newdev !== false, fetch: opts.fetch || (() => { throw new Error('fetch ต้องไม่ถูกเรียก'); }) };
  const document = { hidden: false, getElementById: id => registry.get(id) || null, createElement: makeEl, addEventListener() {} };
  vm.runInContext(code, vm.createContext({ window: win, document,
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    MutationObserver: class { observe() {} }, setInterval: () => 0, setTimeout: (f, n) => setTimeout(f, n), clearTimeout: n => clearTimeout(n),
    AbortController: class { constructor() { this.signal = {}; } abort() {} }, console }));
  return { api: win.OI_highlow, O, menu, registry, handlers, store, win,
    click: hl => handlers.click({ target: { closest: sel => sel === '[data-hl]' ? { dataset: { hl } } : null } }),
    change: (hl, value) => handlers.change({ target: { closest: sel => sel === '[data-hl]' ? { dataset: { hl }, value } : null } }),
    draw: () => { const c = mkCtx(); for (const f of O.hooks) f(c, width, 600); return c; } };
}

// 23) เมนู ƒx
check('เมนู ƒx: "Swing High/Low โครงสร้างตลาด · 1 สัปดาห์" + AI สแกน · เครื่องใหม่ปิดเริ่มต้น · ไม่มี PDH/PDL', () => {
  const g = runtime(ZIG);
  assert.ok(g.menu.box);
  assert.match(g.menu.box.innerHTML, /Swing High\/Low โครงสร้างตลาด · 1 สัปดาห์/);
  assert.match(g.menu.box.innerHTML, /AI สแกน/);
  assert.equal(/PDH|PDL/.test(g.menu.box.innerHTML), false);
  assert.equal(JSON.parse(g.store.get('oi_hl_t') || '{"on":false}').on, false);
});

// 24) เปิด/ปิด + จำค่า
check('เปิดจากเมนู ƒx: hook 1 ตัว · จำค่าต่อเครื่อง (oi_hl + psfx)', () => {
  const store = new Map();
  const g = runtime(ZIG, { store });
  g.click('on');
  assert.equal(JSON.parse(store.get('oi_hl_t')).on, true);
  assert.equal(g.O.hooks.length, 1, 'hook เดียว ไม่ซ้ำ');
  g.click('on');
  assert.equal(JSON.parse(store.get('oi_hl_t')).on, false);
});

// 25) คีย์สำรอง
check('คีย์สำรองเก็บใน localStorage (oi_hl_key) · ล้างได้ · ช่องว่างไม่บันทึก', () => {
  const g = runtime(ZIG);
  g.change('key', 'sk-local-only-not-in-git');
  assert.equal(g.store.get('oi_hl_key'), 'sk-local-only-not-in-git');
  g.click('keyclear');
  assert.equal(g.store.has('oi_hl_key'), false);
  g.change('key', '   ');
  assert.equal(g.store.has('oi_hl_key'), false);
});

// 26) ไม่มีคีย์/เซิร์ฟเวอร์ = ไม่ยิง
check('กด AI สแกนตอนไม่มีคีย์และไม่มีเซิร์ฟเวอร์: แจ้ง ไม่ยิง request', async () => {
  let fetched = 0;
  const g = runtime(ZIG, { fetch: () => { fetched++; throw new Error('ห้ามเรียก'); } });
  g.click('on'); g.click('scan');
  await new Promise(r => setTimeout(r, 10));
  assert.match(g.registry.get('hlStatus').textContent, /ยังไม่ได้ตั้งคีย์/);
  assert.equal(fetched, 0);
});

// 27) วาดจอกว้าง — จุด/ป้าย มีราคา ไม่มีเส้น
check('overlay 900px: 6 ป้าย H/HH/LH/L/HL/LL พร้อมราคา · 6 จุด · ไม่มี moveTo/lineTo/stroke/priceLine', () => {
  const g = runtime(ZIG);
  g.click('on');
  const c = g.draw();
  const texts = c.calls.map(x => x.t);
  for (const t of ['H 4210.00', 'HH 4225.00', 'LH 4205.00', 'L 4190.00', 'HL 4194.00', 'LL 4180.00']) {
    assert.equal(texts.includes(t), true, 'ต้องมีป้าย ' + t + ' (ได้: ' + texts.join(' | ') + ')');
  }
  assert.equal(c.ops.arc, 6, 'จุด swing 6 จุด');
  assert.equal(c.ops.moveTo + c.ops.lineTo + c.ops.stroke + c.ops.setLineDash, 0, 'ไม่มีเส้นเลย');
  assert.equal(texts.some(t => /PDH|PDL/.test(t)), false);
});

// 28) วาดจอ 390px — ป้ายสั้น ไม่มีราคา ยังอ่านโครงสร้างได้
check('overlay 390px: ป้าย HH/HL/LH/LL (ไม่มีราคา) · ไม่มีเส้น', () => {
  const g = runtime(ZIG, { width: 390 });
  g.click('on');
  const c = g.draw();
  const texts = c.calls.map(x => x.t);
  for (const t of ['H', 'HH', 'LH', 'L', 'HL', 'LL']) assert.equal(texts.includes(t), true, 'ต้องมีป้าย ' + t + ' (ได้: ' + texts.join(' | ') + ')');
  assert.equal(texts.some(t => /\d\.\d\d/.test(t)), false, 'จอ 390px ไม่มีราคาต่อท้าย');
  assert.equal(c.ops.moveTo + c.ops.lineTo + c.ops.stroke, 0);
});

// 29) AI สแกนจริงผ่าน O.aiCall
check('runtime: AI สแกนเรียก O.aiCall(ai_hl) · จุดทอง + AI1 · ลิสต์เหตุผลใน ƒx · ไม่มีเส้น', async () => {
  const apis = [];
  const g = runtime(ZIG, { aiCall: async a => { apis.push(a); return { ok: true, picks: [{ id: 'SH2', rank: 1, why: 'HH สำคัญ' }] }; } });
  g.click('on'); g.click('scan');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(apis[0], 'ai_hl');
  assert.match(g.registry.get('hlStatus').textContent, /เซิร์ฟเวอร์/);
  assert.match(g.registry.get('hlPicks').textContent, /SH2 HH 4225\.00 — HH สำคัญ/);
  const c = g.draw();
  assert.equal(c.calls.some(x => x.t === 'AI1 HH 4225.00'), true, 'ป้าย AI1 เกาะจุด SH2');
  assert.equal(c.calls.some(x => x.t === 'AI1 HH 4225.00' && x.c === '#ffd23f'), true, 'จุดที่ AI เลือกเป็นสีทอง');
  assert.equal(c.ops.moveTo + c.ops.lineTo + c.ops.stroke, 0, 'AI ไม่วาดเส้น');
});

// 30) AI ตอบ id ผี = ไม่ไฮไลต์
check('runtime: AI ตอบ id ผี → ไม่ไฮไลต์ (nopick) · ไม่มีเส้น', async () => {
  const g = runtime(ZIG, { aiCall: async () => ({ ok: true, picks: [{ id: 'GHOST', rank: 1 }] }) });
  g.click('on'); g.click('scan');
  await new Promise(r => setTimeout(r, 20));
  assert.match(g.registry.get('hlStatus').textContent, /ไม่ได้เลือกจุดใด/);
  const c = g.draw();
  assert.equal(c.calls.some(x => /^AI\d/.test(x.t)), false);
  assert.equal(c.ops.moveTo + c.ops.lineTo + c.ops.stroke, 0);
});

// 31) เซิร์ฟเวอร์เก่า (bad api) + ไม่มีคีย์
check('runtime: bad api = ข้อความบอก Apps Script · ไม่ยิง fetch ตรง', async () => {
  let fetched = 0;
  const g = runtime(ZIG, { aiCall: async () => ({ error: 'bad api' }), fetch: () => { fetched++; throw new Error('ห้ามเรียก'); } });
  g.click('on'); g.click('scan');
  await new Promise(r => setTimeout(r, 20));
  assert.match(g.registry.get('hlStatus').textContent, /Apps Script/);
  assert.equal(fetched, 0);
});

// 32) เซิร์ฟเวอร์ตอบ busy = ไม่จ่ายซ้ำ
check('runtime: เซิร์ฟเวอร์ตอบ "กำลังวิเคราะห์" = แสดงข้อความ ไม่ยิง fetch ตรง', async () => {
  let fetched = 0;
  const g = runtime(ZIG, { aiCall: async () => ({ error: 'กำลังวิเคราะห์อยู่' }), fetch: () => { fetched++; throw new Error('ห้ามเรียก'); } });
  g.click('on'); g.click('scan');
  await new Promise(r => setTimeout(r, 20));
  assert.match(g.registry.get('hlStatus').textContent, /กำลังวิเคราะห์/);
  assert.equal(fetched, 0);
});

// 33) index.html
check('index.html: <script highlow.js?v=409188> · APP_VER ≥ 4.9.188', () => {
  const html = fs.readFileSync(here + '/../index.html', 'utf8');
  assert.match(html, /<script src="highlow\.js\?v=409188"><\/script>/);
  const ver = (html.match(/const APP_VER = '(\d+)\.(\d+)\.(\d+)'/) || []).slice(1).map(Number);
  assert.equal(ver.length, 3);
  assert.ok(ver[0] * 1e6 + ver[1] * 1e3 + ver[2] >= 4009188, 'APP_VER ต้อง ≥ 4.9.188');
});

// 34) สัญญาฝั่งเซิร์ฟเวอร์ไม่ต้องแก้
check('ai_dash.gs: ai_hl · แคช 120 วิ · finally ปลด busy · กรอง id ≤12 · ไม่คืนราคา', () => {
  const gs = fs.readFileSync(here + '/../scripts/ai_dash.gs', 'utf8');
  assert.equal(/'ai_hl'/.test(gs), true);
  assert.equal(/function aiHL_\(/.test(gs), true);
  assert.equal(/cache\.put\(ck, JSON\.stringify\(res\), 120\)/.test(gs), true);
  assert.equal(/finally\s*\{\s*cache\.remove\(ck \+ '_busy'\)/.test(gs), true);
  assert.equal(/\.slice\(0, 12\)/.test(gs), true, 'id ต้องสั้นกว่า 12 ตัวอักษร');
  assert.equal(/return \{ picks: picks\.slice\(0, want\)\.map\(\(p, i\) => \(\{ id: p\.id, rank: i \+ 1, why: p\.why \}\)\)/.test(gs), true);
});

(async () => {
  let failed = 0;
  for (const c of cases) {
    try { await c.fn(); console.log('  ✓ ' + c.name); }
    catch (e) { failed++; console.log('  ✗ ' + c.name + '\n      ' + (e && e.message)); }
  }
  console.log('highlow: ' + (cases.length - failed) + '/' + cases.length + ' เคสผ่าน');
  if (failed) process.exit(1);
})();
