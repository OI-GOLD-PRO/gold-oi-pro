// V4.9.187: ชุดทดสอบอินดี้ "Swing High/Low โครงสร้างตลาด · 1 สัปดาห์" (highlow.js) — node ล้วน ไม่ต้องมีเบราว์เซอร์
// ตรวจ: swing pivot 2/2 ยืนยันแล้วเท่านั้น · โครงสร้าง HH/HL/LH/LL จับคู่ถูกต้อง · หน้าต่าง 7 วันตัดจุดเก่า
//       กันรก (ระยะราคาขั้นต่ำ 0.3×ATR + cap 12 จุด) · ไม่มีเส้นเลย (ไม่ lineTo ไม่ createPriceLine)
//       AI เน้นจุดเท่านั้น (วงแหวน+ป้าย ไม่วาดเส้น) · id ผีถูกทิ้ง · payload ไม่มีคีย์ · ทางเซิร์ฟเวอร์ ai_hl
const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict');
const here = __dirname;
const code = fs.readFileSync(here + '/../highlow.js', 'utf8');

// ---------- แท่งสังเคราะห์ (bar.time = epoch + 7 ชม. แบบที่แอปใช้) ----------
const T0 = 86400 * 20834 + 5 * 3600;
const bar = (time, high, low, close) => ({ time, open: close, high, low, close });

// สร้างแท่งจาก pivot สลับ H/L ห่างกัน 3 แท่ง (แท่งคั่น 2 แท่ง) → pivot 2/2 ยืนยันแน่นอน
// ปิดท้ายด้วย 3 แท่งยืนยัน pivot สุดท้าย (2 แท่งขวาใน "แท่งปิด" + 1 แท่งก่อตัว)
function zig(pivots, t0, step = 900) {
  const raw = [];
  let t = t0;
  for (let i = 0; i < pivots.length; i++) {
    const [kind, price] = pivots[i];
    const next = pivots[i + 1];
    if (kind === 'H') raw.push([t, price, price - 6]);
    else raw.push([t, price + 6, price]);
    t += step;
    if (!next) {
      if (kind === 'H') raw.push([t, price - 3, price - 12], [t + step, price - 5, price - 12], [t + 2 * step, price - 4, price - 11]);
      else raw.push([t, price + 12, price + 3], [t + step, price + 12, price + 6], [t + 2 * step, price + 10, price + 8]);
      break;
    }
    const [, np] = next;
    if (kind === 'H') raw.push([t, price - 3, np + 6], [t + step, price - 5, np + 3]); // H → L
    else raw.push([t, np - 5, price + 3], [t + step, np - 3, price + 6]); // L → H
    t += 2 * step;
  }
  return raw.map(([time, high, low]) => bar(time, high, low, (high * 3 + low) / 4));
}

// งานหลัก: 6 pivots สลับ H/L ราคาชัดเจน — โครงสร้างครบ H, L, HH, HL, LH, LL
const ZIG_PIVOTS = [['H', 4230], ['L', 4190], ['H', 4240], ['L', 4200], ['H', 4225], ['L', 4180]];
const ZIG = zig(ZIG_PIVOTS, T0); // 19 แท่ง (pivot ล่าสุด L4180 ยืนยันแล้ว)
const NOW = T0 + 18 * 900 + 300;

// 18 pivots ครอบ ~9 วัน (step H4) — ใช้ทดสอบหน้าต่าง 7 วัน + cap
const WH = [4235, 4245, 4232, 4238, 4228, 4242, 4236, 4246, 4230];
const WL = [4190, 4200, 4180, 4195, 4185, 4202, 4178, 4198, 4188];
const WEEK_PIVOTS = [];
for (let i = 0; i < 18; i++) WEEK_PIVOTS.push(i % 2 === 0 ? ['H', WH[i / 2]] : ['L', WL[(i - 1) / 2]]);
const WEEK_BARS = zig(WEEK_PIVOTS, T0, 4 * 3600); // 54 แท่ง ≈ 9 วัน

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

// ---------- สูตรพื้นฐาน ----------
check('normalize: เรียงเวลา · ยุบเวลาซ้ำ (ค่าหลังชนะ) · ทิ้งแท่งเสีย', () => {
  const dirty = [ZIG[3], bar(T0, NaN, 4190, 4200), { time: 'x', high: 1, low: 0 }, ZIG[0], ZIG[0]];
  const norm = M.normalize(dirty);
  assert.equal(norm.length, 2, 'แท่งเสียถูกทิ้ง แท่งซ้ำถูกยุบ');
  assert.equal(JSON.stringify(norm.map(b => b.time)), JSON.stringify([ZIG[0].time, ZIG[3].time]), 'เรียงเก่า → ใหม่');
  assert.equal(M.compute([bar(T0, 4205, 4198, 4200), bar(T0, 4299, 4100, 4200)]).bars, 1, 'ยุบเหลือแท่งเดียว');
});

check('swing ยืนยันแล้วเท่านั้น: pivot 2/2 แท่งปิด · แท่งก่อตัว/ปลายไม่นับ · เสมอ/เท่ากันไม่นับ', () => {
  assert.equal(M.swingsOf(ZIG.slice(0, -1)).length, 6, '6 pivots ยืนยันครบ');
  const spike = ZIG.concat([bar(ZIG[ZIG.length - 1].time + 900, 4300, 4290, 4295)]);
  const before = M.swingsOf(ZIG.slice(0, -1)).map(s => s.time);
  const after = M.swingsOf(spike.slice(0, -1)).map(s => s.time);
  assert.equal(JSON.stringify(after), JSON.stringify(before), 'แท่งใหม่ไม่เปลี่ยน pivot เดิม');
  assert.equal(M.compute(spike).swings.some(s => s.price === 4300), false, 'แท่งปลายยังไม่มีแท่งขวาครบ = ไม่ใช่ swing');
  const flat = [bar(T0, 4200, 4190, 4195), bar(T0 + 900, 4210, 4192, 4200), bar(T0 + 1800, 4210, 4191, 4205),
    bar(T0 + 2700, 4202, 4193, 4198), bar(T0 + 3600, 4201, 4194, 4196)];
  assert.equal(M.swingsOf(flat).some(s => s.kind === 'H'), false, '4210 สองแท่งติดกัน = ไม่ใช่ swing high');
  assert.equal(M.swingsOf(ZIG.slice(0, 4)).length, 0, '4 แท่ง (< 2*2+1) ไม่มี swing');
});

check('โครงสร้างตลาด: HH/HL/LH/LL จับคู่ถูกต้อง (เทียบ swing ชนิดเดียวกันก่อนหน้า) · ตัวแรก = H/L', () => {
  const labeled = M.labelStructure(M.swingsOf(ZIG.slice(0, -1)));
  assert.equal(JSON.stringify(labeled.map(s => [s.kind, s.struct, s.price])), JSON.stringify([
    ['H', 'H', 4230], ['L', 'L', 4190], ['H', 'HH', 4240], ['L', 'HL', 4200], ['H', 'LH', 4225], ['L', 'LL', 4180]
  ]), 'H4230→H4240 = HH · L4190→L4200 = HL · H4240→H4225 = LH · L4200→L4180 = LL');
  // ตัวแรกของชนิดแม้ไม่มีก่อนหน้าก็ได้ H/L และไม่ mutate อินพุต
  const input = [{ time: 1, price: 100, kind: 'L' }, { time: 2, price: 90, kind: 'H' }];
  const out = M.labelStructure(input);
  assert.equal(JSON.stringify(out.map(s => s.struct)), JSON.stringify(['L', 'H']));
  assert.equal('struct' in input[0], false, 'ไม่แก้ object เดิม');
});

check('หน้าต่าง 7 วัน: ตัดจุดก่อน lastBar−7d ทิ้ง · จุดในเก็บได้ · ยึดเวลาแท่งล่าสุด ไม่ใช่ "ตอนนี้"', () => {
  const r = M.compute(WEEK_BARS);
  const lastTime = WEEK_BARS[WEEK_BARS.length - 1].time;
  assert.equal(r.windowFrom, lastTime - 7 * 86400, 'windowFrom = lastBar − 7 วัน');
  assert.equal(M.windowFrom(lastTime), lastTime - M.constants.WEEK);
  const labeledAll = M.labelStructure(M.swingsOf(WEEK_BARS.slice(0, -1)));
  assert.equal(labeledAll.length, 17, 'swing ยืนยันทั้งหมด 17 จุด (pivot สุดท้ายยังไม่ยืนยัน)');
  assert.equal(r.swings.every(s => s.time >= r.windowFrom), true, 'ทุกจุดที่เหลืออยู่ในหน้าต่าง 7 วัน');
  assert.equal(r.swings.length < labeledAll.length, true, 'จุดเก่าถูกตัดออกจริง');
  assert.equal(r.swings[r.swings.length - 1].time, labeledAll[labeledAll.length - 1].time, 'จุดใหม่สุดยังอยู่ครบ');
  const r2 = M.compute(WEEK_BARS); // compute ไม่รับ "ตอนนี้" — ตลาดปิด 2 วันก็หน้าต่างเดิม
  assert.equal(r2.windowFrom, r.windowFrom);
  assert.equal(JSON.stringify(r2.swings.map(s => s.time)), JSON.stringify(r.swings.map(s => s.time)));
});

check('กันรก: thinSwings จุดใหม่สุดได้สิทธิ์ · ทิ้งจุดราคาใกล้ · gap=0 เก็บหมด · คืนเรียงเก่า→ใหม่', () => {
  const s = [{ time: 1, price: 100 }, { time: 2, price: 105 }, { time: 3, price: 118 }, { time: 4, price: 112 }];
  assert.equal(JSON.stringify(M.thinSwings(s, 10).map(x => x.price)), JSON.stringify([100, 112]), '118/105 ใกล้ 112 ถูกตัด ใหม่สุดชนะ');
  assert.equal(M.thinSwings(s, 0).length, 4, 'gap 0 = เก็บทั้งหมด');
  assert.equal(M.thinSwings([], 10).length, 0);
  assert.equal(M.thinSwings(s, NaN).length, 4, 'gap ไม่ใช่ตัวเลข = เก็บทั้งหมด');
});

check('compute: cap MAX_SWING · id ใหม่สุด = SH1/SL1 · id ไม่ซ้ำ · ราคา/tag ตรงกับ swing', () => {
  const r = M.compute(WEEK_BARS);
  assert.equal(r.swings.length <= M.constants.MAX_SWING, true, 'ไม่เกิน cap 12 จุด');
  const ids = r.swings.map(s => s.id);
  assert.equal(new Set(ids).size, ids.length, 'id ไม่ซ้ำ');
  assert.equal(/^(SH|SL)\d+$/.test(ids[ids.length - 1]), true);
  const lowest = r.swings.filter(s => s.kind === 'L').sort((a, b) => b.time - a.time)[0];
  assert.equal(r.levels.find(l => l.price === lowest.price).id, 'SL1', 'swing low ใหม่สุดได้ SL1');
  const lv = r.levels.find(l => l.id === 'SL1');
  assert.equal(lv.price, lowest.price);
  assert.equal(typeof lv.tag, 'string');
  assert.equal(Number.isFinite(lv.dist), true, 'dist = last − price');
  assert.ok(lv.touches >= 1, 'มีแท่งแตะอย่างน้อยแท่ง pivot เอง');
});

check('ไม่มีเส้นในผลลัพธ์: ไม่มี id DH/DL/PDH/PDL · levels มีแต่จุด swing', () => {
  const r = M.compute(ZIG);
  assert.equal(r.levels.length, r.swings.length);
  assert.equal(r.levels.some(l => /^(DH|DL|PDH|PDL)/.test(l.id)), false, 'ระดับเส้นวันถูกถอดทั้งหมด');
  assert.equal(r.levels.every(l => Number.isFinite(l.price) && Number.isFinite(l.dist) && l.touches >= 1), true);
});

check('ข้อมูลน้อย/เสีย: 0 แท่ง = ไม่พร้อม levels [] · แท่งเดียว = ไม่มี swing แต่ไม่ throw · NaN ถูกกรอง', () => {
  const e = M.compute([]);
  assert.equal(e.ready, false);
  assert.equal(e.levels.length, 0);
  assert.equal(M.compute(undefined).ready, false);
  const one = M.compute([bar(T0, 4205, 4198, 4200)]);
  assert.equal(one.ready, true);
  assert.equal(one.swings.length, 0, 'แท่งเดียวไม่มี swing');
  assert.equal(one.levels.length, 0);
  assert.equal(one.atr, null, 'ATR14 ยังคำนวณไม่ได้ = null');
  const dirty = M.compute([bar(T0, NaN, 4190, 4200), bar(T0 + 900, 4210, 4195, 4200), { time: 'x', high: 1, low: 0 }]);
  assert.equal(dirty.bars, 1);
});

check('touches นับเฉพาะแท่งในหน้าต่าง 7 วัน (แท่งเก่าแตะราคาเดียวกันไม่ถูกนับ)', () => {
  const old = [];
  for (let i = 0; i < 10; i++) old.push(bar(T0 - 9 * 86400 + i * 900, 4181, 4179, 4180)); // เก่า 9 วัน แตะ 4180
  const r = M.compute(old.concat(ZIG));
  const lv = r.levels.find(l => l.id === 'SL1'); // SL1 = swing low ใหม่สุด 4180 — นับได้แค่แท่ง pivot เอง
  assert.equal(lv.price, 4180);
  assert.equal(lv.touches, 1, 'แท่งเก่านอกหน้าต่าง 10 แท่งไม่ถูกนับ (นับเฉพาะแท่ง pivot)');
});

check('ค่าคงที่: SWING_K 2 · WEEK 7 วัน · MAX_SWING 12 · GAP_ATR 0.3 · AI_BARS 30 · ai_hl + endpoint สำรอง', () => {
  const c = M.constants;
  assert.equal(c.SWING_K, 2);
  assert.equal(c.WEEK, 7 * c.DAY);
  assert.equal(c.MAX_SWING, 12);
  assert.equal(c.GAP_ATR, 0.3);
  assert.equal(c.AI_BARS, 30);
  assert.equal(c.AI_SERVER, 'ai_hl', 'ทางหลักคือ api=ai_hl ผ่านเซิร์ฟเวอร์แอป');
  assert.equal(c.AI_ENDPOINT, 'https://api.deepseek.com/chat/completions', 'ทางสำรองยังเป็น DeepSeek ตรง');
  assert.equal(typeof c.AI_SYSTEM, 'string');
  assert.equal(/ห้ามใส่ราคา/.test(c.AI_SYSTEM), true, 'คำสั่งระบบต้องห้าม AI ใส่ราคา');
});

check('แท่ง OHLC ไม่ครบ: คำนวณต่อได้ ไม่โยน exception', () => {
  const partial = [{ time: T0, high: 4210, low: 4190 }, { time: T0 + 900, high: 4215, low: 4192, close: 4200 }];
  const r = M.compute(partial);
  assert.equal(r.ready, true);
  assert.equal(r.swings.length, 0);
  assert.equal(r.atr, null);
  const rising = [];
  for (let i = 0; i < 20; i++) rising.push(bar(T0 + i * 900, 4200 + i, 4190 + i, 4195 + i));
  assert.equal(M.compute(rising).ready, true, 'แท่งขาด close ก็ไม่ throw');
});

// ---------- AI: id-only + payload + เส้นทาง error (กติกาเดิมทุกอย่าง) ----------
check('AI: id แปลกปลอมถูกทิ้ง · ราคาที่ AI ใส่มาถูกเมิน · rank เรียงใหม่ · จำกัดจำนวน', () => {
  const r = M.compute(ZIG);
  const ids = r.levels.map(l => l.id);
  const answer = { ranking: [
    { id: ids[1], rank: 2, why: 'กันที่ 4350.25', price: 4350.25 },
    { id: 'GHOST', rank: 1, why: 'สร้างขึ้นเอง' },
    { id: ids[0], rank: 1, why: 'จุดใหม่สุด' },
    { id: ids[1], rank: 3, why: 'ซ้ำ' },
    { id: ids[2] || ids[0], rank: 3, why: 'รับ' }
  ] };
  const picks = M.validateAiAnswer(answer, r.levels, 3);
  assert.equal(JSON.stringify(picks.map(p => p.id)), JSON.stringify([ids[0], ids[1], ids[2] || ids[0]]), 'ทิ้ง GHOST/ตัวซ้ำ + เรียงตาม rank + ตัดที่ 3');
  assert.equal(JSON.stringify(picks.map(p => p.rank)), JSON.stringify([1, 2, 3]), 'rank ถูกลำดับใหม่ 1..n');
  assert.equal(picks.find(p => p.id === ids[1]).price, r.levels.find(l => l.id === ids[1]).price, 'ราคาต้องมาจากตารางโค้ด ไม่ใช่ 4350.25 ของ AI');
  assert.equal(M.validateAiAnswer(null, r.levels, 3).length, 0);
  assert.equal(M.validateAiAnswer({ ranking: 'x' }, r.levels, 3).length, 0);
  assert.equal(M.validateAiAnswer({ ranking: [{ id: 'NOPE' }] }, r.levels, 3).length, 0);
});

check('ไม่มีคีย์ = ไม่ยิง request เลย (fetch ไม่ถูกเรียก)', async () => {
  let calls = 0;
  const res = await M.aiScan({ key: '', levels: M.compute(ZIG).levels, fetchFn: () => { calls++; } });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'nokey');
  assert.equal(calls, 0, 'ห้ามยิง request เมื่อไม่มีคีย์');
});

check('payload: ส่งเฉพาะ level/แท่งที่คำนวณแล้ว · ไม่มีคีย์ในบอดี้ · ไม่ส่ง id มั่ว', async () => {
  const r = M.compute(ZIG);
  const body = M.aiPayload({ levels: r.levels, bars: ZIG, tf: '15m', last: r.last, atr: r.atr }, 3);
  assert.equal(body.response_format.type, 'json_object');
  assert.equal(body.messages.length, 2);
  const user = body.messages[1].content;
  assert.equal(/sk-/.test(JSON.stringify(body)), false, 'ห้ามมีคีย์ในบอดี้');
  const payload = JSON.parse(user.slice(user.indexOf('{'), user.lastIndexOf('}') + 1));
  assert.equal(JSON.stringify(payload.levels.map(l => l.id)), JSON.stringify(r.levels.map(l => l.id)));
  assert.equal(payload.levels.some(l => /^(DH|DL|PDH|PDL)/.test(l.id)), false, 'ไม่มี id ระดับเส้นวันแล้ว');
  assert.equal(payload.levels.every(l => ['H', 'HH', 'LH', 'L', 'HL', 'LL'].includes(l.kind)), true, 'ทุกจุดมีโครงสร้างกำกับ');
  assert.equal(payload.bars.length <= M.constants.AI_BARS, true);
  assert.equal(payload.want, 3);
  assert.equal(/Asia\/Bangkok/.test(payload.timezone), true);
});

check('AI error: 401 = auth · คำตอบไม่ใช่ JSON = badanswer · เลือกแต่ id มั่ว = nopick', async () => {
  const levels = M.compute(ZIG).levels;
  const call = fetchFn => M.aiScan({ key: 'k', levels, fetchFn });
  assert.equal((await call(async () => ({ ok: false, status: 401 }))).error, 'auth');
  assert.equal((await call(async () => ({ ok: false, status: 500 }))).error, 'http');
  assert.equal((await call(async () => ({ ok: true, status: 200, text: async () => 'ไม่ใช่ json' }))).error, 'badjson');
  assert.equal((await call(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: 'nope' } }] }) }))).error, 'badanswer');
  const ghost = JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ranking: [{ id: 'GHOST', rank: 1 }] }) } }] });
  assert.equal((await call(async () => ({ ok: true, status: 200, text: async () => ghost }))).error, 'nopick');
  assert.equal((await call(async () => { throw new TypeError('Failed to fetch'); })).error, 'network');
});

check('why ตัดที่ 160 ตัวอักษร · note ถูกส่งกลับ', async () => {
  const levels = M.compute(ZIG).levels;
  const long = 'x'.repeat(400);
  const picks = M.validateAiAnswer({ ranking: [{ id: levels[0].id, rank: 1, why: long }] }, levels, 3);
  assert.equal(picks[0].why.length, 160);
  assert.equal(M.validateAiAnswer({ ranking: [{ id: levels[0].id }] }, levels, 3)[0].why, '', 'ไม่มี why = สตริงว่าง');
  const res = await M.aiScan({ key: 'k', levels, fetchFn: async () => ({ ok: true, status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ranking: [{ id: levels[0].id, rank: 1 }], note: 'ok' }) } }] }) }) });
  assert.equal(res.ok, true);
  assert.equal(res.note, 'ok');
  assert.equal(res.shown, levels.length, 'บอกจำนวนจุดที่ส่งไปให้ AI');
});

check('aiScan: ไม่มีระดับ = nolevels · ไม่มี fetch = nofetch', async () => {
  assert.equal((await M.aiScan({ key: 'k', levels: [], fetchFn: async () => ({}) })).error, 'nolevels');
  assert.equal((await M.aiScan({ key: 'k', levels: M.compute(ZIG).levels })).error, 'nofetch');
});

// ---------- ทางเซิร์ฟเวอร์ ai_hl ----------
check('AI ผ่านเซิร์ฟเวอร์: สำเร็จ · เรียก api=ai_hl · ราคามาจากโค้ด', async () => {
  const r = M.compute(ZIG);
  let seen = null;
  const res = await M.aiServerScan({ levels: r.levels, bars: ZIG, tf: '15m', last: r.last, atr: r.atr,
    serverFn: async (api, p) => { seen = { api, p }; return { ok: true, picks: [{ id: r.levels[0].id, rank: 1, why: 'จุดสำคัญ' }] }; } });
  assert.equal(seen.api, 'ai_hl');
  assert.equal(res.ok, true);
  assert.equal(res.via, 'server');
  assert.equal(res.picks[0].id, r.levels[0].id);
  assert.equal(res.picks[0].price, r.levels[0].price, 'ราคาต้องมาจากตารางโค้ด');
});

check('payload ไปเซิร์ฟเวอร์: ไม่มีคีย์ · levels ตรงกับที่คำนวณ · bars ≤ AI_BARS', async () => {
  const r = M.compute(ZIG);
  let p = null;
  await M.aiServerScan({ levels: r.levels, bars: ZIG, tf: '15m', last: r.last, atr: r.atr,
    serverFn: async (api, body) => { p = body; return { ok: true, picks: [{ id: r.levels[0].id, rank: 1 }] }; } });
  assert.equal(/sk-/.test(JSON.stringify(p)), false, 'ห้ามมีคีย์ใน payload');
  assert.equal(JSON.stringify(p.levels.map(l => l.id)), JSON.stringify(r.levels.map(l => l.id)));
  assert.equal(p.bars.length <= M.constants.AI_BARS, true);
  assert.equal(p.tf, '15m');
  assert.equal(typeof p.last, 'number');
  assert.equal('key' in p, false, 'ไม่มีฟิลด์คีย์ใน body');
});

check('bad api + คีย์สำรอง: fallback ไป DeepSeek ตรง · บอกสาเตุเดิม · ราคายังจากโค้ด', async () => {
  const r = M.compute(ZIG);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, bars: ZIG, key: 'sk-test', limit: 3,
    serverFn: async () => ({ error: 'bad api' }),
    fetchFn: async () => { direct++; return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ranking: [{ id: r.levels[0].id, rank: 1 }] }) } }] }) }; } });
  assert.equal(res.ok, true);
  assert.equal(res.via, 'key');
  assert.equal(res.serverError, 'noapi');
  assert.equal(direct, 1);
  assert.equal(res.picks[0].price, r.levels[0].price);
});

check('bad api + ไม่มีคีย์: error noapi · ไม่ยิง fetch เลย', async () => {
  const r = M.compute(ZIG);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, bars: ZIG, key: '',
    serverFn: async () => ({ error: 'bad api' }), fetchFn: async () => { direct++; } });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'noapi');
  assert.equal(direct, 0);
});

check('เซิร์ฟเวอร์ส่ง id ผี/ราคา: ทิ้ง id ที่ไม่มี · ไม่ใช้ราคาจากคำตอบ', async () => {
  const r = M.compute(ZIG);
  const good = r.levels[0].id;
  const res = await M.aiServerScan({ levels: r.levels, serverFn: async () => ({ ok: true, picks: [
    { id: 'GHOST', rank: 1, why: 'ผี' }, { id: good, rank: 2, why: 'กัน', price: 9999 }, { id: good, rank: 3, why: 'ซ้ำ' }] }) });
  assert.equal(res.ok, true);
  assert.equal(JSON.stringify(res.picks.map(p => p.id)), JSON.stringify([good]));
  assert.equal(res.picks[0].price, r.levels[0].price, 'ราคามาจากโค้ด ไม่ใช่ 9999');
});

check('เซิร์ฟเวอร์: auth · HTML → server · ไม่ใช่ object → badjson · เน็ตหลุด → network', async () => {
  const r = M.compute(ZIG);
  const call = serverFn => M.aiServerScan({ levels: r.levels, serverFn });
  assert.equal((await call(async () => ({ error: 'auth' }))).error, 'auth');
  assert.equal((await call(async () => ({ error: '<html>Apps Script</html>' }))).error, 'html');
  assert.equal((await call(async () => null)).error, 'badjson');
  assert.equal((await call(async () => { throw new Error('timeout'); })).error, 'network');
});

check('มีทั้งเซิร์ฟเวอร์และคีย์สำรอง: ใช้เซิร์ฟเวอร์ก่อน (fetch ตรงไม่ถูกเรียก)', async () => {
  const r = M.compute(ZIG);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, key: 'sk-test',
    serverFn: async () => ({ ok: true, picks: [{ id: r.levels[0].id, rank: 1 }] }), fetchFn: async () => { direct++; } });
  assert.equal(res.ok, true);
  assert.equal(res.via, 'server');
  assert.equal(direct, 0);
});

check('เซิร์ฟเวอร์ตอบ nopick: ไม่ fallback ไปคีย์สำรอง', async () => {
  const r = M.compute(ZIG);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, key: 'sk-test',
    serverFn: async () => ({ ok: true, picks: [] }), fetchFn: async () => { direct++; } });
  assert.equal(res.error, 'nopick');
  assert.equal(direct, 0);
});

check('HTML: ไม่มีคีย์ = error html ไม่ยิง fetch · มีคีย์ = ถอยไปคีย์สำรอง', async () => {
  const r = M.compute(ZIG);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, key: '',
    serverFn: async () => ({ error: '<!DOCTYPE html><html>Error</html>' }), fetchFn: async () => { direct++; } });
  assert.equal(res.error, 'html');
  assert.equal(direct, 0, 'ไม่มีคีย์ = ห้ามยิง');
  const ok = await M.aiScanAuto({ levels: r.levels, key: 'sk-test',
    serverFn: async () => ({ error: '<!DOCTYPE html>' }),
    fetchFn: async () => { direct++; return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ranking: [{ id: r.levels[0].id, rank: 1 }] }) } }] }) }; } });
  assert.equal(ok.ok, true);
  assert.equal(ok.via, 'key');
  assert.equal(direct, 1, 'เซิร์ฟเวอร์ใช้ไม่ได้ + มีคีย์ = ยิงตรง 1 ครั้ง');
});

check('เซิร์ฟเวอร์ตอบข้อความปกติ (กำลังวิเคราะห์/กดถี่) + มีคีย์ = ไม่ fallback จ่ายซ้ำ', async () => {
  const r = M.compute(ZIG);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, key: 'sk-test',
    serverFn: async () => ({ error: 'กำลังวิเคราะห์อยู่ — รอสักครู่แล้วกดใหม่' }), fetchFn: async () => { direct++; } });
  assert.equal(res.error, 'server');
  assert.equal(/กำลังวิเคราะห์/.test(res.message), true, 'ต้องเก็บข้อความจากเซิร์ฟเวอร์ไว้บอกผู้ใช้');
  assert.equal(direct, 0, 'เซิร์ฟเวอร์ทำงานอยู่ = ห้ามยิงตรงซ้ำ');
});

check('ai_dash.gs: api=ai_hl · แคชผล 120 วิ · ปลด busy · กรอง id · ไม่คืนราคา (ไฟล์ไม่ต้องแก้)', () => {
  const gs = fs.readFileSync(here + '/../scripts/ai_dash.gs', 'utf8');
  assert.equal(/'ai_hl'/.test(gs), true, 'ต้องมี ai_hl ในรายการ api');
  assert.equal(/function aiHL_\(/.test(gs), true, 'ต้องมี aiHL_');
  assert.equal(/DEEPSEEK_API_KEY/.test(gs), true, 'คีย์อยู่ฝั่ง Script properties');
  assert.equal(/cache\.put\(ck, JSON\.stringify\(res\), 120\)/.test(gs), true, 'ต้องแคชผลลัพธ์ 120 วินาที');
  assert.equal(/finally\s*\{\s*cache\.remove\(ck \+ '_busy'\)/.test(gs), true, 'ต้องปลด busy ใน finally');
  assert.equal(/if \(!byId\[id\]/.test(gs), true, 'ต้องกรอง id ที่ไม่มีในรายการทิ้ง');
  assert.equal(/\{"picks":\[\{"id":"PDH"/.test(gs), true, 'system prompt ต้องสั่งรูปแบบ picks');
});

check('ซอร์ส: ไม่มีคีย์ในโค้ดสาธารณะ + endpoint เดียว · ไม่มีคำว่า lineTo (วาดเส้น) ในซอร์ส', () => {
  assert.equal(/sk-[A-Za-z0-9]{16,}/.test(code), false, 'ห้ามมีคีย์ในโค้ดที่ขึ้น GitHub');
  assert.equal(/https:\/\/api\.deepseek\.com\/chat\/completions/.test(code), true);
  assert.equal(/workers\.dev/.test(code), false);
  assert.equal(/lineTo/.test(code), false, 'โค้ดวาดต้องไม่มี lineTo = ไม่มีทางวาดเส้นได้');
  assert.equal(/createPriceLine/.test(code), false, 'ไม่มี priceLine ของไลบรารีกราฟ');
  assert.equal(/moveTo/.test(code), false, 'ไม่มี moveTo = ไม่มีเส้นตรงใด ๆ');
});

check('index.html: มี <script highlow.js?v=409187> และ APP_VER ไม่ต่ำกว่า 4.9.187', () => {
  const html = fs.readFileSync(here + '/../index.html', 'utf8');
  assert.match(html, /<script src="highlow\.js\?v=409187"><\/script>/, 'ต้องมี script tag highlow.js?v=409187');
  const ver = (html.match(/const APP_VER = '(\d+)\.(\d+)\.(\d+)'/) || []).slice(1).map(Number);
  assert.ok(ver.length === 3, 'ต้องอ่าน APP_VER ได้');
  assert.ok(ver[0] * 1e6 + ver[1] * 1e3 + ver[2] >= 4009187, 'APP_VER ต้องไม่ต่ำกว่า 4.9.187');
});

// ---------- runtime ปลอม: กราฟ + เมนู ƒx + localStorage + นับการวาด ----------
function mkCtx() {
  const calls = [];
  const c = { calls, strokeStyle: '', fillStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
    save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
    moveTo(x, y) { calls.push({ op: 'moveTo', x, y }); },
    lineTo(x, y) { calls.push({ op: 'lineTo', x, y }); },
    stroke() { calls.push({ op: 'stroke' }); },
    arc(x, y) { calls.push({ op: 'arc', x, y }); },
    fill() {}, fillRect() {}, setLineDash() {}, measureText: t => ({ width: String(t).length * 6 }),
    fillText(t, x, y) { calls.push({ op: 'text', t, x, y, c: c.fillStyle }); } };
  return c;
}
const textsOf = calls => calls.filter(x => x.op === 'text').map(x => x.t);

function runtime(bars, opts = {}) {
  const store = opts.store || new Map(), handlers = {}, registry = new Map();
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
  let plines = 0;
  const ts = { height: () => 30, width: () => 900,
    timeToCoordinate: t => { const i = bars.findIndex(b => b.time === t); return i < 0 ? null : 20 + i * 8; } };
  const px = p => 470 - (p - 4240); // 4240 → 470 · 4180 → 530 (อยู่ใน plotH 570 ทั้งหมด)
  const O = { tf: '15m', displayedTF: '15m', psfx: '_t', adj: 0, tzShift: 7 * 3600, hooks: [],
    series: { priceToCoordinate: px, createPriceLine: () => { plines++; return {}; }, removePriceLine() {} },
    markDirty() {}, chartBars: () => bars, chart: { timeScale: () => ts } };
  if (typeof opts.aiCall === 'function') O.aiCall = opts.aiCall;
  const win = { OI: O, OI_NEWDEV: opts.newdev !== false, fetch: opts.fetch || (() => { throw new Error('fetch ต้องไม่ถูกเรียก'); }) };
  const document = { hidden: false, getElementById: id => registry.get(id) || null, createElement: makeEl, addEventListener() {} };
  vm.runInContext(code, vm.createContext({ window: win, document,
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    MutationObserver: class { observe() {} }, setInterval: () => 0, setTimeout: () => 0, clearTimeout() {},
    AbortController: class { constructor() { this.signal = {}; } abort() {} }, console }));
  return { api: win.OI_highlow, O, menu, registry, handlers, store, win, plines: () => plines,
    click: hl => handlers.click({ target: { closest: sel => sel === '[data-hl]' ? { dataset: { hl } } : null } }),
    change: (hl, value) => handlers.change({ target: { closest: sel => sel === '[data-hl]' ? { dataset: { hl }, value } : null } }),
    draw: () => { const c = mkCtx(); for (const f of O.hooks) f(c, 900, 600); return c.calls; } };
}

check('เมนู ƒx: ป้ายใหม่ Swing High/Low โครงสร้างตลาด · ปุ่ม AI · ไม่มีชื่อคีย์ใน HTML · เครื่องใหม่ปิด', () => {
  const g = runtime(ZIG);
  assert(g.menu.box, 'ต้องมีกล่องในเมนู ƒx');
  assert.equal(/Swing High\/Low โครงสร้างตลาด · 1 สัปดาห์/.test(g.menu.box.innerHTML), true);
  assert.equal(/AI สแกน/.test(g.menu.box.innerHTML), true);
  assert.equal(/High\/Low วันนี้|PDH|PDL/.test(g.menu.box.innerHTML), false, 'ป้ายเส้นวันถูกถอดออก');
  assert.equal(/oi_hl/.test(g.menu.box.innerHTML), false, 'ห้ามมีชื่อคีย์ใน HTML');
  assert.equal(JSON.parse(g.store.get('oi_hl_t') || '{"on":false}').on, false, 'ยังไม่บันทึก = ปิด');
});

check('เปิด/ปิดจากเมนู ƒx จำค่าต่อเครื่อง (oi_hl + psfx)', () => {
  const store = new Map();
  const g = runtime(ZIG, { store });
  g.click('on');
  assert.equal(JSON.parse(store.get('oi_hl_t')).on, true, 'จำค่าเปิด');
  const again = runtime(ZIG, { store: new Map(store), newdev: true });
  assert.equal(JSON.parse(again.store.get('oi_hl_t')).on, true);
  const off = runtime(ZIG, { store: new Map([['oi_hl_t', '{"on":false}']]) });
  assert.equal(JSON.parse(off.store.get('oi_hl_t')).on, false);
});

check('คีย์ DeepSeek เก็บใน localStorage ของเครื่อง (oi_hl_key) และล้างได้', () => {
  const g = runtime(ZIG);
  g.change('key', 'sk-local-only-not-in-git');
  assert.equal(g.store.get('oi_hl_key'), 'sk-local-only-not-in-git');
  g.click('keyclear');
  assert.equal(g.store.has('oi_hl_key'), false);
  g.change('key', '   ');
  assert.equal(g.store.has('oi_hl_key'), false, 'ช่องว่าง = ไม่บันทึก');
});

check('กด AI สแกน ตอนไม่มีคีย์/เซิร์ฟเวอร์: แจ้งข้อความสั้น ๆ ไม่ยิง request ไม่ค้าง', async () => {
  let fetched = 0;
  const g = runtime(ZIG, { fetch: () => { fetched++; throw new Error('ห้ามเรียก'); } });
  g.click('on');
  g.click('scan');
  await new Promise(r => setTimeout(r, 10));
  const st = g.registry.get('hlStatus');
  assert(st && /ยังไม่ได้ตั้งคีย์/.test(st.textContent), 'ต้องแจ้งว่ายังไม่ได้ตั้งคีย์ (ได้: ' + (st && st.textContent) + ')');
  assert.equal(fetched, 0, 'ห้ามยิง request เมื่อไม่มีคีย์');
});

check('overlay วาดจุด/ป้ายโครงสร้าง ตรงกับ compute · ไม่มีเส้น (lineTo/moveTo/createPriceLine = 0) · ไม่มีป้ายราคา', () => {
  const g = runtime(ZIG);
  g.click('on');
  assert.equal(g.O.hooks.length, 1, 'ลงทะเบียนชั้นวาด 1 ชั้น');
  const calls = g.draw();
  const texts = textsOf(calls);
  const exp = g.api.compute(ZIG).swings;
  assert(exp.length >= 4, 'ต้องมีจุดให้ตรวจ (ได้ ' + exp.length + ')');
  for (const s of exp) assert.equal(texts.filter(t => t === s.struct).length >= 1, true, 'ต้องมีป้าย ' + s.struct);
  assert.equal(calls.filter(x => x.op === 'arc').length >= exp.length, true, 'วาดจุดครบทุก swing');
  assert.equal(calls.some(x => x.op === 'lineTo' || x.op === 'moveTo'), false, 'ห้ามมีเส้น (lineTo/moveTo)');
  assert.equal(g.plines(), 0, 'ห้ามเรียก createPriceLine');
  assert.equal(texts.some(t => /\d{3,}\.\d\d/.test(t)), false, 'ไม่มีป้ายราคาแบบเส้น (เช่น PDH 4210.00) เหลืออยู่');
});

check('AI สแกนผ่าน O.aiCall(ai_hl): เน้นจุดด้วยวงแหวน+ป้าย AI1 · ยังไม่มีเส้น · ลิสต์เหตุผลใน ƒx', async () => {
  const ids = [];
  const g = runtime(ZIG, { aiCall: async a => { ids.push(a); return { ok: true, picks: [{ id: g.api.compute(ZIG).levels[0].id, rank: 1, why: 'โครงสร้างสำคัญ' }] }; } });
  g.click('on');
  const target = g.api.compute(ZIG).levels[0];
  const before = g.draw();
  g.click('scan');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(ids[0], 'ai_hl');
  const calls = g.draw();
  const texts = textsOf(calls);
  assert.equal(texts.includes('AI1'), true, 'ต้องมีป้าย AI1 ที่จุดที่ AI เลือก (ได้: ' + texts.join(' | ') + ')');
  assert.equal(texts.includes(target.tag), true, 'ป้ายโครงสร้างของจุดที่เลือกยังอยู่');
  assert.equal(calls.some(x => x.op === 'lineTo' || x.op === 'moveTo'), false, 'AI ต้องไม่วาดเส้น');
  assert.equal(g.plines(), 0, 'AI ต้องไม่เรียก createPriceLine');
  assert.equal(calls.filter(x => x.op === 'arc').length >= g.api.compute(ZIG).swings.length + 1, true, 'วงแหวนเพิ่ม 1 จุด');
  const st = g.registry.get('hlStatus');
  assert(/เซิร์ฟเวอร์/.test(st.textContent), 'สถานะต้องบอกว่าผ่านเซิร์ฟเวอร์ (ได้: ' + st.textContent + ')');
  const pk = g.registry.get('hlPicks');
  assert(pk && pk.textContent.includes(target.id + ' ' + target.price.toFixed(2)), 'ลิสต์ใน ƒx ต้องมี id+ราคาจากโค้ด');
});

check('runtime: bad api = ข้อความบอกสาเหตุบน ƒx (ไม่ใช่ error) และไม่ยิง fetch', async () => {
  let fetched = 0;
  const g = runtime(ZIG, { aiCall: async () => ({ error: 'bad api' }), fetch: () => { fetched++; throw new Error('ห้ามเรียก'); } });
  g.click('on'); g.click('scan');
  await new Promise(r => setTimeout(r, 20));
  const st = g.registry.get('hlStatus');
  assert(/Apps Script/.test(st.textContent), 'ต้องบอกว่า Apps Script ยังเก่า (ได้: ' + st.textContent + ')');
  assert.equal(/^error/i.test(st.textContent), false);
  assert.equal(fetched, 0, 'ไม่มีคีย์ = ไม่ยิง fetch ตรง');
});

check('แท่งใหม่ยืนยัน swing ใหม่ → จุด/ป้ายอัปเดตตาม compute (ไม่มีเส้นเพิ่ม)', () => {
  const bars = ZIG.slice();
  const g = runtime(bars);
  g.click('on');
  const exp1 = g.api.compute(bars).swings;
  assert.equal(exp1.some(s => s.time === T0 + 19 * 900), false, 'ก่อนมีแท่งใหม่: ยังไม่มี swing ที่ t0+19 แท่ง');
  // เพิ่ม pivot high 4245 + 3 แท่งยืนยัน (2 แท่งปิด + 1 แท่งก่อตัว)
  bars.push(bar(T0 + 19 * 900, 4245, 4239, 4242), bar(T0 + 20 * 900, 4242, 4239, 4241),
    bar(T0 + 21 * 900, 4240, 4241 - 1, 4240), bar(T0 + 22 * 900, 4241, 4240, 4240));
  const g2 = runtime(bars);
  g2.click('on');
  const exp2 = g2.api.compute(bars).swings;
  assert.equal(exp2.some(s => s.time === T0 + 19 * 900 && s.price === 4245), true, 'swing high ใหม่ 4245 ยืนยันแล้ว');
  const texts = textsOf(g2.draw());
  const struct2 = exp2[exp2.length - 1].struct;
  assert.equal(texts.includes(struct2), true, 'ต้องมีป้าย ' + struct2 + ' ของ swing ใหม่');
  assert.equal(g2.draw().some(x => x.op === 'lineTo' || x.op === 'moveTo'), false, 'ยังไม่มีเส้น');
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
