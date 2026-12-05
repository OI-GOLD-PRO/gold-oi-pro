// V4.9.186 — อินดี้ "High/Low วันนี้ + PDH/PDL + Swing H/L" พร้อม AI จัดอันดับแนวราคา (ผ่านเซิร์ฟเวอร์แอป)
//  - High/Low ของวันเทรดปัจจุบัน (เริ่ม 05:00 น. เวลาไทย แบบเดียวกับ tpo.js) + PDH/PDL ของวันก่อนหน้า
//    วาดเป็นเส้นแนวนอนพร้อมป้ายราคาทางขวา · อัปเดตสดทุกแท่ง (รวมแท่งที่ยังไม่ปิด)
//  - จุด swing high/low ล่าสุด (pivot 2 แท่งซ้าย/ขวา, ใช้แท่งปิดเท่านั้น) ติดป้าย H/L
//  - ปุ่ม "AI สแกน" วิ่งผ่านเซิร์ฟเวอร์ของแอป (O.aiCall → Apps Script ?api=ai_hl) — คีย์อยู่ฝั่งเซิร์ฟเวอร์
//    ไม่ต้องกรอกคีย์ในมือถือ/เครื่องใหม่ · ส่งเฉพาะระดับที่โค้ดคำนวณแล้ว + แท่งล่าสุด 30 แท่ง
//    กติกาแข็ง: AI ตอบได้แค่ id ที่มีอยู่ในรายการ · ราคาที่ไฮไลต์มาจากตารางของโค้ดเสมอ
//    (validateAiAnswer ทิ้ง id แปลกปลอมและไม่เคยอ่านราคาจากคำตอบของ AI)
//    เซิร์ฟเวอร์ยังเก่า (bad api) หรือใช้ไม่ได้ + มีคีย์สำรองในเครื่อง = ถอยไปเรียก DeepSeek ตรงแบบเดิม
//  - เซิร์ฟเวอร์ใช้ไม่ได้ + ไม่มีคีย์สำรอง = วาด high/low ครบตามปกติ · ปุ่ม AI แจ้งสาเหตุสั้น ๆ และไม่ยิง request
//  - คีย์สำรองเก็บใน localStorage ของเครื่องผู้ใช้ (oi_hl_key) เท่านั้น — ไม่อยู่ในโค้ด/รีโป
//  V4.9.186: ฝั่ง .gs แคชผล 120 วินาที (กดซ้ำไม่จ่ายซ้ำ) · เซิร์ฟเวอร์ตอบข้อความปกติ (กำลังวิเคราะห์/กดถี่) ไม่ fallback ไปคีย์สำรอง · HTML แยกข้อความ
(function (root) {
  'use strict';

  const DAY = 86400, SESSION_START = 5 * 3600; // วันเทรดเริ่ม 05:00 น. เวลาไทย
  const SWING_K = 2, MAX_SWING = 8, AI_BARS = 30, AI_TIMEOUT = 45000;
  const AI_SERVER = 'ai_hl', AI_SERVER_TIMEOUT = 60000; // ทางหลัก: O.aiCall → Apps Script ?api=ai_hl (คีย์อยู่ฝั่งเซิร์ฟเวอร์)
  const AI_ENDPOINT = 'https://api.deepseek.com/chat/completions'; // ทางสำรอง: เรียกตรงด้วยคีย์สำรองในเครื่อง
  const AI_MODEL = 'deepseek-chat';

  // ---------- สูตร (บริสุทธิ์ — เทส headless ผ่าน globalThis.OI_highlow) ----------
  const sessionOf = time => Math.floor((time - SESSION_START) / DAY) * DAY + SESSION_START;

  function normalize(bars) {
    const map = new Map();
    for (const b of bars || []) {
      if (!b) continue;
      if (!Number.isFinite(b.time) || !Number.isFinite(b.high) || !Number.isFinite(b.low) || b.high < b.low) continue;
      map.set(b.time, { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close });
    }
    return [...map.values()].sort((a, b) => a.time - b.time);
  }

  function daysOf(bars) {
    const days = new Map();
    for (const b of bars) {
      const start = sessionOf(b.time);
      let d = days.get(start);
      if (!d) days.set(start, d = { start, high: -Infinity, low: Infinity, highTime: null, lowTime: null, first: b.time, last: b.time, n: 0 });
      if (b.high > d.high) { d.high = b.high; d.highTime = b.time; }
      if (b.low < d.low) { d.low = b.low; d.lowTime = b.time; }
      if (b.time < d.first) d.first = b.time;
      if (b.time > d.last) d.last = b.time;
      d.n++;
    }
    return days;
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

  // คืนทุกอย่างที่วาดได้ + ตาราง levels (id/ราคา) ที่ AI ได้เห็น
  function compute(bars, now) {
    const B = normalize(bars);
    const empty = { ready: false, bars: 0, sessions: 0, today: null, prev: null, swings: [], levels: [], last: null, atr: null, nowSession: null, current: null };
    if (!B.length) return empty;
    const days = daysOf(B);
    const starts = [...days.keys()].sort((a, b) => a - b);
    const nowSession = Number.isFinite(now) ? sessionOf(now) : null;
    // วันปัจจุบัน = เซสชันของ "ตอนนี้" ถ้ามีแท่ง · ถ้ายังไม่มี (ตลาดเพิ่งเปิด/ปิด) ใช้เซสชันล่าสุดที่มีแท่ง
    const current = nowSession !== null && days.has(nowSession) ? nowSession : starts[starts.length - 1];
    const today = days.get(current);
    const prevStarts = starts.filter(s => s < current);
    const prev = prevStarts.length ? days.get(prevStarts[prevStarts.length - 1]) : null;
    // swing ใช้แท่งปิดเท่านั้น (ตัดแท่งสุดท้ายที่ยังวิ่งอยู่)
    const swings = swingsOf(B.slice(0, -1)).slice(-MAX_SWING)
      .map((s, i, arr) => ({ ...s, id: (s.kind === 'H' ? 'SH' : 'SL') + (arr.length - i) }));
    const last = B[B.length - 1].close;
    const levels = [];
    const push = lvl => { if (Number.isFinite(lvl.price)) levels.push(lvl); };
    push({ id: 'DH', kind: 'DH', tag: 'High วันนี้', price: today.high, time: today.highTime });
    push({ id: 'DL', kind: 'DL', tag: 'Low วันนี้', price: today.low, time: today.lowTime });
    if (prev) {
      push({ id: 'PDH', kind: 'PDH', tag: 'High วันก่อนหน้า', price: prev.high, time: prev.highTime });
      push({ id: 'PDL', kind: 'PDL', tag: 'Low วันก่อนหน้า', price: prev.low, time: prev.lowTime });
    }
    for (const s of swings) push({ id: s.id, kind: s.kind === 'H' ? 'SH' : 'SL', tag: 'Swing ' + s.kind, price: s.price, time: s.time });
    for (const l of levels) {
      let touches = 0;
      for (const b of B) if (b.low <= l.price && b.high >= l.price) touches++; // จำนวนแท่งที่ราคาแตะระดับนี้
      l.touches = touches;
      l.dist = Number.isFinite(last) ? last - l.price : null; // + = ระดับอยู่ใต้ราคา
    }
    return { ready: true, bars: B.length, sessions: starts.length, today, prev, swings, levels, last, atr: atrOf(B), nowSession, current };
  }

  // ---------- AI (DeepSeek) ----------
  const AI_SYSTEM = [
    'คุณเป็นผู้ช่วยจัดอันดับ "แนวราคา" ของ XAUUSD (ทองคำ) ให้เทรดเดอร์',
    'คุณได้รับข้อมูลที่ระบบคำนวณมาแล้วเท่านั้น: แท่งเทียนล่าสุด และรายการระดับราคา (levels) พร้อม id',
    'หน้าที่: จัดอันดับว่าระดับไหนสำคัญที่สุดตอนนี้ (rank 1 = สำคัญสุด) จากข้อมูลที่ให้',
    'กติกาเด็ดขาด:',
    '1) เลือกได้เฉพาะ id ที่อยู่ในรายการ levels ที่ให้มา ห้ามสร้าง id ใหม่',
    '2) ห้ามใส่ราคาในคำตอบ ห้ามคำนวณหรือเดาราคาใหม่ — ระบบใช้ราคาของ id ที่เลือกเอง',
    '3) เหตุผลสั้นไม่เกิน 80 ตัวอักษร อ้างตัวเลขที่ให้ (dist, touches, atr14, โครงสร้าง swing)',
    '4) ถ้าไม่มีระดับที่ควรไฮไลต์ ให้ ranking เป็น []',
    '5) ตอบเป็น JSON เท่านั้น รูปแบบ {"ranking":[{"id":"PDH","rank":1,"why":"..."}],"note":"..."}'
  ].join('\n');

  const stamp = t => new Date(t * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const r2 = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

  // ข้อมูลที่จะส่งขึ้น API (แยกออกมาให้เทสต์ตรวจได้ว่าไม่มีอะไรเกินจากที่โค้ดคำนวณ)
  function aiBody(ctx, limit) {
    return {
      symbol: 'XAUUSD',
      tf: ctx.tf || null,
      timezone: 'Asia/Bangkok (วันเทรดเริ่ม 05:00)',
      last: r2(ctx.last),
      atr14: r2(ctx.atr),
      want: limit,
      levels: (ctx.levels || []).map(l => ({ id: l.id, tag: l.tag, price: r2(l.price), dist: r2(l.dist), touches: l.touches })),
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
        { role: 'user', content: 'ข้อมูลล่าสุด (bars = [เวลาไทย, open, high, low, close]):\n' + JSON.stringify(body) + '\n\nจัดอันดับไม่เกิน ' + limit + ' ระดับ จาก id ที่มีอยู่เท่านั้น' }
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
  // 'nopick' ไม่ fallback (เซิร์ฟเวอร์ทำงานแล้วแต่ไม่เลือกระดับ = ไม่จ่ายเงินซ้ำ)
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
    sessionOf, normalize, daysOf, atrOf, swingsOf, compute, aiBody, aiPayload, validateAiAnswer, aiScan, aiServerScan, aiScanAuto,
    constants: { DAY, SESSION_START, SWING_K, MAX_SWING, AI_BARS, AI_SERVER, AI_SERVER_TIMEOUT, AI_ENDPOINT, AI_MODEL, AI_SYSTEM }
  };
  root.OI_highlow = api;
  if (typeof module === 'object' && module.exports) module.exports = api;

  const O = root.OI;
  if (!O || !O.chart) return; // headless (เทสต์) = จบที่สูตร

  // ---------- ค่าตั้งต่อเครื่อง ----------
  const KEY = 'oi_hl' + (O.psfx || '');
  const KEY_AI = 'oi_hl_key'; // คีย์ AI ใช้ร่วมทุก pane ในเครื่องเดียว
  const cfg = { on: !root.OI_NEWDEV, swing: true, limit: 3 }; // V4.9.29: เครื่องใหม่ปิดเป็นค่าเริ่ม
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  cfg.on = cfg.on === true;
  cfg.swing = cfg.swing !== false;
  cfg.limit = Math.max(1, Math.min(5, Math.round(Number(cfg.limit) || 3)));
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ on: cfg.on, swing: cfg.swing, limit: cfg.limit })); } catch (e) {} };
  const getKey = () => { try { return String(localStorage.getItem(KEY_AI) || '').trim(); } catch (e) { return ''; } };

  const $ = id => document.getElementById(id);
  let view = null, picks = null, picksTf = '', busy = false, hooked = false, sig = '', note = '', status = '';

  const FONT = '600 10px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
  const nowThai = () => Math.floor(Date.now() / 1000) + (O.tzShift || 7 * 3600);

  function redraw() {
    try { if (typeof O.markDirty === 'function') O.markDirty(); } catch (e) {}
  }

  // ---------- วาดบน overlay canvas (O.hooks ชั้นเดียวกับแถบ OI) ----------
  function paint(c, w, h) {
    if (!cfg.on || !view || !view.ready || !O.series || !O.chart) return;
    const ts = O.chart.timeScale();
    const plotH = Math.max(0, h - (typeof ts.height === 'function' ? ts.height() : 0));
    const plotW = Math.max(0, Math.min(w, typeof ts.width === 'function' ? ts.width() : w));
    if (!(plotH > 0) || !(plotW > 0)) return;
    const yOf = p => { try { return O.series.priceToCoordinate(p); } catch (e) { return null; } };
    const xOf = t => { try { return ts.timeToCoordinate(t); } catch (e) { return null; } };
    const labels = [];
    c.save();
    c.beginPath(); c.rect(0, 0, plotW, plotH); c.clip();
    c.font = FONT; c.textBaseline = 'middle';

    const line = (price, color, width, dash, from, text) => {
      const y = yOf(price);
      if (y === null || !Number.isFinite(y) || y < -2 || y > plotH + 2) return;
      c.strokeStyle = color; c.lineWidth = width; c.setLineDash(dash);
      c.beginPath(); c.moveTo(Math.max(0, from), y); c.lineTo(plotW, y); c.stroke();
      c.setLineDash([]);
      if (text) labels.push({ y, color, text });
    };

    // PDH/PDL วันก่อนหน้า — เส้นเต็มความกว้าง เส้นประ สีทอง
    if (view.prev) {
      line(view.prev.high, '#e0b44c', 1, [5, 3], 0, 'PDH ' + view.prev.high.toFixed(2));
      line(view.prev.low, '#e0b44c', 1, [5, 3], 0, 'PDL ' + view.prev.low.toFixed(2));
    }
    // High/Low วันนี้ — เริ่มจากแท่งแรกของเซสชันถึงขอบขวา สีฟ้า
    const sx = xOf(view.today.first);
    const startX = Number.isFinite(sx) ? Math.max(0, sx) : 0;
    line(view.today.high, '#22d3ee', 1.5, [], startX, 'H ' + view.today.high.toFixed(2));
    line(view.today.low, '#22d3ee', 1.5, [], startX, 'L ' + view.today.low.toFixed(2));

    // จุด swing H/L ล่าสุด
    if (cfg.swing && view.swings.length) {
      c.textAlign = 'center';
      for (const s of view.swings) {
        const x = xOf(s.time), y = yOf(s.price);
        if (x === null || !Number.isFinite(x) || x < -10 || x > plotW + 10) continue;
        if (y === null || !Number.isFinite(y)) continue;
        const isHigh = s.kind === 'H';
        const yy = y + (isHigh ? -12 : 12);
        if (yy < 8 || yy > plotH - 8) continue;
        c.fillStyle = isHigh ? '#ff9f43' : '#4dabf7';
        c.beginPath(); c.arc(x, isHigh ? y - 3 : y + 3, 2, 0, Math.PI * 2); c.fill();
        c.fillText(isHigh ? 'H' : 'L', x, yy);
      }
    }

    // ระดับที่ AI เลือก — เส้นชมพูทึบ + ป้าย AI1/AI2 ทางซ้าย
    if (picks && picks.length) {
      c.textAlign = 'left';
      picks.forEach((p, i) => {
        const y = yOf(p.price);
        if (y === null || !Number.isFinite(y) || y < 0 || y > plotH) return;
        c.strokeStyle = '#ff3fb4'; c.lineWidth = 2;
        c.setLineDash(i === 0 ? [] : [2, 2]);
        c.beginPath(); c.moveTo(0, y); c.lineTo(plotW, y); c.stroke();
        c.setLineDash([]);
        const chip = 'AI' + (i + 1) + ' ' + p.id + ' ' + p.price.toFixed(2);
        c.font = '700 10px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
        const tw = c.measureText(chip).width;
        c.fillStyle = 'rgba(255,63,180,.92)';
        c.fillRect(3, y - 7, tw + 8, 14);
        c.fillStyle = '#0b1020';
        c.fillText(chip, 7, y + 0.5);
        c.font = FONT;
      });
    }

    // ป้ายราคาทางขวา — กันป้ายทับกัน
    labels.sort((a, b) => a.y - b.y);
    c.textAlign = 'right';
    let lastY = -99;
    for (const L of labels) {
      const y = L.y - lastY < 11 ? lastY + 11 : L.y;
      lastY = y;
      if (y > plotH - 6) continue;
      const tw = c.measureText(L.text).width;
      c.fillStyle = 'rgba(11,16,32,.82)';
      c.fillRect(plotW - 10 - tw, y - 6.5, tw + 8, 13);
      c.fillStyle = L.color;
      c.fillText(L.text, plotW - 6, y);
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
    status = msg;
    const el = $('hlStatus');
    if (el) el.textContent = msg;
    if (persist) note = msg;
  }
  function syncStatus() {
    let msg = '';
    if (!cfg.on) msg = '';
    else if (!view || !view.ready) msg = 'ยังไม่มีแท่งราคาบนกราฟ';
    else if (!view.prev) msg = 'มีข้อมูลวันเดียว — ยังไม่มี PDH/PDL (ต้องมีแท่งของวันก่อนหน้าอย่างน้อย 1 แท่ง)';
    else if (view.nowSession !== null && view.current !== view.nowSession) msg = 'วันนี้ยังไม่มีแท่ง (ตลาดปิด/เพิ่งเปิด) — แสดง high/low ของวันเทรดล่าสุด';
    else msg = note;
    setStatusSafe(msg);
  }
  let shown = '';
  function setStatusSafe(msg) {
    if (msg === shown) return;
    shown = msg;
    const el = $('hlStatus');
    if (el) el.textContent = msg;
  }

  function refresh() {
    if (!cfg.on) {
      if (view || picks) { view = null; picks = null; redraw(); }
      setStatusSafe('');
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
      if (O.tf !== picksTf) { picks = null; picksTf = O.tf; if (note) setStatusSafe(''); note = ''; const pk = $('hlPicks'); if (pk) pk.textContent = ''; }
      view = compute(bars, nowThai());
      syncStatus();
    } else if (note) {
      setStatusSafe(note); // คงข้อความ AI ไว้จนกว่าข้อมูลจะเปลี่ยน
    }
    if (hooked && !view) syncStatus();
    redraw();
  }

  const AI_ERR = {
    nokey: 'ยังไม่ได้ตั้งคีย์สำรอง และหน้านี้เรียกเซิร์ฟเวอร์ AI ไม่ได้ — ไม่ได้ยิง request',
    noserver: 'หน้านี้ไม่มีทางเรียกเซิร์ฟเวอร์ AI — ใส่คีย์สำรองในช่องด้านบนถ้าจะใช้ AI',
    noapi: 'เซิร์ฟเวอร์แอปยังไม่รู้จัก AI ของอินดิ้นี้ (Apps Script ยังเก่า — รอ ≤5 นาทีหลังอัปเดต) หรือใส่คีย์สำรอง',
    nolevels: 'ยังไม่มีระดับราคาให้ AI จัดอันดับ',
    nofetch: 'เบราว์เซอร์นี้เรียก fetch ไม่ได้',
    network: 'ต่อเซิร์ฟเวอร์ AI ของแอปไม่ได้ (เน็ต/หมดเวลา) — ลองใหม่',
    auth: 'รหัสเข้าแอปไม่ถูกต้องหรือหมดอายุ — AI ผ่านเซิร์ฟเวอร์ใช้ไม่ได้ (คีย์สำรองยังใช้ได้)',
    html: 'เซิร์ฟเวอร์ตอบเป็นหน้า HTML — Apps Script ยังไม่ได้ Deploy loader.gs เวอร์ชันใหม่',
    server: 'เซิร์ฟเวอร์ AI ของแอปตอบข้อผิดพลาด',
    http: 'DeepSeek ตอบผิดพลาด (HTTP)',
    badjson: 'เซิร์ฟเวอร์ AI ตอบไม่ใช่ JSON',
    empty: 'DeepSeek ไม่ได้ส่งคำตอบกลับมา',
    badanswer: 'คำตอบ AI ไม่ใช่ JSON ตามรูปแบบ — ไม่ไฮไลต์อะไร',
    nopick: 'AI ไม่ได้เลือกระดับใด (หรือเลือก id ที่ไม่มีในรายการ) — ไม่ไฮไลต์อะไร'
  };
  const clock = () => { const d = new Date(Date.now() + 7 * 3600e3); return d.toISOString().slice(11, 16); };

  async function doScan() {
    if (busy) return;
    const key = getKey();
    const serverFn = typeof O.aiCall === 'function' ? (api, payload, ms) => O.aiCall(api, payload, ms) : null;
    if (!serverFn && !key) { setStatus(AI_ERR.nokey, true); return; } // ไม่มีทางไหนใช้ได้ = ไม่ยิง request
    if (!view || !view.ready || !view.levels.length) { setStatus(AI_ERR.nolevels, true); return; }
    busy = true;
    setStatus(serverFn ? 'AI กำลังจัดอันดับผ่านเซิร์ฟเวอร์…' : 'AI กำลังจัดอันดับด้วยคีย์สำรอง…', true);
    const bars = O.chartBars ? O.chartBars() : [];
    const res = await aiScanAuto({
      key, serverFn, levels: view.levels, bars, tf: O.tf, last: view.last, atr: view.atr, limit: cfg.limit,
      fetchFn: typeof root.fetch === 'function' ? root.fetch.bind(root) : null
    });
    busy = false;
    if (!res.ok) { setStatus(res.error === 'server' && res.message ? 'เซิร์ฟเวอร์ AI: ' + res.message : (AI_ERR[res.error] || ('AI ผิดพลาด: ' + (res.message || res.error))), true); return; }
    picks = res.picks; picksTf = O.tf;
    const via = res.via === 'server' ? 'เซิร์ฟเวอร์' : 'คีย์สำรอง';
    setStatus('AI เลือก ' + picks.length + ' จาก ' + res.shown + ' ระดับ (' + via + (res.cached ? ' · ผลเดิม' : '') + ') · ' + clock(), true);
    const pk = $('hlPicks');
    if (pk) {
      pk.style.whiteSpace = 'pre-line';
      pk.textContent = picks.map((p, i) => (i + 1) + '. ' + p.id + ' ' + p.price.toFixed(2) + ' — ' + p.why).join('\n');
    }
    redraw();
  }

  // ---------- แถวในเมนู ƒx (แบบเดียวกับ momentum-arrow.js) ----------
  function section() {
    const d = document.createElement('div');
    d.id = 'hlBox'; d.className = 'gsbox';
    d.innerHTML =
      '<div class="row"><button type="button" class="gsb' + (cfg.on ? ' on' : '') + '" data-hl="on" aria-pressed="' + cfg.on + '">' +
      '<i style="background:#22d3ee"></i>High/Low วันนี้ + PDH/PDL</button>' +
      '<button type="button" class="gsb' + (cfg.swing ? ' on' : '') + '" data-hl="swing" aria-pressed="' + cfg.swing + '">จุด Swing H/L</button></div>' +
      '<div class="row ps"><label>AI ไฮไลต์ (ระดับ)<input type="number" min="1" max="5" value="' + cfg.limit + '" data-hl="limit"></label>' +
      '<button type="button" class="gsb" data-hl="scan">AI สแกน (เซิร์ฟเวอร์)</button></div>' +
      '<div class="row ps"><label style="flex:1">คีย์สำรอง (ไม่ต้องใส่ ถ้าเซิร์ฟเวอร์ใช้ได้)<input type="password" data-hl="key" placeholder="sk-… (ทางสำรองเท่านั้น)" autocomplete="off" spellcheck="false" style="width:100%"></label>' +
      '<button type="button" class="gsb" data-hl="keyclear">ล้างคีย์</button></div>' +
      '<div class="gsinfo">High/Low วันเทรด (เริ่ม 05:00 น. เวลาไทย) · PDH/PDL = วันก่อนหน้า · Swing = pivot 2 แท่งซ้าย/ขวา<br>' +
      'AI สแกนวิ่งผ่านเซิร์ฟเวอร์แอป (คีย์อยู่ฝั่งเซิร์ฟเวอร์ ไม่ต้องกรอก) · เซิร์ฟเวอร์ใช้ไม่ได้จึงใช้คีย์สำรองในเครื่องนี้ · AI เลือกได้เฉพาะระดับที่โค้ดคำนวณ (ไม่มีราคาจาก AI)</div>' +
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
    if (pk && picks) {
      pk.style.whiteSpace = 'pre-line';
      pk.textContent = picks.map((p, i) => (i + 1) + '. ' + p.id + ' ' + p.price.toFixed(2) + ' — ' + p.why).join('\n');
    }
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
      } else if (act === 'swing') {
        cfg.swing = !cfg.swing; save(); $('hlBox') && $('hlBox').remove(); mount(); redraw();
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
