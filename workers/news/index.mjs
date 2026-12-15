// oi-gold-news: ประตูส่งผลข่าวแบบเรียลไทม์ให้แอป OI Gold Pro
// GET / → ประกอบข่าว USD High/Medium สด: ปฏิทินจาก feed ของ Forex Factory
// แล้วอัด actual จาก FXStreet (แหล่งใส่ผลเร็วกว่า FF) ด้วยตรรกะจับคู่ชุดเดียวกับ scripts/news.py
// ทน 429: เก็บชุดดีล่าสุดไว้เสมอ แคช 60 วิ โดนปฏิเสธถอยหลัง 90 วิ cron วอร์มทุก 2 นาที
const FEEDS = ['thisweek', 'nextweek'];
let lastGood = null;   // body ชุดที่ดึงได้ล่าสุด
let lastGoodAt = 0;    // เวลา(ms) ที่ได้ชุดดี
let retryAt = 0;       // ถ้าโดน 429/ล้ม ห้ามยิงต้นทางก่อนเวลานี้

// ---------- จับคู่ FF → FXStreet (ชุดเดียวกับ scripts/news.py) ----------
const ALIAS = {
  'cpi': 'consumer price index', 'core cpi': 'consumer price index ex food & energy',
  'ppi': 'producer price index', 'core ppi': 'producer price index ex food & energy',
  'core retail sales': 'retail sales ex autos', 'unemployment claims': 'initial jobless claims',
  'philly fed manufacturing index': 'philadelphia fed manufacturing survey',
  'empire state manufacturing index': 'ny empire state manufacturing index',
  'non-farm employment change': 'nonfarm payrolls', 'adp non-farm employment change': 'adp employment change',
  'core pce price index': 'core personal consumption expenditures - price index',
  'pce price index': 'personal consumption expenditures - price index',
  'advance gdp': 'gross domestic product annualized', 'prelim gdp': 'gross domestic product annualized',
  'final gdp': 'gross domestic product annualized', 'federal funds rate': 'fed interest rate decision',
  'prelim uom consumer sentiment': 'michigan consumer sentiment index',
  'revised uom consumer sentiment': 'michigan consumer sentiment index',
  'prelim uom inflation expectations': 'uom 1-year consumer inflation expectations',
  'flash manufacturing pmi': 's&p global manufacturing pmi', 'flash services pmi': 's&p global services pmi',
  'cb consumer confidence': 'conference board consumer confidence',
};
const PER = { 'm/m': 'mom', 'y/y': 'yoy', 'q/q': 'qoq' };

const norm = s => s.toLowerCase().replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
function ffKey(title) {
  let t = title.toLowerCase().trim(), per = '';
  const m = t.match(/\s(m\/m|y\/y|q\/q)$/);
  if (m) { per = PER[m[1]]; t = t.slice(0, m.index).trim(); }
  return { base: ALIAS[t] || t, per };
}
// ความคล้ายสายอักขระ (คร่าว ๆ เทียบเท่า difflib ratio)
function ratio(a, b) {
  if (!a.length || !b.length) return 0;
  const dp = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return (2 * dp[b.length]) / (a.length + b.length);
}
function fmt(val, ref) { // จัดรูป actual ให้หน้าตาเหมือนเลข forecast/previous ของ FF
  ref = (ref || '').trim();
  const m = ref.match(/^[<>]?-?[\d.]+([%KMBT]?)$/);
  const suf = m ? m[1] : '';
  let dec = 0;
  if (m && ref.indexOf('.') >= 0) dec = ref.split('.')[1].replace(/[%KMBT]/g, '').length;
  else if (typeof val === 'number' && !Number.isInteger(val)) dec = 1;
  return Number(val).toFixed(dec) + suf;
}
const utcKey = s => new Date(s).toISOString().slice(0, 19) + '+00:00';

function mergeActuals(events, fxRows) {
  const byTime = new Map();
  for (const x of fxRows || []) {
    if (x.actual === null || x.actual === undefined) continue;
    const k = utcKey(x.dateUtc);
    if (!byTime.has(k)) byTime.set(k, []);
    byTime.get(k).push(x);
  }
  let hit = 0;
  for (const e of events) {
    if (e.actual) continue; // FF ให้มาแล้ว ไม่ทับ
    const cands = byTime.get(utcKey(e.date)) || [];
    if (!cands.length) continue;
    const { base, per } = ffKey(e.title);
    let best = null, bs = 0;
    for (const x of cands) {
      const n = norm(x.name);
      const xper = / mom$/.test(n) ? 'mom' : / yoy$/.test(n) ? 'yoy' : / qoq$/.test(n) ? 'qoq' : '';
      const nb = n.replace(/ (mom|yoy|qoq)$/, '').trim();
      if (per && xper && per !== xper) continue;
      let s = nb === base ? 1.0 : ratio(nb, base);
      if (per === xper) s += 0.05;
      if (s > bs) { best = x; bs = s; }
    }
    if (best && bs >= 0.72) {
      e.actual = fmt(best.actual, e.previous || e.forecast);
      if (best.isBetterThanExpected !== null && best.isBetterThanExpected !== undefined) e.better = best.isBetterThanExpected;
      hit++;
    }
  }
  return hit;
}

// ---------- ดึงข้อมูล ----------
async function refresh(now) {
  const events = [];
  const seen = new Set();
  const feeds = {};
  await Promise.all(FEEDS.map(async wk => {
    try {
      const r = await fetch(`https://nfs.faireconomy.media/ff_calendar_${wk}.json`,
        { headers: { 'User-Agent': 'Mozilla/5.0 (oi-gold-news worker)' }, cf: { cacheTtl: 60 } });
      if (!r.ok) { feeds[wk] = 'HTTP ' + r.status; return; }
      const rows = await r.json();
      if (!Array.isArray(rows)) { feeds[wk] = 'not a list'; return; }
      feeds[wk] = 'ok ' + rows.length;
      for (const e of rows) {
        if (e.country !== 'USD' || (e.impact !== 'High' && e.impact !== 'Medium')) continue;
        const k = e.date + '|' + e.title;
        if (seen.has(k)) continue;
        seen.add(k);
        const ev = { date: e.date, c: 'USD', i: e.impact === 'High' ? 'H' : 'M',
                     title: e.title, forecast: e.forecast || '', previous: e.previous || '' };
        const act = (e.actual || '').trim();
        if (act) ev.actual = act;
        events.push(ev);
      }
    } catch (err) { feeds[wk] = 'err ' + (err && err.message || err); }
  }));
  // ผลจริงจาก FXStreet (ใส่ผลเร็วกว่า FF)
  try {
    const t0 = new Date(now - 86400e3).toISOString().slice(0, 19) + 'Z';
    const t1 = new Date(now + 8 * 86400e3).toISOString().slice(0, 10) + 'T00:00:00Z';
    const r = await fetch(`https://calendar-api.fxstreet.com/en/api/v1/eventDates/${t0}/${t1}?countries=US&volatilities=HIGH&volatilities=MEDIUM&volatilities=LOW`,
      { headers: { 'User-Agent': 'Mozilla/5.0 (oi-gold-news worker)', Referer: 'https://www.fxstreet.com/', Origin: 'https://www.fxstreet.com' } });
    if (!r.ok) { feeds.fx = 'HTTP ' + r.status; }
    else {
      const rows = await r.json();
      feeds.fx = 'ok ' + rows.length;
      feeds.fxMerge = mergeActuals(events, rows);
    }
  } catch (err) { feeds.fx = 'err ' + (err && err.message || err); }
  events.sort((a, b) => new Date(a.date) - new Date(b.date));
  return { events, feeds };
}

async function serve(now) {
  if (lastGood && now - lastGoodAt < 60000) return json(lastGood);
  if (now < retryAt) return json(lastGood || empty(feeds0()));
  const { events, feeds } = await refresh(now);
  if (events.length) {
    lastGood = { source: 'Forex Factory + FXStreet (live)', checked_at: Math.floor(now / 1000), feeds, events };
    lastGoodAt = now;
    return json(lastGood);
  }
  retryAt = now + 90000; // ต้นทางปฏิเสธ/ล่ม — ถอยหลัง 90 วิ
  return json(lastGood || empty(feeds));
}

function feeds0() { return { rate: 'backoff' }; }
function empty(feeds) {
  return { source: 'Forex Factory + FXStreet (live)', checked_at: 0, feeds: feeds || {}, events: [] };
}

function json(body) {
  return new Response(JSON.stringify(body), { headers: {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'cache-control': 'public, max-age=45',
  } });
}

export default {
  fetch(req) { return serve(Date.now()); },
  async scheduled() { try { await serve(Date.now()); } catch (e) {} }, // cron วอร์มทุก 2 นาที
};
