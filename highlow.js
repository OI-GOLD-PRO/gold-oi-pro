// V4.9.187 — อินดี้ "Swing High/Low โครงสร้างตลาด · 1 สัปดาห์" + AI จัดอันดับจุด (ผ่านเซิร์ฟเวอร์แอป)
//  V4.9.187: เปลี่ยนจาก H/L ของวัน + PDH/PDL (เส้นแนวนอน) มาเป็น swing high/low ที่เป็นโครงสร้างตลาดล้วน ๆ
//  - ไม่มีเส้นในอินดิ้นี้เลย: ถอด DH/DL ของวันนี้, PDH/PDL ของวันก่อนหน้า และ AI ไม่วาดเส้น —
//    ทุกอย่างเป็นจุด/ป้ายบนกราฟ (วงกลม + ตัวอักษร) เท่านั้น
//  - swing = pivot ที่ยืนยันแล้ว (แท่งปิด k=2 ซ้าย/ขวา) · จัดโครงสร้างเทียบ swing ชนิดเดียวกันก่อนหน้า
//    → HH (high สูงกว่าเดิม) / HL (low สูงกว่าเดิม) / LH (high ต่ำกว่าเดิม) / LL (low ต่ำกว่าเดิม)
//    swing แรกของแต่ละชนิดติดป้าย H / L เฉย ๆ (ยังไม่มีตัวเทียบ)
//  - แสดงเฉพาะ swing ใน 7 วันย้อนหลังของแท่งล่าสุด — นับเวลาของแท่งจริงใน TF ที่เปิดอยู่
//    (ไม่ใช่วันปฏิทินแบบเริ่ม 05:00) · กันรกด้วยการข้ามป้ายที่ชนกัน + จำนวนป้ายสูงสุดต่อหน้าจอ
//  - AI สแกนผ่าน O.aiCall('ai_hl') (คีย์อยู่ฝั่งเซิร์ฟเวอร์ ไม่ต้องกรอก) — AI เลือก/จัดอันดับเฉพาะ id
//    ของจุดที่โค้ดคำนวณแล้ว · ราคาที่ไฮไลต์มาจากตารางของโค้ดเสมอ (validateAiAnswer ทิ้ง id แปลกปลอม
//    และไม่เคยอ่านราคาจากคำตอบของ AI) · ไฮไลต์ = วงแหวน magenta + ป้าย AI1/AI2 ไม่มีเส้น
//  - เซิร์ฟเวอร์ใช้ไม่ได้จริง + มีคีย์สำรองในเครื่อง (oi_hl_key) = ถอยไปเรียก DeepSeek ตรงแบบเดิม
//  - เซิร์ฟเวอร์ตอบข้อความปกติ (กำลังวิเคราะห์/กดถี่/ข้อมูลไม่พอ) = แสดงข้อความนั้น ไม่จ่ายซ้ำ
(function (root) {
  'use strict';

  const DAY = 86400, WEEK = 7 * DAY; // หน้าต่างแสดงผล = 7 วันของแท่งจริง
  const SWING_K = 2;                 // pivot ต้องมีแท่งปิด k แท่งทั้งซ้ายและขวา
  const MAX_LEVELS = 24;             // จุดสูงสุดที่ส่งให้ AI (เซิร์ฟเวอร์รับ ≤30, id ≤12 ตัวอักษร)
  const MAX_LABELS = 20;             // จำนวนป้ายสูงสุดต่อหน้าจอ (จุดยังเห็นครบ)
  const AI_BARS = 30, AI_TIMEOUT = 45000;
  const AI_SERVER = 'ai_hl', AI_SERVER_TIMEOUT = 60000; // ทางหลัก: O.aiCall → Apps Script ?api=ai_hl
  const AI_ENDPOINT = 'https://api.deepseek.com/chat/completions'; // ทางสำรอง: เรียกตรงด้วยคีย์สำรองในเครื่อง
  const AI_MODEL = 'deepseek-chat';

  // ---------- สูตร (บริสุทธิ์ — เทส headless ผ่าน globalThis.OI_highlow) ----------
  function normalize(bars) {
    const map = new Map();
    for (const b of bars || []) {
      if (!b) continue;
      if (!Number.isFinite(b.time) || !Number.isFinite(b.high) || !Number.isFinite(b.low) || b.high < b.low) continue;
      map.set(b.time, { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close });
    }
    return [...map.values()].sort((a, b) => a.time - b.time);
  }

  // ATR(14) แบบ Wilder — ใช้เป็นบริบทให้ AI และเป็นหน่วยวัดระยะ
  function atrOf(bars, n = 14) {
    let sum = 0, count = 0, value = null;
    for (let i = 1; i < bars.length; i++) {
      const b = bars[i], p = bars[i - 1];
      if (!Number.isFinite(b.high) || !Number.isFinite(b.low) || !Number.isFinite(p.close)) continue;
      const tr = Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close));
      if (value === null) { sum += tr; count++; if (count === n) value = sum / n; }
      else value = (value * (n - 1) + tr) / n;
    }
    return value;
  }

  // pivot high/low: สูง/ต่ำกว่าแท่งข้างเคียง k แท่งทั้งสองด้าน (เสมอ/เท่ากัน = ไม่นับ เป็นจุดกำกวม)
  // ผู้เรียกต้องส่งเฉพาะแท่งที่ปิดแล้ว (ตัดแท่งกำลังก่อตัวออก) — swing ที่ได้จึงเป็น swing ที่ยืนยันแล้ว
  function swingsOf(bars, k = SWING_K) {
    const out = [];
    for (let i = k; i + k < bars.length; i++) {
      let isHigh = true, isLow = true;
      for (let j = i - k; j <= i + k; j++) {
        if (j === i) continue;
        if (!(bars[i].high > bars[j].high)) isHigh = false;
        if (!(bars[i].low < bars[j].low)) isLow = false;
      }
      if (isHigh) out.push({ time: bars[i].time, price: bars[i].high, kind: 'H' });
      else if (isLow) out.push({ time: bars[i].time, price: bars[i].low, kind: 'L' });
    }
    return out;
  }

  // โครงสร้างตลาด: เทียบ swing ชนิดเดียวกันกับตัวก่อนหน้า (ทั้งประวัติที่โหลดมา ไม่จำกัดหน้าต่าง 7 วัน)
  //   high: สูงกว่าเดิม = HH · ต่ำกว่า/เท่า = LH   low: ต่ำกว่าเดิม = LL · สูงกว่า/เท่า = HL
  //   swing แรกของชนิดนั้น = H / L (ยังไม่มีตัวเทียบ)
  function structureOf(swings) {
    let prevH = null, prevL = null;
    return (swings || []).map(s => {
      let tag;
      if (s.kind === 'H') {
        tag = prevH === null ? 'H' : (s.price > prevH.price ? 'HH' : 'LH');
        prevH = s;
      } else {
        tag = prevL === null ? 'L' : (s.price < prevL.price ? 'LL' : 'HL');
        prevL = s;
      }
      return { time: s.time, price: s.price, kind: s.kind, tag };
    });
  }

  const idOf = s => (s.kind === 'H' ? 'SH' : 'SL') + s.time; // ≤12 ตัวอักษร (epoch 10 หลัก + 2)

  // เลือกจุดที่จะส่งให้ AI (≤ MAX_LEVELS): จุดใหม่สุดของ H/L + สุดสัปดาห์ (high สูงสุด / low ต่ำสุด) + ที่เหลือใหม่→เก่า
  // จุดที่วาดบนกราฟยังเป็น swings ทั้งหมดในหน้าต่าง — ตัวนี้จำกัดเฉพาะชุดที่ AI เห็น/ไฮไลต์ได้
  function pickLevels(swings) {
    if (!swings.length) return [];
    const keep = new Map();
    const add = s => { if (s && !keep.has(s.id) && keep.size < MAX_LEVELS) keep.set(s.id, s); };
    const highs = swings.filter(s => s.kind === 'H');
    const lows = swings.filter(s => s.kind === 'L');
    add(highs[highs.length - 1]); add(lows[lows.length - 1]);
    let top = null, bottom = null;
    for (const s of highs) if (!top || s.price > top.price) top = s;
    for (const s of lows) if (!bottom || s.price < bottom.price) bottom = s;
    add(top); add(bottom);
    const rest = swings.slice().sort((a, b) => b.time - a.time);
    for (const s of rest) { if (keep.size >= MAX_LEVELS) break; add(s); }
    return [...keep.values()].sort((a, b) => a.time - b.time);
  }

  // คืน swings ในหน้าต่าง 7 วัน (สำหรับวาด) + ตาราง levels (id/ราคา) ที่ AI ได้เห็น
  function compute(bars) {
    const B = normalize(bars);
    const empty = { ready: false, bars: 0, swings: [], levels: [], last: null, atr: null, from: null, to: null, newest: { H: null, L: null }, stats: { highs: 0, lows: 0 } };
    if (!B.length) return empty;
    const lastBar = B[B.length - 1];
    const atr = atrOf(B);
    // swing ใช้แท่งปิดเท่านั้น (ตัดแท่งสุดท้ายที่ยังวิ่งอยู่) — ยืนยันแล้วด้วยแท่งปิด k แท่งทางขวา
    const all = structureOf(swingsOf(B.slice(0, -1), SWING_K));
    const from = lastBar.time - WEEK; // 7 วันย้อนหลังของแท่งล่าสุด (เวลาแท่งจริง ไม่ใช่วันปฏิทิน 05:00)
    const swings = all.filter(s => s.time >= from).map(s => ({ ...s, id: idOf(s) }));
    const last = lastBar.close;
    const levels = pickLevels(swings).map(s => ({
      id: s.id, kind: s.kind === 'H' ? 'SH' : 'SL', struct: s.tag,
      tag: (s.kind === 'H' ? 'Swing High' : 'Swing Low') + ' · ' + s.tag,
      price: s.price, time: s.time
    }));
    for (const l of levels) {
      let touches = 0;
      for (const b of B) if (b.low <= l.price && b.high >= l.price) touches++; // จำนวนแท่งที่ราคาแตะจุดนี้
      l.touches = touches;
      l.dist = Number.isFinite(last) ? last - l.price : null; // + = จุดอยู่ใต้ราคา
    }
    const highs = swings.filter(s => s.kind === 'H');
    const lows = swings.filter(s => s.kind === 'L');
    return {
      ready: true, bars: B.length, last, atr, from, to: lastBar.time, swings, levels,
      newest: { H: highs.length ? highs[highs.length - 1].id : null, L: lows.length ? lows[lows.length - 1].id : null },
      stats: { highs: highs.length, lows: lows.length }
    };
  }

  // ---------- AI (DeepSeek) ----------
  const AI_SYSTEM = [
    'คุณเป็นผู้ช่วยจัดอันดับ "จุด swing high/low ที่เป็นโครงสร้างตลาด" ของ XAUUSD (ทองคำ) ให้เทรดเดอร์',
    'คุณได้รับข้อมูลที่ระบบคำนวณมาแล้วเท่านั้น: แท่งเทียนล่าสุด และรายการจุด swing (levels) พร้อม id และป้ายโครงสร้าง (HH/HL/LH/LL)',
    'หน้าที่: จัดอันดับว่าจุดไหนสำคัญที่สุดตอนนี้ (rank 1 = สำคัญสุด) จากข้อมูลที่ให้',
    'กติกาเด็ดขาด:',
    '1) เลือกได้เฉพาะ id ที่อยู่ในรายการ levels ที่ให้มา ห้ามสร้าง id ใหม่',
    '2) ห้ามใส่ราคาในคำตอบ ห้ามคำนวณหรือเดาราคาใหม่ — ระบบใช้ราคาของ id ที่เลือกเอง',
    '3) เหตุผลสั้นไม่เกิน 80 ตัวอักษร อ้างข้อมูลที่ให้ (dist, touches, atr14, ป้าย HH/HL/LH/LL)',
    '4) ถ้าไม่มีจุดที่ควรไฮไลต์ ให้ ranking เป็น []',
    '5) ตอบเป็น JSON เท่านั้น รูปแบบ {"ranking":[{"id":"SH1700000000","rank":1,"why":"..."}],"note":"..."}'
  ].join('\n');

  const stamp = t => new Date(t * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const r2 = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

  // ข้อมูลที่จะส่งขึ้น API (แยกออกมาให้เทสต์ตรวจได้ว่าไม่มีอะไรเกินจากที่โค้ดคำนวณ)
  function aiBody(ctx, limit) {
    return {
      symbol: 'XAUUSD',
      tf: ctx.tf || null,
      window: '7d swings',
      last: r2(ctx.last),
      atr14: r2(ctx.atr),
      want: limit,
      levels: (ctx.levels || []).map(l => ({ id: l.id, kind: l.kind, tag: l.tag, price: r2(l.price), dist: r2(l.dist), touches: l.touches })),
      bars: (ctx.bars || []).slice(-AI_BARS).map(b => [stamp(b.time), r2(b.open), r2(b.high), r2(b.low), r2(b.close)])
    };
  }

  // body ที่ส่งขึ้น API — ไม่มีคีย์อยู่ในนี้ (คีย์ไปกับ header เท่านั้น)
  function aiPayload(ctx, limit) {
    const body = aiBody(ctx, limit);
    return {
      model: ctx.model || AI_MODEL,
      temperature: 0.2,
      max_tokens: 800,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: AI_SYSTEM },
        { role: 'user', content: 'ข้อมูลล่าสุด (bars = [เวลาไทย, open, high, low, close]):\n' + JSON.stringify(body) + '\n\nจัดอันดับไม่เกิน ' + limit + ' จุด จาก id ที่มีอยู่เท่านั้น' }
      ]
    };
  }

  // คำตอบ AI → รายการที่ไฮไลต์ได้ · ราคาอ่านจาก levels ของโค้ดเท่านั้น (ไม่เคยอ่านฟิลด์ price ของ AI)
  function validateAiAnswer(answer, levels, limit) {
    const byId = new Map((levels || []).map(l => [l.id, l]));
    const rows = Array.isArray(answer && answer.ranking) ? answer.ranking : [];
    const seen = new Set(), out = [];
    for (const row of rows) {
      const raw = row && row.id;
      const id = typeof raw === 'string' ? raw : (typeof raw === 'number' ? String(raw) : '');
      const lv = byId.get(id);
      if (!lv || seen.has(id)) continue; // id ที่ไม่มีในรายการ = ทิ้ง
      seen.add(id);
      const rank = Number(row.rank);
      out.push({
        id, price: lv.price, kind: lv.kind, tag: lv.tag, time: lv.time,
        rank: Number.isFinite(rank) ? rank : out.length + 1,
        why: typeof row.why === 'string' ? row.why.slice(0, 160) : ''
      });
    }
    out.sort((a, b) => a.rank - b.rank);
    const cap = Math.max(1, Math.min(5, Number.isFinite(limit) ? limit : 3));
    return out.slice(0, cap).map((p, i) => ({ ...p, rank: i + 1 }));
  }

  async function aiScan(input) {
    const o = input || {};
    if (!o.key) return { ok: false, error: 'nokey' };
    if (!Array.isArray(o.levels) || !o.levels.length) return { ok: false, error: 'nolevels' };
    if (typeof o.fetchFn !== 'function') return { ok: false, error: 'nofetch' };
    const limit = Math.max(1, Math.min(5, Number(o.limit) || 3));
    const body = aiPayload({ ...o, model: o.model }, limit);
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), o.timeout || AI_TIMEOUT) : null;
    let res;
    try {
      res = await o.fetchFn(o.endpoint || AI_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + o.key },
        body: JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined
      });
    } catch (e) {
      if (timer) clearTimeout(timer);
      return { ok: false, error: 'network', message: String((e && e.message) || e) };
    }
    if (timer) clearTimeout(timer);
    const status = res && res.status;
    if (status === 401 || status === 403) return { ok: false, error: 'auth' };
    if (!res || !res.ok) return { ok: false, error: 'http', status };
    let text = '';
    try { text = await res.text(); } catch (e) { return { ok: false, error: 'badjson' }; }
    let json = null;
    try { json = JSON.parse(text); } catch (e) { return { ok: false, error: 'badjson' }; }
    const content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
    if (!content) return { ok: false, error: 'empty' };
    let answer = null;
    try { answer = JSON.parse(content); } catch (e) { return { ok: false, error: 'badanswer' }; }
    const picks = validateAiAnswer(answer, o.levels, limit);
    if (!picks.length) return { ok: false, error: 'nopick' };
    return { ok: true, picks, note: typeof answer.note === 'string' ? answer.note.slice(0, 200) : '', shown: o.levels.length, via: 'key' };
  }

  // ---------- AI ผ่านเซิร์ฟเวอร์ของแอป (?api=ai_hl → DeepSeek ด้วยคีย์ฝั่งเซิร์ฟเวอร์) ----------
  // ไม่มีคีย์ใน payload · คำตอบต้องเป็น {ok, picks:[{id,rank,why}]} — id ถูกกรองซ้ำที่ฝั่งแอปด้วย validateAiAnswer
  async function aiServerScan(input) {
    const o = input || {};
    if (!Array.isArray(o.levels) || !o.levels.length) return { ok: false, error: 'nolevels' };
    if (typeof o.serverFn !== 'function') return { ok: false, error: 'noserver' };
    const limit = Math.max(1, Math.min(5, Number(o.limit) || 3));
    const payload = aiBody({ ...o }, limit);
    let json;
    try { json = await o.serverFn(AI_SERVER, payload, o.timeout || AI_SERVER_TIMEOUT); }
    catch (e) { return { ok: false, error: 'network', message: String((e && e.message) || e) }; }
    if (!json || typeof json !== 'object') return { ok: false, error: 'badjson' };
    const err = typeof json.error === 'string' ? json.error.trim() : '';
    if (err) {
      // แอปไม่รู้จัก api นี้ = Apps Script ฝั่งเจ้าของยังโหลด .gs เก่า (loader แคช ≤5 นาที)
      if (/bad api/i.test(err)) return { ok: false, error: 'noapi', message: err };
      if (/^auth$/i.test(err)) return { ok: false, error: 'auth', message: err };
      if (/^\s*</.test(err) || /<!doctype/i.test(err)) return { ok: false, error: 'html', message: err.slice(0, 160) }; // Apps Script ตอบหน้า HTML = ยังไม่ได้ Deploy loader
      return { ok: false, error: 'server', message: err.slice(0, 160) }; // ข้อความไทยจากเซิร์ฟเวอร์ (กำลังวิเคราะห์/กดถี่/ข้อมูลไม่พอ)
    }
    const rows = Array.isArray(json.picks) ? json.picks : [];
    const picks = validateAiAnswer({ ranking: rows }, o.levels, limit);
    if (!picks.length) return { ok: false, error: 'nopick' };
    return { ok: true, picks, note: typeof json.note === 'string' ? json.note.slice(0, 200) : '', shown: o.levels.length, cached: !!json.cached, via: 'server' };
  }

  // เซิร์ฟเวอร์ก่อน · ถ้าเซิร์ฟเวอร์ไม่พร้อมและมีคีย์สำรอง → ทางเดิม (DeepSeek ตรง)
  // 'nopick' ไม่ fallback (เซิร์ฟเวอร์ทำงานแล้วแต่ไม่เลือกจุด = ไม่จ่ายเงินซ้ำ)
  // fallback เฉพาะกรณีเซิร์ฟเวอร์ "ใช้ไม่ได้จริง" — 'server' (ข้อความปกติ เช่น กำลังวิเคราะห์/กดถี่) ไม่ fallback = ไม่จ่ายเงินซ้ำ
  const AI_FALLBACK = { noapi: 1, network: 1, html: 1, badjson: 1, auth: 1 };
  async function aiScanAuto(input) {
    const o = input || {};
    if (typeof o.serverFn !== 'function') return o.key ? aiScan(o) : { ok: false, error: 'nokey' };
    const s = await aiServerScan(o);
    if (s.ok || !AI_FALLBACK[s.error]) return s;
    if (!o.key) return s;
    const d = await aiScan(o);
    return d.ok ? { ...d, via: 'key', serverError: s.error } : { ...d, serverError: s.error };
  }

  const api = {
    normalize, atrOf, swingsOf, structureOf, pickLevels, compute, aiBody, aiPayload, validateAiAnswer, aiScan, aiServerScan, aiScanAuto,
    constants: { DAY, WEEK, SWING_K, MAX_LEVELS, MAX_LABELS, AI_BARS, AI_SERVER, AI_SERVER_TIMEOUT, AI_ENDPOINT, AI_MODEL, AI_SYSTEM }
  };
  root.OI_highlow = api;
  if (typeof module === 'object' && module.exports) module.exports = api;

  const O = root.OI;
  if (!O || !O.chart) return; // headless (เทสต์) = จบที่สูตร

  // ---------- ค่าตั้งต่อเครื่อง ----------
  const KEY = 'oi_hl' + (O.psfx || '');
  const KEY_AI = 'oi_hl_key'; // คีย์ AI ใช้ร่วมทุก pane ในเครื่องเดียว
  const cfg = { on: !root.OI_NEWDEV, limit: 3 }; // V4.9.29: เครื่องใหม่ปิดเป็นค่าเริ่ม
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  cfg.on = cfg.on === true;
  cfg.limit = Math.max(1, Math.min(5, Math.round(Number(cfg.limit) || 3)));
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ on: cfg.on, limit: cfg.limit })); } catch (e) {} };
  const getKey = () => { try { return String(localStorage.getItem(KEY_AI) || '').trim(); } catch (e) { return ''; } };

  const $ = id => document.getElementById(id);
  let view = null, picks = null, picksTf = '', busy = false, hooked = false, sig = '', note = '', shown = '';

  const FONT = '600 10px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
  const FONT_AI = '700 9px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';

  function redraw() {
    try { if (typeof O.markDirty === 'function') O.markDirty(); } catch (e) {}
  }

  // ---------- วาดบน overlay canvas (O.hooks ชั้นเดียวกับแถบ OI) — จุด/ป้ายเท่านั้น ไม่มีเส้น ----------
  function paint(c, w, h) {
    if (!cfg.on || !view || !view.ready || !O.series || !O.chart) return;
    const ts = O.chart.timeScale();
    const plotH = Math.max(0, h - (typeof ts.height === 'function' ? ts.height() : 0));
    const plotW = Math.max(0, Math.min(w, typeof ts.width === 'function' ? ts.width() : w));
    if (!(plotH > 0) || !(plotW > 0)) return;
    const yOf = p => { try { return O.series.priceToCoordinate(p); } catch (e) { return null; } };
    const xOf = t => { try { return ts.timeToCoordinate(t); } catch (e) { return null; } };

    c.save();
    c.beginPath(); c.rect(0, 0, plotW, plotH); c.clip();
    c.font = FONT; c.textBaseline = 'middle';

    // 1) จุด swing ที่อยู่ในจอ (จุดเล็ก ๆ ไม่มีเส้น) — ห่างกัน < 3px ไม่ต้องซ้ำ
    const dots = [];
    let lastXH = -99, lastXL = -99;
    for (const s of view.swings) {
      const x = xOf(s.time), y = yOf(s.price);
      if (x === null || !Number.isFinite(x) || x < -12 || x > plotW + 12) continue;
      if (y === null || !Number.isFinite(y) || y < -6 || y > plotH + 6) continue;
      dots.push({ s, x, y });
      const px = s.kind === 'H' ? lastXH : lastXL;
      if (Math.abs(x - px) < 3) continue;
      if (s.kind === 'H') lastXH = x; else lastXL = x;
      c.fillStyle = s.kind === 'H' ? '#ff9f43' : '#4dabf7';
      c.beginPath(); c.arc(x, s.kind === 'H' ? y - 2 : y + 2, 2, 0, Math.PI * 2); c.fill();
    }

    // 2) ป้ายโครงสร้าง H/HH/LH/L — ใหม่สุดได้ที่ก่อน, ป้ายที่ชนกันถูกข้าม, ไม่เกิน MAX_LABELS ต่อจอ
    const list = dots.slice().sort((a, b) => b.s.time - a.s.time);
    const placed = [];
    let count = 0;
    for (const d of list) {
      if (count >= MAX_LABELS) break;
      const isHigh = d.s.kind === 'H';
      const withPrice = d.s.id === view.newest.H || d.s.id === view.newest.L;
      const text = withPrice ? d.s.tag + ' ' + d.s.price.toFixed(2) : d.s.tag;
      const tw = c.measureText(text).width;
      const bx = Math.max(3, Math.min(d.x - tw / 2, plotW - tw - 3));
      // ป้ายของใหม่สุดชนกับป้ายเก่า → เลื่อนขึ้น/ลงทีละขั้น 12px แทนการทิ้งป้าย
      let hit = null;
      for (const step of (isHigh ? [0, -12, -24, 12] : [0, 12, 24, -12])) {
        const yy = (isHigh ? d.y - 10 : d.y + 10) + step;
        if (yy < 8 || yy > plotH - 8) continue;
        const box = { x: bx - 2, y: yy - 6, w: tw + 4, h: 12 };
        if (placed.some(p => !(box.x + box.w < p.x || box.x > p.x + p.w || box.y + box.h < p.y || box.y > p.y + p.h))) continue;
        hit = { yy, box };
        break;
      }
      if (!hit) continue;
      placed.push(hit.box);
      c.fillStyle = 'rgba(11,16,32,.78)';
      c.fillRect(hit.box.x, hit.box.y, hit.box.w, hit.box.h);
      c.textAlign = 'left';
      c.fillStyle = isHigh ? '#ffb066' : '#7cc4ff';
      c.fillText(text, bx, hit.yy);
      count++;
    }

    // 3) จุดที่ AI เลือก — วงแหวน magenta + ป้าย AI1/AI2 (ไม่มีเส้น)
    if (picks && picks.length) {
      picks.forEach((p, i) => {
        const s = view.swings.find(x => x.id === p.id);
        if (!s) return;
        const x = xOf(s.time), y = yOf(s.price);
        if (x === null || !Number.isFinite(x) || x < -8 || x > plotW + 8) return;
        if (y === null || !Number.isFinite(y) || y < 0 || y > plotH) return;
        const cy = s.kind === 'H' ? y - 2 : y + 2;
        c.strokeStyle = '#ff3fb4'; c.lineWidth = 1.5;
        c.beginPath(); c.arc(x, cy, 6.5, 0, Math.PI * 2); c.stroke();
        const chip = 'AI' + (i + 1);
        c.font = FONT_AI;
        const cw = c.measureText(chip).width + 6;
        const cx = Math.min(Math.max(2, x + 8), plotW - cw - 2);
        const ty = s.kind === 'H' ? y - 22 : y + 12;
        if (ty >= 2 && ty <= plotH - 12) {
          c.fillStyle = 'rgba(255,63,180,.95)';
          c.fillRect(cx, ty, cw, 11);
          c.fillStyle = '#0b1020';
          c.textAlign = 'left';
          c.fillText(chip, cx + 3, ty + 6);
        }
        c.font = FONT;
      });
    }
    c.restore();
  }

  function ensureHook() {
    if (hooked) return;
    const hooks = O.hooks || O.bgHooks;
    if (!hooks || typeof hooks.push !== 'function') return;
    hooks.push(paint);
    hooked = true;
  }

  // ---------- รีเฟรช ----------
  function setStatus(msg, persist) {
    showStatus(msg);
    if (persist) note = msg;
  }
  function showStatus(msg) {
    shown = msg;
    const el = $('hlStatus');
    if (el) el.textContent = msg;
  }
  function baseStatus() {
    if (!view || !view.ready) return 'ยังไม่มีแท่งราคาบนกราฟ';
    if (!view.swings.length) return 'ยังไม่พบ swing ที่ยืนยันแล้วใน 7 วันล่าสุด (ต้องมีแท่งปิดอย่างน้อย ' + (SWING_K * 2 + 1) + ' แท่ง)';
    return 'Swing 7 วัน: H ' + view.stats.highs + ' · L ' + view.stats.lows + ' · HH/HL/LH/LL เทียบ swing ชนิดเดียวกันก่อนหน้า · แสดงเฉพาะป้ายที่ไม่ชนกัน';
  }
  function syncStatus() {
    if (!cfg.on) { showStatus(''); return; }
    showStatus(note || baseStatus());
  }

  function refresh() {
    if (!cfg.on) {
      if (view || picks) { view = null; picks = null; redraw(); }
      showStatus('');
      return;
    }
    if (document.hidden) return;
    ensureHook();
    const bars = O.chartBars ? O.chartBars() : [];
    const id = [O.tf, O.displayedTF, bars.length, bars[0] && bars[0].time,
      bars.length ? bars[bars.length - 1].time : '', bars.length ? bars[bars.length - 1].high : '',
      bars.length ? bars[bars.length - 1].low : '', bars.length ? bars[bars.length - 1].close : '', O.adj].join('|');
    if (id !== sig) {
      sig = id;
      if (O.tf !== picksTf) { picks = null; picksTf = O.tf; if (note) note = ''; const pk = $('hlPicks'); if (pk) pk.textContent = ''; }
      view = compute(bars);
      syncStatus();
    } else if (note) {
      showStatus(note); // คงข้อความ AI ไว้จนกว่าข้อมูลจะเปลี่ยน
    }
    if (hooked && !view) syncStatus();
    redraw();
  }

  const AI_ERR = {
    nokey: 'ยังไม่ได้ตั้งคีย์สำรอง และหน้านี้เรียกเซิร์ฟเวอร์ AI ไม่ได้ — ไม่ได้ยิง request',
    noserver: 'หน้านี้ไม่มีทางเรียกเซิร์ฟเวอร์ AI — ใส่คีย์สำรองในช่องด้านบนถ้าจะใช้ AI',
    noapi: 'เซิร์ฟเวอร์แอปยังไม่รู้จัก AI ของอินดิ้นี้ (Apps Script ยังเก่า — รอ ≤5 นาทีหลังอัปเดต) หรือใส่คีย์สำรอง',
    nolevels: 'ยังไม่มีจุด swing ให้ AI จัดอันดับ (ต้องมีแท่งปิดอย่างน้อย ' + (SWING_K * 2 + 1) + ' แท่งใน 7 วัน)',
    nofetch: 'เบราว์เซอร์นี้เรียก fetch ไม่ได้',
    network: 'ต่อเซิร์ฟเวอร์ AI ของแอปไม่ได้ (เน็ต/หมดเวลา) — ลองใหม่',
    auth: 'รหัสเข้าแอปไม่ถูกต้องหรือหมดอายุ — AI ผ่านเซิร์ฟเวอร์ใช้ไม่ได้ (คีย์สำรองยังใช้ได้)',
    html: 'เซิร์ฟเวอร์ตอบเป็นหน้า HTML — Apps Script ยังไม่ได้ Deploy loader.gs เวอร์ชันใหม่',
    server: 'เซิร์ฟเวอร์ AI ของแอปตอบข้อผิดพลาด',
    http: 'DeepSeek ตอบผิดพลาด (HTTP)',
    badjson: 'เซิร์ฟเวอร์ AI ตอบไม่ใช่ JSON',
    empty: 'DeepSeek ไม่ได้ส่งคำตอบกลับมา',
    badanswer: 'คำตอบ AI ไม่ใช่ JSON ตามรูปแบบ — ไม่ไฮไลต์อะไร',
    nopick: 'AI ไม่ได้เลือกจุดใด (หรือเลือก id ที่ไม่มีในรายการ) — ไม่ไฮไลต์อะไร'
  };
  const clock = () => { const d = new Date(Date.now() + 7 * 3600e3); return d.toISOString().slice(11, 16); };
  const picksText = () => (picks || []).map((p, i) => (i + 1) + '. ' + p.tag + ' ' + p.price.toFixed(2) + ' — ' + p.why).join('\n');

  async function doScan() {
    if (busy) return;
    const key = getKey();
    const serverFn = typeof O.aiCall === 'function' ? (a, payload, ms) => O.aiCall(a, payload, ms) : null;
    if (!serverFn && !key) { setStatus(AI_ERR.nokey, true); return; } // ไม่มีทางไหนใช้ได้ = ไม่ยิง request
    if (!view || !view.ready || !view.levels.length) { setStatus(AI_ERR.nolevels, true); return; }
    busy = true;
    setStatus(serverFn ? 'AI กำลังจัดอันดับจุด swing ผ่านเซิร์ฟเวอร์…' : 'AI กำลังจัดอันดับด้วยคีย์สำรอง…', true);
    const bars = O.chartBars ? O.chartBars() : [];
    const res = await aiScanAuto({
      key, serverFn, levels: view.levels, bars, tf: O.tf, last: view.last, atr: view.atr, limit: cfg.limit,
      fetchFn: typeof root.fetch === 'function' ? root.fetch.bind(root) : null
    });
    busy = false;
    if (!res.ok) { setStatus(res.error === 'server' && res.message ? 'เซิร์ฟเวอร์ AI: ' + res.message : (AI_ERR[res.error] || ('AI ผิดพลาด: ' + (res.message || res.error))), true); return; }
    picks = res.picks; picksTf = O.tf;
    const via = res.via === 'server' ? 'เซิร์ฟเวอร์' : 'คีย์สำรอง';
    setStatus('AI เลือก ' + picks.length + ' จาก ' + res.shown + ' จุด (' + via + (res.cached ? ' · ผลเดิม' : '') + ') · ' + clock(), true);
    const pk = $('hlPicks');
    if (pk) { pk.style.whiteSpace = 'pre-line'; pk.textContent = picksText(); }
    redraw();
  }

  // ---------- แถวในเมนู ƒx (แบบเดียวกับ momentum-arrow.js) ----------
  function section() {
    const d = document.createElement('div');
    d.id = 'hlBox'; d.className = 'gsbox';
    d.innerHTML =
      '<div class="row"><button type="button" class="gsb' + (cfg.on ? ' on' : '') + '" data-hl="on" aria-pressed="' + cfg.on + '">' +
      '<i style="background:#ff9f43"></i>Swing High/Low โครงสร้างตลาด · 1 สัปดาห์</button></div>' +
      '<div class="row ps"><label>AI ไฮไลต์ (จุด)<input type="number" min="1" max="5" value="' + cfg.limit + '" data-hl="limit"></label>' +
      '<button type="button" class="gsb" data-hl="scan">AI สแกน (เซิร์ฟเวอร์)</button></div>' +
      '<div class="row ps"><label style="flex:1">คีย์สำรอง (ไม่ต้องใส่ ถ้าเซิร์ฟเวอร์ใช้ได้)<input type="password" data-hl="key" placeholder="sk-… (ทางสำรองเท่านั้น)" autocomplete="off" spellcheck="false" style="width:100%"></label>' +
      '<button type="button" class="gsb" data-hl="keyclear">ล้างคีย์</button></div>' +
      '<div class="gsinfo">Swing High/Low = pivot ที่ยืนยันแล้ว (แท่งปิด 2 ซ้าย/ขวา) · โครงสร้าง HH/HL/LH/LL เทียบ swing ชนิดเดียวกันก่อนหน้า<br>' +
      'แสดงเฉพาะ 7 วันย้อนหลังของแท่งล่าสุด (เวลาแท่งจริงของ TF ที่เปิดอยู่) · อินดิ้นี้ไม่มีเส้นเลย — ป้ายที่ชนกันถูกข้าม<br>' +
      'AI สแกนวิ่งผ่านเซิร์ฟเวอร์แอป (คีย์อยู่ฝั่งเซิร์ฟเวอร์ ไม่ต้องกรอก) · ไฮไลต์เฉพาะจุด ไม่วาดเส้น · AI เลือกได้เฉพาะ id ที่โค้ดคำนวณ (ไม่มีราคาจาก AI)</div>' +
      '<div class="gsinfo" id="hlStatus" role="status"></div>' +
      '<div class="gsinfo" id="hlPicks"></div>';
    return d;
  }
  function mount() {
    const menu = $('indMenu');
    if (!menu || menu.hidden || $('hlBox')) return;
    const box = section(), anchor = menu.querySelector('.t');
    if (anchor) anchor.after(box); else menu.prepend(box);
    const st = $('hlStatus');
    if (st) st.textContent = note || shown || '';
    const pk = $('hlPicks');
    if (pk && picks) { pk.style.whiteSpace = 'pre-line'; pk.textContent = picksText(); }
  }
  const menu = $('indMenu');
  if (menu) {
    new MutationObserver(() => mount()).observe(menu, { childList: true });
    menu.addEventListener('click', e => {
      const button = e.target.closest('[data-hl]');
      if (!button) return;
      const act = button.dataset.hl;
      if (act === 'on') {
        cfg.on = !cfg.on; save(); $('hlBox') && $('hlBox').remove(); mount();
        sig = ''; refresh();
      } else if (act === 'scan') {
        void doScan();
      } else if (act === 'keyclear') {
        try { localStorage.removeItem(KEY_AI); } catch (err) {}
        setStatus('ล้างคีย์สำรองแล้ว', true);
      }
    });
    menu.addEventListener('change', e => {
      const input = e.target.closest('[data-hl]');
      if (!input) return;
      if (input.dataset.hl === 'limit') {
        const n = Math.max(1, Math.min(5, Math.round(Number(input.value) || 3)));
        cfg.limit = n; input.value = n; save();
      } else if (input.dataset.hl === 'key') {
        const v = String(input.value || '').trim();
        try { if (v) localStorage.setItem(KEY_AI, v); else localStorage.removeItem(KEY_AI); } catch (err) {}
        input.value = '';
        setStatus(v ? 'บันทึกคีย์สำรองในเครื่องนี้แล้ว' : 'ล้างคีย์สำรองแล้ว', true);
      }
    });
    mount();
  }

  if (typeof setInterval === 'function') setInterval(refresh, 1200);
  refresh();
})(typeof window === 'undefined' ? globalThis : window);
