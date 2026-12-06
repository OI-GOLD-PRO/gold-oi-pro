// V4.9.188 — อินดี้ "Swing High/Low โครงสร้างตลาด · 1 สัปดาห์" (ไม่มีเส้นบนกราฟ)
//  - swing = pivot ที่ยืนยันแล้วด้วยแท่งปิด k=2 แท่งซ้าย/ขวา (แท่งก่อตัว/แท่งปลายไม่นับ · high เท่ากันไม่นับ)
//  - ป้ายโครงสร้างเทียบ swing ชนิดเดียวกันตัวก่อนหน้า: HH / LH (high) · HL / LL (low) · ตัวแรกของชนิด = H / L
//    เทียบกับ swing ก่อนหน้าทั้งหมด (รวมจุดที่อยู่นอกหน้าต่าง 7 วัน) — LH จึงหมายถึง lower high จริง
//  - โพทเฉพาะ swing ใน 7 วันย้อนหลังของแท่งล่าสุด (lastBar.time − 604800 วินาที ตามเวลาแท่งจริงของ TF
//    ที่เปิดอยู่ ไม่ใช่วันเทรด 05:00)
//  - กันรกบน M1/M5: ต่อฝั่งเก็บ "จุดสุดของสัปดาห์" + "จุดใหม่สุด" ไว้เสมอ แล้วตัดจุดที่ราคาใกล้กัน
//    (< 0.3 ATR) จากใหม่ไปเก่า จนเหลือไม่เกิน 5 จุด/ฝั่ง · ป้ายที่ชนกันบนจอถูกข้าม
//  - ไม่มีเส้นบนกราฟเลย: ไม่มี price line · ไม่มี moveTo/lineTo/setLineDash — จุด (arc+fill) และ
//    ข้อความ (fillText) บน overlay canvas เท่านั้น
//  - AI สแกน: O.aiCall('ai_hl') → Apps Script ?api=ai_hl (คีย์อยู่ฝั่งเซิร์ฟเวอร์ ไม่ต้องกรอก)
//    AI เลือก/จัดอันดับได้เฉพาะ id ของจุดที่โค้ดคำนวณ → ไฮไลต์เป็นจุดสีทอง + ป้าย AI1/AI2 · ไม่วาดเส้น
//    ราคาที่ไฮไลต์มาจากตารางของโค้ดเสมอ (validateAiAnswer ทิ้ง id ผี และไม่เคยอ่านราคาจากคำตอบ AI)
//  - เซิร์ฟเวอร์ใช้ไม่ได้จริง + มีคีย์สำรองในเครื่อง (oi_hl_key) = ถอยไปเรียก DeepSeek ตรงแบบเดิม
//    เซิร์ฟเวอร์ตอบข้อความปกติ (กำลังวิเคราะห์/กดถี่/ข้อมูลไม่พอ) = แสดงข้อความนั้น ไม่จ่ายซ้ำ
(function (root) {
  'use strict';

  const K = 2;                 // แท่งปิดที่ต้องมีทั้งซ้ายและขวาของ pivot
  const WEEK = 7 * 86400;      // หน้าต่างโพท 7 วัน (วินาที ตามเวลาแท่งจริง)
  const MAX_PER_SIDE = 5;      // เพดานจุดต่อฝั่ง — กันรกบน M1/M5
  const GAP_ATR = 0.3;         // ระยะราคาขั้นต่ำระหว่างจุดที่โพท = 0.3 × ATR14
  const AI_BARS = 30, AI_TIMEOUT = 45000;
  const AI_SERVER = 'ai_hl', AI_SERVER_TIMEOUT = 60000;
  const AI_ENDPOINT = 'https://api.deepseek.com/chat/completions';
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

  // pivot high/low: สูง/ต่ำกว่าแท่งข้างเคียง k แท่งทั้งสองด้าน (เท่ากัน = ไม่นับ เป็นจุดกำกวม)
  // แท่งที่เป็นทั้ง pivot high และ low (outside bar) นับเป็น high ก่อน — หนึ่งแท่งหนึ่งจุด
  function swingsOf(bars, k = K) {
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

  // โครงสร้างตลาด: เทียบกับ swing ชนิดเดียวกันตัวก่อนหน้า (ไม่ใช่ตัวก่อนหน้าเฉย ๆ)
  // H: สูงกว่าเดิม = HH, ไม่สูงกว่า = LH · L: ต่ำกว่าเดิม = LL, ไม่ต่ำกว่า = HL
  function structureOf(swings) {
    const out = [];
    let ph = null, pl = null;
    for (const s of swings || []) {
      if (s.kind === 'H') {
        out.push({ ...s, struct: !ph ? 'H' : (s.price > ph.price ? 'HH' : 'LH'), prevPrice: ph ? ph.price : null });
        ph = s;
      } else if (s.kind === 'L') {
        out.push({ ...s, struct: !pl ? 'L' : (s.price < pl.price ? 'LL' : 'HL'), prevPrice: pl ? pl.price : null });
        pl = s;
      }
    }
    return out;
  }

  // ATR(14) แบบ Wilder — หน่วยวัดว่าจุดสองจุดห่างกันพอจะแยกให้อ่านออกไหม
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

  const windowFrom = lastTime => lastTime - WEEK;

  // ระยะห่างราคาขั้นต่ำของฝั่งหนึ่ง — 0.3 ATR หรือ 15% ของช่วงราคาฝั่งนั้นเมื่อยังไม่มี ATR
  function gapOf(atr, side) {
    if (Number.isFinite(atr) && atr > 0) return atr * GAP_ATR;
    let hi = -Infinity, lo = Infinity;
    for (const s of side || []) { if (s.price > hi) hi = s.price; if (s.price < lo) lo = s.price; }
    return Math.max(0.1, (hi - lo) * 0.15);
  }

  // ลดจำนวนจุด: ใหม่สุดได้สิทธิ์ก่อน แล้วตัดจุดที่ราคาใกล้จุดที่เก็บแล้ว (< gap) — คืนเรียงเก่า→ใหม่
  // gap 0 / ไม่ใช่ตัวเลข = เก็บทั้งหมด (ใช้ในเทสต์และเมื่ออยากดูครบ)
  function thinSwings(swings, gap) {
    const g = Number.isFinite(gap) && gap > 0 ? gap : 0;
    const out = [];
    for (let i = swings.length - 1; i >= 0; i--) {
      const s = swings[i];
      if (!g || out.every(k => Math.abs(k.price - s.price) >= g)) out.push(s);
    }
    return out.sort((a, b) => a.time - b.time);
  }

  // เก็บเฉพาะ swing ในหน้าต่าง 7 วันของแท่งล่าสุด + ลดจำนวนให้อ่านง่าย
  // กติกาที่ห้ามหลุด: จุดสุดของช่วง (high สูงสุด / low ต่ำสุด) และจุดใหม่สุดของแต่ละฝั่งต้องอยู่เสมอ
  function weekOf(swings, lastTime, atr) {
    const from = windowFrom(lastTime);
    const inWin = (swings || []).filter(s => s.time >= from && s.time <= lastTime && (s.kind === 'H' || s.kind === 'L'));
    const kept = [];
    for (const kind of ['H', 'L']) {
      const side = inWin.filter(s => s.kind === kind);
      if (!side.length) continue;
      const newest = side[side.length - 1];
      const extreme = side.reduce((a, b) => (kind === 'H' ? (b.price > a.price ? b : a) : (b.price < a.price ? b : a)), side[0]);
      let pick = thinSwings(side, gapOf(atr, side));       // ใหม่สุดชนะ · จุดราคาใกล้ถูกตัด
      if (pick.indexOf(extreme) < 0) pick.push(extreme);    // จุดสุดของสัปดาห์ห้ามหาย
      if (pick.length > MAX_PER_SIDE) {                     // เกินเพดาน: เก็บใหม่สุด + จุดสุด แล้วเติมจากใหม่→เก่า
        const keep = [newest];
        if (extreme !== newest) keep.push(extreme);
        for (let i = pick.length - 1; i >= 0 && keep.length < MAX_PER_SIDE; i--) if (keep.indexOf(pick[i]) < 0) keep.push(pick[i]);
        pick = keep;
      }
      for (const s of pick) kept.push({ ...s, extreme: s === extreme });
    }
    return kept.sort((a, b) => a.time - b.time);
  }

  // id ต่อฝั่งนับจากจุดใหม่สุด: SH1/SL1 = swing ล่าสุดของฝั่งนั้น (ให้นิ้วชี้ที่ "ตอนนี้" ก่อน)
  function withIds(swings) {
    const n = { H: 0, L: 0 };
    const out = [];
    for (const s of swings.slice().sort((a, b) => b.time - a.time)) {
      n[s.kind]++;
      out.push({ ...s, id: (s.kind === 'H' ? 'SH' : 'SL') + n[s.kind] });
    }
    return out.sort((a, b) => a.time - b.time);
  }

  // คืนทุกอย่างที่วาดได้ + ตาราง levels (id/ราคา) ที่ AI ได้เห็น
  function compute(bars) {
    const B = normalize(bars);
    const empty = { ready: false, bars: 0, swings: [], levels: [], all: 0, last: null, atr: null, windowFrom: null, lastTime: null };
    if (!B.length) return empty;
    const lastBar = B[B.length - 1];
    const atr = atrOf(B);
    // swing ใช้แท่งปิดเท่านั้น (ตัดแท่งสุดท้ายที่ยังวิ่งอยู่)
    const all = structureOf(swingsOf(B.slice(0, -1), K));
    const swings = withIds(weekOf(all, lastBar.time, atr));
    const from = windowFrom(lastBar.time);
    const winBars = B.filter(b => b.time >= from);
    const tol = Math.max(0.05, (Number.isFinite(atr) ? atr : 0) * 0.03);
    const levels = swings.map(s => {
      let touches = 0;
      for (const b of winBars) if (b.high >= s.price - tol && b.low <= s.price + tol) touches++; // แท่งใน 7 วันที่ราคาแตะโซนจุดนี้
      return {
        id: s.id,
        kind: s.kind === 'H' ? 'SH' : 'SL',
        struct: s.struct,
        tag: (s.kind === 'H' ? 'Swing High ' : 'Swing Low ') + s.struct + (s.extreme ? ' · จุดสุดของสัปดาห์' : ''),
        price: s.price,
        time: s.time,
        dist: Number.isFinite(lastBar.close) ? lastBar.close - s.price : null,
        touches
      };
    });
    return {
      ready: true, bars: B.length, all: all.length, swings, levels,
      last: lastBar.close, atr, windowFrom: from, lastTime: lastBar.time
    };
  }

  // ---------- AI (DeepSeek) ----------
  const AI_SYSTEM = [
    'คุณเป็นผู้ช่วยจัดอันดับ "จุด Swing High/Low โครงสร้างตลาด" ของ XAUUSD (ทองคำ) ให้เทรดเดอร์',
    'ข้อมูลที่ได้รับมาจากระบบคำนวณมาแล้วเท่านั้น: แท่งเทียนล่าสุด และรายการจุด swing (levels) พร้อม id, โครงสร้างตลาด (H/HH/LH ของ high และ L/HL/LL ของ low), ราคา, dist, touches',
    'หน้าที่: จัดอันดับว่าจุดไหนสำคัญที่สุดตอนนี้ (rank 1 = สำคัญสุด) เพื่อให้แอปไฮไลต์จุดนั้นบนกราฟ — ไม่มีการวาดเส้น',
    'กติกาเด็ดขาด:',
    '1) เลือกได้เฉพาะ id ที่อยู่ในรายการ levels ที่ให้มา ห้ามสร้าง id ใหม่',
    '2) ห้ามใส่ราคาในคำตอบ ห้ามคำนวณหรือเดาราคาใหม่ — ระบบใช้ราคาของ id ที่เลือกเอง',
    '3) เหตุผลสั้นไม่เกิน 80 ตัวอักษร อ้างตัวเลขที่ให้ (โครงสร้าง HH/HL/LH/LL, dist, touches, atr14)',
    '4) ถ้าไม่มีจุดที่ควรไฮไลต์ ให้ ranking เป็น []',
    '5) ตอบเป็น JSON เท่านั้น รูปแบบ {"ranking":[{"id":"SH1","rank":1,"why":"..."}],"note":"..."}'
  ].join('\n');

  const stamp = t => new Date(t * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const r2 = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

  // ข้อมูลที่จะส่งขึ้น API (แยกออกมาให้เทสต์ตรวจได้ว่าไม่มีอะไรเกินจากที่โค้ดคำนวณ)
  function aiBody(ctx, limit) {
    return {
      symbol: 'XAUUSD',
      tf: ctx.tf || null,
      timezone: 'Asia/Bangkok',
      window_days: Math.round(WEEK / 86400),
      last: r2(ctx.last),
      atr14: r2(ctx.atr),
      want: limit,
      levels: (ctx.levels || []).map(l => ({ id: l.id, type: l.kind, tag: l.tag, price: r2(l.price), dist: r2(l.dist), touches: l.touches })),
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

  // คำตอบ AI → รายการจุดที่ไฮไลต์ได้ · ราคาอ่านจาก levels ของโค้ดเท่านั้น (ไม่เคยอ่านฟิลด์ price ของ AI)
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
        id, price: lv.price, kind: lv.kind, struct: lv.struct, tag: lv.tag, time: lv.time,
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
  // 'server' (ข้อความปกติ เช่น กำลังวิเคราะห์/กดถี่) ไม่ fallback = ไม่จ่ายเงินซ้ำ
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
    normalize, swingsOf, structureOf, atrOf, gapOf, windowFrom, thinSwings, weekOf, withIds, compute,
    aiBody, aiPayload, validateAiAnswer, aiScan, aiServerScan, aiScanAuto,
    constants: { K, WEEK, MAX_PER_SIDE, GAP_ATR, AI_BARS, AI_SERVER, AI_SERVER_TIMEOUT, AI_ENDPOINT, AI_MODEL, AI_SYSTEM }
  };
  root.OI_highlow = api;
  if (typeof module === 'object' && module.exports) module.exports = api;

  const O = root.OI;
  if (!O || !O.chart) return; // headless (เทสต์) = จบที่สูตร
  // ---------- ค่าตั้งต่อเครื่อง ----------
  const KEY = 'oi_hl' + (O.psfx || '');
  const KEY_AI = 'oi_hl_key'; // คีย์ AI ใช้ร่วมทุก pane ในเครื่องเดียว
  const cfg = { on: !root.OI_NEWDEV, tags: true, limit: 3 }; // เครื่องใหม่ปิดเป็นค่าเริ่ม (กติกา V4.9.29)
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  cfg.on = cfg.on === true;
  cfg.tags = cfg.tags !== false;
  cfg.limit = Math.max(1, Math.min(5, Math.round(Number(cfg.limit) || 3)));
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ on: cfg.on, tags: cfg.tags, limit: cfg.limit })); } catch (e) {} };
  const getKey = () => { try { return String(localStorage.getItem(KEY_AI) || '').trim(); } catch (e) { return ''; } };

  const $ = id => document.getElementById(id);
  let view = null, picks = null, busy = false, hooked = false, sig = '', note = '';

  const FONT = '600 10px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';

  function redraw() {
    try { if (typeof O.markDirty === 'function') O.markDirty(); } catch (e) {}
  }

  // ---------- วาดบน overlay canvas (O.hooks ชั้นเดียวกับแถบ OI) ----------
  // ไม่มีการวาดเส้นใด ๆ: จุด (arc+fill) และข้อความ (fillText) เท่านั้น
  function paint(c, w, h) {
    if (!cfg.on || !view || !view.ready || !view.swings.length || !O.series || !O.chart) return;
    const ts = O.chart.timeScale();
    const plotH = Math.max(0, h - (typeof ts.height === 'function' ? ts.height() : 0));
    const plotW = Math.max(0, Math.min(w, typeof ts.width === 'function' ? ts.width() : w));
    if (!(plotH > 0) || !(plotW > 0)) return;
    const yOf = p => { try { return O.series.priceToCoordinate(p); } catch (e) { return null; } };
    const xOf = t => { try { return ts.timeToCoordinate(t); } catch (e) { return null; } };
    const byId = new Map((picks || []).map(p => [p.id, p]));
    const narrow = plotW < 420; // จอ 390px: ป้ายสั้น (HH/HL/LH/LL) ไม่มีราคาต่อท้าย

    const items = [];
    for (const s of view.swings) {
      const x = xOf(s.time), y = yOf(s.price);
      if (x === null || !Number.isFinite(x) || y === null || !Number.isFinite(y)) continue;
      if (x < -12 || x > plotW + 12 || y < -12 || y > plotH + 12) continue;
      items.push({ s, x, y, hit: byId.get(s.id) || null });
    }
    if (!items.length) return;

    c.save();
    c.beginPath(); c.rect(0, 0, plotW, plotH); c.clip();
    c.font = FONT; c.textBaseline = 'middle'; c.textAlign = 'center';

    // 1) จุดของ swing ทุกจุด — จุดที่ AI เลือกได้วงเรืองแสง + จุดใหญ่ขึ้น (ไม่ใช่เส้น)
    for (const it of items) {
      const isHigh = it.s.kind === 'H';
      if (it.hit) {
        c.globalAlpha = 0.22; c.fillStyle = '#ffd23f';
        c.beginPath(); c.arc(it.x, it.y, 7, 0, Math.PI * 2); c.fill();
        c.globalAlpha = 1;
      }
      c.fillStyle = it.hit ? '#ffd23f' : (isHigh ? '#ff8a3d' : '#4dabf7');
      c.beginPath(); c.arc(it.x, it.y, it.hit ? 3.4 : 2.4, 0, Math.PI * 2); c.fill();
    }

    // 2) ป้าย: HH/HL/LH/LL (ตัวแรกของชนิด = H/L) · จอกว้างต่อท้ายด้วยราคา · จุดที่ AI เลือกขึ้นต้นด้วย AI1/AI2
    const placed = [];
    const drawLabel = it => {
      const s = it.s, isHigh = s.kind === 'H';
      let text = cfg.tags ? s.struct : (isHigh ? 'H' : 'L');
      if (!narrow) text += ' ' + s.price.toFixed(2);
      if (it.hit) text = 'AI' + it.hit.rank + ' ' + text;
      const ty = it.y + (isHigh ? -13 : 13);
      if (ty < 8 || ty > plotH - 8) return;
      const tw = c.measureText(text).width;
      if (placed.some(b => Math.abs(b.x - it.x) < (b.w + tw) / 2 + 4 && Math.abs(b.y - ty) < 11)) return; // กันป้ายทับกัน
      placed.push({ x: it.x, y: ty, w: tw });
      let tx = it.x, align = 'center';
      if (it.x + tw / 2 > plotW - 2) { tx = plotW - 2; align = 'right'; }
      else if (it.x - tw / 2 < 2) { tx = 2; align = 'left'; }
      c.textAlign = align;
      c.fillStyle = it.hit ? '#ffd23f' : (isHigh ? '#ffb37a' : '#8ecbff');
      c.fillText(text, tx, ty);
      c.textAlign = 'center';
    };
    for (const it of items) if (!it.hit) drawLabel(it); // จุดที่ AI เลือกวาดทีหลัง = ได้ที่ก่อน
    for (const it of items) if (it.hit) drawLabel(it);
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
  function setStatus(msg) {
    const el = $('hlStatus');
    if (el) el.textContent = msg;
  }
  function syncStatus() {
    let msg = '';
    if (cfg.on) {
      if (note) msg = note;
      else if (!view || !view.ready) msg = 'ยังไม่มีแท่งราคาบนกราฟ';
      else if (!view.swings.length) msg = 'ยังไม่มี swing ที่ยืนยันแล้วใน 7 วัน (ต้องมีแท่งปิดอย่างน้อย ' + (2 * K + 1) + ' แท่ง)';
      else msg = 'โพท ' + view.swings.length + ' จุดใน 7 วัน (จาก ' + view.all + ' swing ที่ยืนยันแล้ว)';
    }
    setStatus(msg);
  }

  function renderPicks() {
    const pk = $('hlPicks');
    if (!pk) return;
    pk.style.whiteSpace = 'pre-line';
    pk.textContent = (picks || []).map((p, i) => (i + 1) + '. ' + p.id + ' ' + (p.struct || '') + ' ' + p.price.toFixed(2) + ' — ' + p.why).join('\n');
  }

  function refresh() {
    if (!cfg.on) {
      if (view || picks) { view = null; picks = null; redraw(); }
      setStatus('');
      return;
    }
    if (document.hidden) return;
    ensureHook();
    const bars = O.chartBars ? O.chartBars() : [];
    const last = bars.length ? bars[bars.length - 1] : null;
    const id = [O.tf, bars.length, bars[0] && bars[0].time, last && last.time,
      last && last.high, last && last.low, last && last.close, O.adj].join('|');
    if (id !== sig) {
      sig = id;
      view = compute(bars);
      // จุดที่ AI เคยเลือกต้องยังชี้ swing จุดเดิม (id อาจเลื่อนเมื่อมี swing ใหม่) — ไม่ตรง = ทิ้ง
      if (picks) {
        picks = picks.filter(p => view.levels.some(l => l.id === p.id && l.price === p.price && l.time === p.time));
        if (!picks.length) { picks = null; note = ''; renderPicks(); }
      }
      syncStatus();
    }
    redraw();
  }

  const AI_ERR = {
    nokey: 'ยังไม่ได้ตั้งคีย์สำรอง และหน้านี้เรียกเซิร์ฟเวอร์ AI ไม่ได้ — ไม่ได้ยิง request',
    noserver: 'หน้านี้ไม่มีทางเรียกเซิร์ฟเวอร์ AI — ใส่คีย์สำรองในช่องด้านบนถ้าจะใช้ AI',
    noapi: 'เซิร์ฟเวอร์แอปยังไม่รู้จัก AI ของอินดิ้นี้ (Apps Script ยังเก่า — รอ ≤5 นาทีหลังอัปเดต) หรือใส่คีย์สำรอง',
    nolevels: 'ยังไม่มีจุด H/L ให้ AI เลือก',
    fewbars: 'แท่งบนกราฟยังไม่พอให้ AI (ต้องมีอย่างน้อย 10 แท่ง)',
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

  async function doScan() {
    if (busy) return;
    const key = getKey();
    const serverFn = typeof O.aiCall === 'function' ? (api, payload, ms) => O.aiCall(api, payload, ms) : null;
    if (!serverFn && !key) { note = AI_ERR.nokey; setStatus(note); return; } // ไม่มีทางไหนใช้ได้ = ไม่ยิง request
    if (!view || !view.ready || !view.levels.length) { note = AI_ERR.nolevels; setStatus(note); return; }
    const bars = O.chartBars ? O.chartBars() : [];
    if (bars.length < 10) { note = AI_ERR.fewbars; setStatus(note); return; } // เซิร์ฟเวอร์ต้องการแท่งอย่างน้อย 10
    busy = true;
    note = '';
    setStatus(serverFn ? 'AI กำลังเลือกจุด H/L ผ่านเซิร์ฟเวอร์…' : 'AI กำลังเลือกจุด H/L ด้วยคีย์สำรอง…');
    const res = await aiScanAuto({
      key, serverFn, levels: view.levels, bars, tf: O.tf, last: view.last, atr: view.atr, limit: cfg.limit,
      fetchFn: typeof root.fetch === 'function' ? root.fetch.bind(root) : null
    });
    busy = false;
    if (!res.ok) {
      note = res.error === 'server' && res.message ? 'เซิร์ฟเวอร์ AI: ' + res.message : (AI_ERR[res.error] || ('AI ผิดพลาด: ' + (res.message || res.error)));
      setStatus(note);
      return;
    }
    picks = res.picks;
    const via = res.via === 'server' ? 'เซิร์ฟเวอร์' : 'คีย์สำรอง';
    note = 'AI ไฮไลต์ ' + picks.length + ' จาก ' + res.shown + ' จุด (' + via + (res.cached ? ' · ผลเดิม' : '') + ') · ' + clock();
    setStatus(note);
    renderPicks();
    redraw();
  }

  // ---------- แถวในเมนู ƒx (แบบเดียวกับ momentum-arrow.js) ----------
  function section() {
    const d = document.createElement('div');
    d.id = 'hlBox'; d.className = 'gsbox';
    d.innerHTML =
      '<div class="row"><button type="button" class="gsb' + (cfg.on ? ' on' : '') + '" data-hl="on" aria-pressed="' + cfg.on + '">' +
      '<i style="background:#ff8a3d"></i>Swing High/Low โครงสร้างตลาด · 1 สัปดาห์</button>' +
      '<button type="button" class="gsb' + (cfg.tags ? ' on' : '') + '" data-hl="tags" aria-pressed="' + cfg.tags + '">ป้าย HH/HL/LH/LL</button></div>' +
      '<div class="row ps"><label>AI ไฮไลต์ (จุด)<input type="number" min="1" max="5" value="' + cfg.limit + '" data-hl="limit"></label>' +
      '<button type="button" class="gsb" data-hl="scan">AI สแกน (เซิร์ฟเวอร์)</button></div>' +
      '<div class="row ps"><label style="flex:1">คีย์สำรอง (ไม่ต้องใส่ ถ้าเซิร์ฟเวอร์ใช้ได้)<input type="password" data-hl="key" placeholder="sk-… (ทางสำรองเท่านั้น)" autocomplete="off" spellcheck="false" style="width:100%"></label>' +
      '<button type="button" class="gsb" data-hl="keyclear">ล้างคีย์</button></div>' +
      '<div class="gsinfo">Swing High/Low = pivot ที่ยืนยันแล้ว 2 แท่งซ้าย/ขวา · ป้าย HH/HL/LH/LL เทียบ swing ชนิดเดียวกันก่อนหน้า · โพทเฉพาะ 7 วันย้อนหลังของแท่งล่าสุด<br>' +
      'ไม่มีเส้นบนกราฟ — เป็นจุดกับป้ายเท่านั้น · AI สแกนวิ่งผ่านเซิร์ฟเวอร์แอป (คีย์อยู่ฝั่งเซิร์ฟเวอร์) เลือกได้เฉพาะจุดที่โค้ดคำนวณ (ไม่มีราคาจาก AI)</div>' +
      '<div class="gsinfo" id="hlStatus" role="status"></div>' +
      '<div class="gsinfo" id="hlPicks"></div>';
    return d;
  }
  function mount() {
    const menu = $('indMenu');
    if (!menu || menu.hidden || $('hlBox')) return;
    const box = section(), anchor = menu.querySelector('.t');
    if (anchor) anchor.after(box); else menu.prepend(box);
    syncStatus();
    renderPicks();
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
      } else if (act === 'tags') {
        cfg.tags = !cfg.tags; save(); $('hlBox') && $('hlBox').remove(); mount(); redraw();
      } else if (act === 'scan') {
        void doScan();
      } else if (act === 'keyclear') {
        try { localStorage.removeItem(KEY_AI); } catch (err) {}
        note = 'ล้างคีย์สำรองแล้ว'; setStatus(note);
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
        note = v ? 'บันทึกคีย์สำรองในเครื่องนี้แล้ว' : 'ล้างคีย์สำรองแล้ว';
        setStatus(note);
      }
    });
    mount();
  }

  if (typeof setInterval === 'function') setInterval(refresh, 1200);
  refresh();
})(typeof window === 'undefined' ? globalThis : window);
