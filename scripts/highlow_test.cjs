// V4.9.185: ชุดทดสอบอินดี้ "High/Low บนกราฟ" (highlow.js) — node ล้วน ไม่ต้องมีเบราว์เซอร์
// ตรวจ: วันเทรดไทยเริ่ม 05:00 · H/L วันนี้ (รวมแท่งก่อตัว) + PDH/PDL · swing fractal · ตลาดปิด
//       ข้อมูลไม่พอ · กติกาแข็งของ AI (รับเฉพาะ id ที่โค้ดคำนวณ, ไม่รับราคาที่ AI ตอบ) · ไม่มีคีย์ = ไม่ยิง request
//       payload ที่ส่งขึ้น API · ทางเซิร์ฟเวอร์ ai_hl (สำเร็จ / bad api → fallback / ไม่มีคีย์ = ไม่ยิง) · การต่อสายใน index.html
const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict');
const here = __dirname;
const code = fs.readFileSync(here + '/../highlow.js', 'utf8');

// ---------- แท่งสังเคราะห์ 3 วันเทรด (bar.time = epoch + 7 ชม. แบบที่แอปใช้) ----------
const T0 = 86400 * 20834 + 5 * 3600; // 05:00 ไทย ของวันแรก
const bar = (time, high, low, close) => ({ time, open: close, high, low, close });
// วันก่อน (H 4210 / L 4195)
const D1 = [bar(T0, 4205, 4198, 4202), bar(T0 + 900, 4210, 4195, 4200),
  bar(T0 + 1800, 4201, 4197, 4199), bar(T0 + 2700, 4203, 4199, 4201)];
// วันนี้ (H 4240 จากแท่งก่อตัวแท่งสุดท้าย / L 4202) · swing H 4225 · swing L 4202
const S2 = T0 + 86400;
const D2 = [bar(S2, 4212, 4208, 4210), bar(S2 + 900, 4225, 4210, 4220),
  bar(S2 + 1800, 4218, 4202, 4215), bar(S2 + 2700, 4215, 4206, 4214),
  bar(S2 + 3600, 4219, 4207, 4218), bar(S2 + 4500, 4240, 4230, 4238)];
const BARS = D1.concat(D2);
const NOW = S2 + 5400; // "ตอนนี้" อยู่ในวันเดียวกับ D2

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

// 1) ขอบวันเทรดไทย
check('วันเทรดเริ่ม 05:00 น. (04:59 = วันก่อน · 05:00 = วันใหม่)', () => {
  assert.equal(M.sessionOf(T0), T0);
  assert.equal(M.sessionOf(T0 + 86399), T0, '23:59:59 ยังเป็นวันเดิม');
  assert.equal(M.sessionOf(T0 + 86400), T0 + 86400, '05:00 วันถัดไป = วันใหม่');
  assert.equal(M.sessionOf(T0 - 1), T0 - 86400, '04:59:59 = วันก่อน');
});

// 2) H/L วันนี้ + PDH/PDL + เวลาที่เกิด
check('H/L วันนี้ 4240/4202 · PDH 4210 / PDL 4195 + เวลาเกิด', () => {
  const r = M.compute(BARS, NOW);
  assert.equal(r.ready, true);
  assert.equal(r.today.high, 4240); assert.equal(r.today.low, 4202);
  assert.equal(r.today.highTime, S2 + 4500); assert.equal(r.today.lowTime, S2 + 1800);
  assert.equal(r.today.first, S2, 'แท่งแรกของเซสชัน = จุดเริ่มเส้น H/L วันนี้');
  assert.equal(r.prev.high, 4210); assert.equal(r.prev.low, 4195);
  assert.equal(r.prev.highTime, T0 + 900); assert.equal(r.prev.lowTime, T0 + 900);
  assert.equal(r.sessions, 2);
});

// 3) แท่งก่อตัวต้องนับ (อัปเดตสด)
check('แท่งที่กำลังก่อตัวอัปเดต H/L สด', () => {
  assert.equal(M.compute(BARS, NOW).today.high, 4240);
  assert.equal(M.compute(BARS.slice(0, -1), NOW).today.high, 4225, 'ถอดแท่งก่อตัวออก high ลดเหลือ 4225');
});

// 4) ตลาดปิด/ยังไม่มีแท่งของวันนี้ → ใช้เซสชันล่าสุดที่มีแท่ง และรู้ว่าต่างจาก "ตอนนี้"
check('ตลาดปิด: ยังไม่มีแท่งของวันนี้ = ใช้ H/L ของวันเทรดล่าสุด', () => {
  const r = M.compute(BARS, S2 + 86400 * 2);
  assert.equal(r.ready, true);
  assert.equal(r.current, S2);
  assert.notEqual(r.nowSession, r.current, 'ต้องรู้ว่าวันนี้ยังไม่มีแท่ง (ไว้ขึ้นข้อความ)');
  assert.equal(r.today.high, 4240);
});

// 5) swing fractal 2/2 และไม่นับแท่งก่อตัว
check('swing: H 4225 · L 4202 (pivot 2/2) และไม่ใช้แท่งก่อตัว', () => {
  const r = M.compute(BARS, NOW);
  assert.equal(JSON.stringify(r.swings.map(s => [s.kind, s.price])), JSON.stringify([['H', 4225], ['L', 4202]]), 'เรียงเก่า → ใหม่');
  assert.equal(r.swings[0].time, S2 + 900);
  assert.equal(r.swings[1].time, S2 + 1800);
  assert.equal(M.swingsOf(BARS.slice(0, 4)).length, 0, '4 แท่ง (< 2*2+1) ไม่มี swing');
  const spike = BARS.concat([bar(S2 + 5400, 4300, 4290, 4295)]);
  const r2 = M.compute(spike, NOW + 1);
  assert.equal(r2.swings.some(s => s.price === 4300), false, 'แท่งปลายยังไม่มีแท่งขวาครบ = ไม่ใช่ swing');
  assert.equal(r2.today.high, 4300, 'แต่ยังนับเป็น high ของวัน');
});

// 6) ข้อมูลไม่พอ / ขยะ
check('ข้อมูลไม่พอ: 0 แท่ง = ไม่พร้อม · แท่งเสียถูกกรอง · ราคาซ้ำเวลาถูกยุบ', () => {
  assert.equal(M.compute([], NOW).ready, false);
  assert.equal(M.compute(undefined, NOW).ready, false);
  assert.equal(M.compute([], NOW).levels.length, 0);
  const dirty = [bar(T0, NaN, 4190, 4200), bar(T0 + 900, 4210, 4195, 4200), { time: 'x', high: 1, low: 0 }];
  const r = M.compute(dirty, T0 + 1800);
  assert.equal(r.bars, 1, 'เหลือแท่งที่ใช้ได้ 1 แท่ง');
  assert.equal(r.levels.length, 2, 'ได้ DH/DL ของแท่งเดียว');
  const dup = M.compute([bar(T0, 4205, 4198, 4200), bar(T0, 4299, 4100, 4200)], NOW);
  assert.equal(dup.bars, 1, 'แท่งเวลาเดียวกันถูกยุบเหลือแท่งเดียว');
  assert.equal(dup.today.high, 4299, 'ใช้ค่าของแท่งหลังที่ทับเวลาเดียวกัน');
});

// 7) มีวันเดียว = ไม่มี PDH/PDL แต่ยังได้ DH/DL
check('วันเดียว: ไม่มี PDH/PDL แต่ DH/DL ยังมี', () => {
  const r = M.compute(D2, NOW);
  assert.equal(r.prev, null);
  assert.equal(r.levels.filter(l => l.id.startsWith('PD')).length, 0, 'ต้องไม่มี PDH/PDL');
  assert.equal(r.levels.find(l => l.id === 'DH').price, 4240);
});

// 8) ระดับครบ + id ไม่ซ้ำ + price ตรงกับค่าที่คำนวณ
check('ระดับ: id ไม่ซ้ำ · ราคาตรงกับ H/L ที่คำนวณ · มี touches/dist', () => {
  const r = M.compute(BARS, NOW);
  const ids = r.levels.map(l => l.id);
  assert.equal(new Set(ids).size, ids.length, 'id ต้องไม่ซ้ำ');
  const by = new Map(r.levels.map(l => [l.id, l]));
  assert.equal(by.get('DH').price, 4240);
  assert.equal(by.get('DL').price, 4202);
  assert.equal(by.get('PDH').price, 4210);
  assert.equal(by.get('PDL').price, 4195);
  assert.equal(by.get('SH2').price, 4225, 'swing High ตัวที่ 2 (เก่าสุด)');
  assert.equal(by.get('SL1').price, 4202);
  assert.equal(by.get('DH').dist, 4238 - 4240, 'dist = ราคาล่าสุด − ระดับ');
  assert.ok(by.get('DH').touches >= 1, 'ต้องนับแท่งที่ราคาแตะระดับ');
  assert(r.levels.every(l => Number.isFinite(l.price) && Number.isFinite(l.dist)));
});

// 9) กติกาแข็ง: AI ต้องเลือกจาก id ที่มี · ราคามาจากโค้ดเท่านั้น
check('AI: id แปลกปลอมถูกทิ้ง · ราคาที่ AI ใส่มาถูกเมิน · rank เรียงใหม่ · จำกัดจำนวน', () => {
  const r = M.compute(BARS, NOW);
  const answer = { ranking: [
    { id: 'PDH', rank: 2, why: 'กันที่ 4350.25', price: 4350.25 },
    { id: 'GHOST', rank: 1, why: 'สร้างขึ้นเอง' },
    { id: 'DH', rank: 1, why: 'high วันนี้' },
    { id: 'PDH', rank: 3, why: 'ซ้ำ' },
    { id: 'PDL', rank: 3, why: 'รับ' }
  ] };
  const picks = M.validateAiAnswer(answer, r.levels, 3);
  assert.equal(JSON.stringify(picks.map(p => p.id)), JSON.stringify(['DH', 'PDH', 'PDL']), 'ทิ้ง GHOST/ตัวซ้ำ + เรียงตาม rank + ตัดที่ 3');
  assert.equal(JSON.stringify(picks.map(p => p.rank)), JSON.stringify([1, 2, 3]), 'rank ถูกลำดับใหม่ 1..n');
  assert.equal(picks.find(p => p.id === 'PDH').price, 4210, 'ราคาต้องมาจากโค้ด (4210) ไม่ใช่ 4350.25 ของ AI');
  assert.equal(picks.length <= 3, true);
  // คำตอบเพี้ยน → ไม่ไฮไลต์อะไร ไม่โยน exception
  assert.equal(M.validateAiAnswer(null, r.levels, 3).length, 0);
  assert.equal(M.validateAiAnswer({ ranking: 'x' }, r.levels, 3).length, 0);
  assert.equal(M.validateAiAnswer({ ranking: [{ id: 'NOPE' }] }, r.levels, 3).length, 0);
});

// 10) ไม่มีคีย์ = ไม่ยิง request
check('ไม่มีคีย์ = ไม่ยิง request เลย (fetch ไม่ถูกเรียก)', async () => {
  let calls = 0;
  const res = await M.aiScan({ key: '', levels: M.compute(BARS, NOW).levels, fetchFn: () => { calls++; } });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'nokey');
  assert.equal(calls, 0, 'ห้ามยิง request เมื่อไม่มีคีย์');
});

// 11) payload ที่ส่งขึ้น API: เฉพาะตัวเลขที่โค้ดคำนวณ ไม่มีคีย์ในบอดี้
check('payload: ส่งเฉพาะ level/แท่งที่คำนวณแล้ว · ไม่มีคีย์ในบอดี้ · ไม่ส่ง id มั่ว', async () => {
  const r = M.compute(BARS, NOW);
  const body = M.aiPayload({ levels: r.levels, bars: BARS, tf: '15m', last: r.last, atr: r.atr }, 3);
  assert.equal(body.response_format.type, 'json_object');
  assert.equal(body.messages.length, 2);
  const user = body.messages[1].content;
  assert.equal(/sk-/.test(JSON.stringify(body)), false, 'ห้ามมีคีย์ในบอดี้');
  const payload = JSON.parse(user.slice(user.indexOf('{'), user.lastIndexOf('}') + 1));
  assert.equal(JSON.stringify(payload.levels.map(l => l.id)), JSON.stringify(r.levels.map(l => l.id)));
  assert.equal(payload.levels.find(l => l.id === 'PDH').price, 4210);
  assert.equal(payload.bars.length <= M.constants.AI_BARS, true);
  assert.equal(payload.want, 3);
  assert.equal(/Asia\/Bangkok/.test(payload.timezone), true, 'บอก AI ว่าวันเทรดเริ่ม 05:00 ไทย');
});

// 12) เส้นทาง error ของ AI: 401 / JSON พัง / ไม่มี id ที่ใช้ได้
check('AI error: 401 = auth · คำตอบไม่ใช่ JSON = badanswer · เลือกแต่ id มั่ว = nopick', async () => {
  const levels = M.compute(BARS, NOW).levels;
  const call = fetchFn => M.aiScan({ key: 'k', levels, fetchFn });
  assert.equal((await call(async () => ({ ok: false, status: 401 }))).error, 'auth');
  assert.equal((await call(async () => ({ ok: false, status: 500 }))).error, 'http');
  assert.equal((await call(async () => ({ ok: true, status: 200, text: async () => 'ไม่ใช่ json' }))).error, 'badjson');
  assert.equal((await call(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: 'nope' } }] }) }))).error, 'badanswer');
  const ghost = JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ranking: [{ id: 'GHOST', rank: 1 }] }) } }] });
  assert.equal((await call(async () => ({ ok: true, status: 200, text: async () => ghost }))).error, 'nopick');
  assert.equal((await call(async () => { throw new TypeError('Failed to fetch'); })).error, 'network');
});

// 13) ซอร์ส: ไม่มีคีย์ในโค้ดสาธารณะ + endpoint เดียว
check('ซอร์ส: ไม่มีคีย์ลับ · endpoint เดียว · ไม่ต้องมี proxy', () => {
  assert.equal(/sk-[A-Za-z0-9]{16,}/.test(code), false, 'ห้ามมีคีย์ในโค้ดที่ขึ้น GitHub');
  assert.equal(/https:\/\/api\.deepseek\.com\/chat\/completions/.test(code), true);
  assert.equal(/workers\.dev/.test(code), false);
});

// 14) ต่อสายใน index.html: script tag + เวอร์ชัน
check('index.html: มี <script highlow.js?v=409186> และ APP_VER ไม่ต่ำกว่า 4.9.186', () => {
  const html = fs.readFileSync(here + '/../index.html', 'utf8');
  assert.match(html, /<script src="highlow\.js\?v=409186"><\/script>/, 'ต้องมี script tag highlow.js?v=409186');
  const ver = (html.match(/const APP_VER = '(\d+)\.(\d+)\.(\d+)'/) || []).slice(1).map(Number);
  assert.ok(ver.length === 3, 'ต้องอ่าน APP_VER ได้');
  assert.ok(ver[0] * 1e6 + ver[1] * 1e3 + ver[2] >= 4009186, 'APP_VER ต้องไม่ต่ำกว่า 4.9.186');
});

// 15) เสมอ/เท่ากัน = ไม่นับเป็น pivot (จุดกำกวม)
check('swing: high เท่ากับแท่งข้างเคียง = ไม่นับเป็น pivot', () => {
  const flat = [bar(T0, 4200, 4190, 4195), bar(T0 + 900, 4210, 4192, 4200), bar(T0 + 1800, 4210, 4191, 4205),
    bar(T0 + 2700, 4202, 4193, 4198), bar(T0 + 3600, 4201, 4194, 4196)];
  assert.equal(M.swingsOf(flat).some(s => s.kind === 'H'), false, '4210 สองแท่งติดกัน = ไม่ใช่ swing high');
});

// 16) แท่งเข้าแบบสลับลำดับ/ซ้ำ → normalize เรียงและยุบให้ก่อนคำนวณ
check('แท่งสลับลำดับ/ซ้ำเวลา: normalize เรียงให้ และ compute ยังถูก', () => {
  const shuffled = [BARS[5], BARS[0], BARS[3], BARS[3], BARS[9].progress ? BARS[9] : BARS[9], BARS[1]];
  const r = M.compute(shuffled, NOW);
  assert.equal(r.ready, true);
  assert.equal(r.bars, 5, 'แท่งซ้ำถูกยุบเหลือ 5');
  assert.equal(r.today.high, 4240);
  const norm = M.normalize([BARS[2], BARS[0], BARS[1]]);
  assert.equal(JSON.stringify(norm.map(b => b.time)), JSON.stringify([BARS[0].time, BARS[1].time, BARS[2].time]));
});

// 17) จำนวนที่ให้ AI ไฮไลต์ถูกบีบให้อยู่ใน 1–5
check('limit ถูกบีบในช่วง 1–5 (0 → 1 · 9 → 5)', () => {
  const levels = M.compute(BARS, NOW).levels;
  const many = { ranking: levels.map((l, i) => ({ id: l.id, rank: i + 1 })) };
  assert.equal(M.validateAiAnswer(many, levels, 0).length, 1);
  assert.equal(M.validateAiAnswer(many, levels, 9).length, 5);
  assert.equal(M.validateAiAnswer(many, levels, 3).length, 3);
});

// 18) คำอธิบายของ AI ถูกตัดที่ 160 ตัวอักษร และ note ถูกส่งต่อ
check('why ตัดที่ 160 ตัวอักษร · note ถูกส่งกลับ', async () => {
  const levels = M.compute(BARS, NOW).levels;
  const long = 'x'.repeat(400);
  const picks = M.validateAiAnswer({ ranking: [{ id: 'PDH', rank: 1, why: long }] }, levels, 3);
  assert.equal(picks[0].why.length, 160);
  assert.equal(M.validateAiAnswer({ ranking: [{ id: 'PDH' }] }, levels, 3)[0].why, '', 'ไม่มี why = สตริงว่าง');
  const res = await M.aiScan({ key: 'k', levels, fetchFn: async () => ({ ok: true, status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ranking: [{ id: 'DH', rank: 1 }], note: 'ok' }) } }] }) }) });
  assert.equal(res.ok, true);
  assert.equal(res.note, 'ok');
  assert.equal(res.shown, levels.length, 'บอกจำนวนระดับที่ส่งไปให้ AI');
});

// 19) aiScan: ไม่มีระดับ / ไม่มีฟังก์ชัน fetch = ไม่ยิง
check('aiScan: ไม่มีระดับ = nolevels · ไม่มี fetch = nofetch', async () => {
  assert.equal((await M.aiScan({ key: 'k', levels: [], fetchFn: async () => ({}) })).error, 'nolevels');
  assert.equal((await M.aiScan({ key: 'k', levels: M.compute(BARS, NOW).levels })).error, 'nofetch');
});

// ---------- ทางเซิร์ฟเวอร์ ai_hl (V4.9.185) ----------
// 28) เซิร์ฟเวอร์ตอบ picks → ไฮไลต์ได้ โดยราคามาจากตารางโค้ดเท่านั้น
check('AI ผ่านเซิร์ฟเวอร์: สำเร็จ · เรียก api=ai_hl · ราคามาจากโค้ด', async () => {
  const r = M.compute(BARS, NOW);
  let seen = null;
  const res = await M.aiServerScan({ levels: r.levels, bars: BARS, tf: '15m', last: r.last, atr: r.atr,
    serverFn: async (api, p) => { seen = { api, p }; return { ok: true, picks: [{ id: 'DH', rank: 1, why: 'high วันนี้' }] }; } });
  assert.equal(seen.api, 'ai_hl');
  assert.equal(res.ok, true);
  assert.equal(res.via, 'server');
  assert.equal(res.picks[0].id, 'DH');
  assert.equal(res.picks[0].price, 4240, 'ราคาต้องมาจากตารางโค้ด');
});

// 29) payload ที่ส่งไปเซิร์ฟเวอร์: ไม่มีคีย์ · levels/bars มาจากโค้ดเท่านั้น
check('payload ไปเซิร์ฟเวอร์: ไม่มีคีย์ · levels ตรงกับที่คำนวณ · bars ≤ AI_BARS', async () => {
  const r = M.compute(BARS, NOW);
  let p = null;
  await M.aiServerScan({ levels: r.levels, bars: BARS, tf: '15m', last: r.last, atr: r.atr,
    serverFn: async (api, body) => { p = body; return { ok: true, picks: [{ id: 'DH', rank: 1 }] }; } });
  assert.equal(/sk-/.test(JSON.stringify(p)), false, 'ห้ามมีคีย์ใน payload');
  assert.equal(JSON.stringify(p.levels.map(l => l.id)), JSON.stringify(r.levels.map(l => l.id)));
  assert.equal(p.bars.length <= M.constants.AI_BARS, true);
  assert.equal(p.tf, '15m');
  assert.equal(typeof p.last, 'number');
  assert.equal('key' in p, false, 'ไม่มีฟิลด์คีย์ใน body');
});

// 30) เซิร์ฟเวอร์เก่า (bad api) + มีคีย์สำรอง → ถอยไปเรียก DeepSeek ตรงแบบเดิม
check('bad api + คีย์สำรอง: fallback ไป DeepSeek ตรง · บอกสาเหตุเดิม · ราคายังจากโค้ด', async () => {
  const r = M.compute(BARS, NOW);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, bars: BARS, key: 'sk-test', limit: 3,
    serverFn: async () => ({ error: 'bad api' }),
    fetchFn: async () => { direct++; return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ranking: [{ id: 'PDH', rank: 1 }] }) } }] }) }; } });
  assert.equal(res.ok, true);
  assert.equal(res.via, 'key');
  assert.equal(res.serverError, 'noapi');
  assert.equal(direct, 1);
  assert.equal(res.picks[0].price, 4210);
});

// 31) เซิร์ฟเวอร์เก่า + ไม่มีคีย์ = แจ้ง noapi และไม่ยิง fetch
check('bad api + ไม่มีคีย์: error noapi · ไม่ยิง fetch เลย', async () => {
  const r = M.compute(BARS, NOW);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, bars: BARS, key: '',
    serverFn: async () => ({ error: 'bad api' }), fetchFn: async () => { direct++; } });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'noapi');
  assert.equal(direct, 0);
});

// 32) id แปลกปลอมจากเซิร์ฟเวอร์ถูกทิ้ง · ราคาที่เซิร์ฟเวอร์แนบมาถูกเมิน
check('เซิร์ฟเวอร์ส่ง id ผี/ราคา: ทิ้ง id ที่ไม่มี · ไม่ใช้ราคาจากคำตอบ', async () => {
  const r = M.compute(BARS, NOW);
  const res = await M.aiServerScan({ levels: r.levels, serverFn: async () => ({ ok: true, picks: [
    { id: 'GHOST', rank: 1, why: 'ผี' }, { id: 'PDH', rank: 2, why: 'กัน', price: 9999 }, { id: 'PDH', rank: 3, why: 'ซ้ำ' }] }) });
  assert.equal(res.ok, true);
  assert.equal(JSON.stringify(res.picks.map(p => p.id)), JSON.stringify(['PDH']));
  assert.equal(res.picks[0].price, 4210, 'ราคามาจากโค้ด ไม่ใช่ 9999');
});

// 33) เซิร์ฟเวอร์ auth / ตอบ HTML / เน็ตหลุด → error สั้น ๆ ไม่ throw
check('เซิร์ฟเวอร์: auth · HTML → server · ไม่ใช่ object → badjson · เน็ตหลุด → network', async () => {
  const r = M.compute(BARS, NOW);
  const call = serverFn => M.aiServerScan({ levels: r.levels, serverFn });
  assert.equal((await call(async () => ({ error: 'auth' }))).error, 'auth');
  assert.equal((await call(async () => ({ error: '<html>Apps Script</html>' }))).error, 'html');
  assert.equal((await call(async () => null)).error, 'badjson');
  assert.equal((await call(async () => { throw new Error('timeout'); })).error, 'network');
});

// 34) เซิร์ฟเวอร์พร้อม = ใช้ก่อนเสมอ แม้มีคีย์สำรอง
check('มีทั้งเซิร์ฟเวอร์และคีย์สำรอง: ใช้เซิร์ฟเวอร์ก่อน (fetch ตรงไม่ถูกเรียก)', async () => {
  const r = M.compute(BARS, NOW);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, key: 'sk-test',
    serverFn: async () => ({ ok: true, picks: [{ id: 'DH', rank: 1 }] }), fetchFn: async () => { direct++; } });
  assert.equal(res.ok, true);
  assert.equal(res.via, 'server');
  assert.equal(direct, 0);
});

// 35) เซิร์ฟเวอร์ไม่เลือกระดับ = ไม่ fallback จ่ายเงินซ้ำ
check('เซิร์ฟเวอร์ตอบ nopick: ไม่ fallback ไปคีย์สำรอง', async () => {
  const r = M.compute(BARS, NOW);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, key: 'sk-test',
    serverFn: async () => ({ ok: true, picks: [] }), fetchFn: async () => { direct++; } });
  assert.equal(res.error, 'nopick');
  assert.equal(direct, 0);
});

// 36) Apps Script ตอบ HTML (ยังไม่ได้ Deploy loader) = เซิร์ฟเวอร์ใช้ไม่ได้ → ไม่มีคีย์ = ไม่ยิง · มีคีย์ = ทางสำรอง
check('HTML: ไม่มีคีย์ = error html ไม่ยิง fetch · มีคีย์ = ถอยไปคีย์สำรอง', async () => {
  const r = M.compute(BARS, NOW);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, key: '',
    serverFn: async () => ({ error: '<!DOCTYPE html><html>Error</html>' }), fetchFn: async () => { direct++; } });
  assert.equal(res.error, 'html');
  assert.equal(direct, 0, 'ไม่มีคีย์ = ห้ามยิง');
  const ok = await M.aiScanAuto({ levels: r.levels, key: 'sk-test',
    serverFn: async () => ({ error: '<!DOCTYPE html>' }),
    fetchFn: async () => { direct++; return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ranking: [{ id: 'DH', rank: 1 }] }) } }] }) }; } });
  assert.equal(ok.ok, true);
  assert.equal(ok.via, 'key');
  assert.equal(direct, 1, 'เซิร์ฟเวอร์ใช้ไม่ได้ + มีคีย์ = ยิงตรง 1 ครั้ง');
});

// 37) เซิร์ฟเวอร์ตอบข้อความปกติ (กำลังวิเคราะห์/กดถี่) + มีคีย์ = ไม่ fallback จ่ายซ้ำ
check('เซิร์ฟเวอร์ตอบข้อความปกติ: error server · เก็บข้อความไว้แสดง · ไม่ fallback', async () => {
  const r = M.compute(BARS, NOW);
  let direct = 0;
  const res = await M.aiScanAuto({ levels: r.levels, key: 'sk-test',
    serverFn: async () => ({ error: 'กำลังวิเคราะห์อยู่ — รอสักครู่แล้วกดใหม่' }), fetchFn: async () => { direct++; } });
  assert.equal(res.error, 'server');
  assert.equal(/กำลังวิเคราะห์/.test(res.message), true, 'ต้องเก็บข้อความจากเซิร์ฟเวอร์ไว้บอกผู้ใช้');
  assert.equal(direct, 0, 'เซิร์ฟเวอร์ทำงานอยู่ = ห้ามยิงตรงซ้ำ');
});

// 38) ซอร์สฝั่งเซิร์ฟเวอร์: ai_hl · แคชผล 120 วิ · ปลด busy · กรอง id · ไม่คืนราคา
check('ai_dash.gs: api=ai_hl · แคชผล 120 วิ · finally ปลด busy · กรอง id · picks ไม่มีราคา', () => {
  const gs = fs.readFileSync(here + '/../scripts/ai_dash.gs', 'utf8');
  assert.equal(/'ai_hl'/.test(gs), true, 'ต้องมี ai_hl ในรายการ api');
  assert.equal(/function aiHL_\(/.test(gs), true, 'ต้องมี aiHL_');
  assert.equal(/DEEPSEEK_API_KEY/.test(gs), true, 'คีย์อยู่ฝั่ง Script properties');
  assert.equal(/cache\.put\(ck, JSON\.stringify\(res\), 120\)/.test(gs), true, 'ต้องแคชผลลัพธ์ 120 วินาที');
  assert.equal(/finally\s*\{\s*cache\.remove\(ck \+ '_busy'\)/.test(gs), true, 'ต้องปลด busy ใน finally');
  assert.equal(/if \(!byId\[id\]/.test(gs), true, 'ต้องกรอง id ที่ไม่มีในรายการทิ้ง');
  assert.equal(/return \{ picks: picks\.slice\(0, want\)\.map\(\(p, i\) => \(\{ id: p\.id, rank: i \+ 1, why: p\.why \}\)\)/.test(gs), true, 'ห้ามคืนราคาจาก AI');
  assert.equal(/\{"picks":\[\{"id":"PDH"/.test(gs), true, 'system prompt ต้องสั่งรูปแบบ picks');
});

// ---------- runtime ปลอม: กราฟ + เมนู ƒx + localStorage ----------
function mkCtx() {
  const calls = [];
  const c = { calls, strokeStyle: '', fillStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
    save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, moveTo() {}, lineTo() {}, stroke() {},
    arc() {}, fill() {}, fillRect() {}, setLineDash() {}, measureText: t => ({ width: String(t).length * 6 }),
    fillText(t, x, y) { calls.push({ t, x, y, c: c.fillStyle }); } };
  return c;
}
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
  const status = makeEl(); status.id = 'hlStatus'; // เทียบเท่า <div id="hlStatus"> ในเมนูจริง
  const ts = { height: () => 30, width: () => 900,
    timeToCoordinate: t => { const i = bars.findIndex(b => b.time === t); return i < 0 ? null : 20 + i * 8; } };
  const px = p => 500 - (p - 4240) * 1.2; // 4240 → 500px · 4195 → 554 · 4255 → 482 (อยู่ใน plotH 570 ทั้งหมด)
  const O = { tf: '15m', displayedTF: '15m', psfx: '_t', adj: 0, tzShift: 7 * 3600, hooks: [],
    series: { priceToCoordinate: px }, markDirty() {}, chartBars: () => bars, chart: { timeScale: () => ts } };
  if (typeof opts.aiCall === 'function') O.aiCall = opts.aiCall; // ทางเซิร์ฟเวอร์ (O.aiCall ใน index.html)
  const win = { OI: O, OI_NEWDEV: opts.newdev !== false, fetch: opts.fetch || (() => { throw new Error('fetch ต้องไม่ถูกเรียก'); }) };
  const document = { hidden: false, getElementById: id => registry.get(id) || null, createElement: makeEl, addEventListener() {} };
  vm.runInContext(code, vm.createContext({ window: win, document,
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    MutationObserver: class { observe() {} }, setInterval: () => 0, setTimeout: () => 0, clearTimeout() {},
    AbortController: class { constructor() { this.signal = {}; } abort() {} }, console }));
  return { api: win.OI_highlow, O, menu, registry, handlers, store, win, busy: () => 0, mkCtx,
    click: hl => handlers.click({ target: { closest: sel => sel === '[data-hl]' ? { dataset: { hl } } : null } }),
    change: (hl, value) => handlers.change({ target: { closest: sel => sel === '[data-hl]' ? { dataset: { hl }, value } : null } }),
    draw: () => { const c = mkCtx(); for (const f of O.hooks) f(c, 900, 600); return c.calls; } };
}

// 20) เมนู ƒx: มีแถวเปิด/ปิด + ปุ่ม AI · เครื่องใหม่ปิดเป็นค่าเริ่ม (กติกา V4.9.29)
check('เมนู ƒx: มีแถว High/Low + ปุ่ม AI สแกน · เครื่องใหม่ปิดเป็นค่าเริ่ม', () => {
  const g = runtime(BARS);
  assert(g.menu.box, 'ต้องมีกล่องในเมนู ƒx');
  assert.equal(/High\/Low วันนี้/.test(g.menu.box.innerHTML), true);
  assert.equal(/AI สแกน/.test(g.menu.box.innerHTML), true);
  assert.equal(/oi_hl/.test(g.menu.box.innerHTML), false, 'ห้ามมีชื่อคีย์ใน HTML');
  assert.equal(JSON.parse(g.store.get('oi_hl_t') || '{"on":false}').on, false, 'ยังไม่บันทึก = ปิด');
});

// 21) เปิด/ปิดจากเมนู + จำค่าต่อเครื่องด้วยคีย์ oi_hl + O.psfx
check('เปิด/ปิดจากเมนู ƒx จำค่าต่อเครื่อง (oi_hl + psfx)', () => {
  const store = new Map();
  const g = runtime(BARS, { store });
  g.click('on');
  assert.equal(JSON.parse(store.get('oi_hl_t')).on, true, 'จำค่าเปิด');
  const again = runtime(BARS, { store: new Map(store), newdev: true });
  assert.equal(JSON.parse(again.store.get('oi_hl_t')).on, true);
  assert.equal(again.O.hooks.length >= 0, true);
  const off = runtime(BARS, { store: new Map([['oi_hl_t', '{"on":false}']]) });
  assert.equal(JSON.parse(off.store.get('oi_hl_t')).on, false);
});

// 22) คีย์ DeepSeek: พิมพ์ในช่อง = เก็บลง localStorage · ปุ่มล้างคีย์ = ลบ
check('คีย์ DeepSeek เก็บใน localStorage ของเครื่อง (oi_hl_key) และล้างได้', () => {
  const g = runtime(BARS);
  g.change('key', 'sk-local-only-not-in-git');
  assert.equal(g.store.get('oi_hl_key'), 'sk-local-only-not-in-git');
  assert.equal(g.registry.get('hlKey'), undefined);
  g.click('keyclear');
  assert.equal(g.store.has('oi_hl_key'), false);
  g.change('key', '   ');
  assert.equal(g.store.has('oi_hl_key'), false, 'ช่องว่าง = ไม่บันทึก');
});

// 23) ไม่มีคีย์ + กด "AI สแกน" = ขึ้นข้อความสั้น ๆ และไม่ยิง request
check('กด AI สแกน ตอนไม่มีคีย์: แจ้งข้อความ ไม่ยิง request ไม่ค้าง', async () => {
  let fetched = 0;
  const g = runtime(BARS, { fetch: () => { fetched++; throw new Error('ห้ามเรียก'); } });
  g.click('on');
  g.click('scan');
  await new Promise(r => setTimeout(r, 10));
  const st = g.registry.get('hlStatus');
  assert(st && /ยังไม่ได้ตั้งคีย์/.test(st.textContent), 'ต้องแจ้งว่ายังไม่ได้ตั้งคีย์ (ได้: ' + (st && st.textContent) + ')');
  assert.equal(fetched, 0, 'ห้ามยิง request เมื่อไม่มีคีย์');
});

// 24) เปิดแล้ววาดป้ายราคาบน overlay: PDH/PDL/H/L + ป้าย H/L ของ swing
check('overlay วาดป้าย PDH/PDL + H/L วันนี้ + ป้าย swing H/L', () => {
  const g = runtime(BARS);
  g.click('on');
  assert.equal(g.O.hooks.length, 1, 'ลงทะเบียนชั้นวาด 1 ชั้น');
  const texts = g.draw().map(x => x.t);
  for (const t of ['PDH 4210.00', 'PDL 4195.00', 'H 4240.00', 'L 4202.00']) {
    assert.equal(texts.includes(t), true, 'ต้องมีป้าย ' + t + ' (ได้: ' + texts.join(' | ') + ')');
  }
  assert.equal(texts.filter(t => t === 'H').length, 1, 'ป้าย H ของ swing');
  assert.equal(texts.filter(t => t === 'L').length, 1, 'ป้าย L ของ swing');
});

// 25) แท่งใหม่วิ่งเข้ามา → high ของวันนี้อัปเดตบนป้ายทันที
check('แท่งใหม่ ⇒ high/low วันนี้อัปเดตสด', () => {
  const bars = BARS.slice();
  const g = runtime(bars);
  g.click('on');
  const before = g.draw().map(x => x.t);
  assert.equal(before.includes('H 4240.00'), true);
  bars.push(bar(S2 + 5400, 4255, 4238, 4250)); // แท่งใหม่ทำ high ใหม่
  const g2 = runtime(bars);
  g2.click('on');
  assert.equal(g2.draw().map(x => x.t).includes('H 4255.00'), true, 'ป้ายต้องขึ้น 4255 หลังมีแท่งใหม่');
});

// 26) ค่าคงที่ของอินดี้ต้องตรงกับเอกสาร (05:00 ไทย · pivot 2 · เก็บ 8 จุด · ส่ง 30 แท่ง)
check('ค่าคงที่: SESSION_START 05:00 · SWING_K 2 · MAX_SWING 8 · AI_BARS 30 · ai_hl + endpoint สำรอง', () => {
  const c = M.constants;
  assert.equal(c.SESSION_START, 5 * 3600);
  assert.equal(c.DAY, 86400);
  assert.equal(c.SWING_K, 2);
  assert.equal(c.MAX_SWING, 8);
  assert.equal(c.AI_BARS, 30);
  assert.equal(c.AI_SERVER, 'ai_hl', 'ทางหลักคือ api=ai_hl ผ่านเซิร์ฟเวอร์แอป');
  assert.equal(c.AI_ENDPOINT, 'https://api.deepseek.com/chat/completions', 'ทางสำรองยังเป็น DeepSeek ตรง');
  assert.equal(typeof c.AI_SYSTEM, 'string');
  assert.equal(/ห้ามใส่ราคา/.test(c.AI_SYSTEM), true, 'คำสั่งระบบต้องห้าม AI ใส่ราคา');
});

// 27) ค่า OHLC ที่ขาดหายต้องไม่ทำให้ทั้งอินดี้เงียบ (แสดงเท่าที่มี)
check('แท่ง OHLC ไม่ครบ: คำนวณต่อได้ ไม่โยน exception', () => {
  const partial = [{ time: T0, high: 4210, low: 4190 }, { time: T0 + 900, high: 4215, low: 4192, close: 4200 }];
  const r = M.compute(partial, T0 + 1800);
  assert.equal(r.ready, true);
  assert.equal(r.today.high, 4215);
  assert.equal(r.atr, null, '2 แท่งยังคำนวณ ATR14 ไม่ได้ = null (ไม่ใช่ NaN/throw)');
  const more = [];
  for (let i = 0; i < 20; i++) more.push(bar(T0 + i * 900, 4200 + i, 4190 + i, 4195 + i));
  assert.equal(Number.isFinite(M.compute(more, T0 + 18000).atr), true, '20 แท่ง = ATR คำนวณได้');
});

// 36) หน้าเว็บจริง: กด AI สแกน → O.aiCall('ai_hl') ไม่ใช่ fetch ตรง · ไม่มีคีย์ก็ทำงาน
check('runtime: กด AI สแกน เรียก O.aiCall(ai_hl) · ไม่มีคีย์ก็ได้ · สถานะบอกเซิร์ฟเวอร์', async () => {
  const apis = [];
  const g = runtime(BARS, { aiCall: async a => { apis.push(a); return { ok: true, picks: [{ id: 'DH', rank: 1, why: 'x' }] }; } });
  g.click('on'); g.click('scan');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(apis[0], 'ai_hl');
  const st = g.registry.get('hlStatus');
  assert(/เซิร์ฟเวอร์/.test(st.textContent), 'สถานะต้องบอกว่าผ่านเซิร์ฟเวอร์ (ได้: ' + st.textContent + ')');
});

// 37) หน้าเว็บจริง: เซิร์ฟเวอร์เก่า + ไม่มีคีย์ → ข้อความบอกสาเหตุตรง ๆ ไม่ใช่ error
check('runtime: bad api = ข้อความบอกสาเหตุบน ƒx (ไม่ใช่ error) และไม่ยิง fetch', async () => {
  let fetched = 0;
  const g = runtime(BARS, { aiCall: async () => ({ error: 'bad api' }), fetch: () => { fetched++; throw new Error('ห้ามเรียก'); } });
  g.click('on'); g.click('scan');
  await new Promise(r => setTimeout(r, 20));
  const st = g.registry.get('hlStatus');
  assert(/Apps Script/.test(st.textContent), 'ต้องบอกว่า Apps Script ยังเก่า (ได้: ' + st.textContent + ')');
  assert.equal(/^error/i.test(st.textContent), false);
  assert.equal(fetched, 0, 'ไม่มีคีย์ = ไม่ยิง fetch ตรง');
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
