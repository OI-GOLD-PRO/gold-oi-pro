// ดึง OI ราย strike ของสัญญาออปชันทอง "สัญญาวันนี้" จากเว็บ CME (เปิดหน้าเว็บด้วยเบราว์เซอร์จริง แล้วเรียก API ของหน้าเว็บ)
// สัญญาวันนี้ = ตามที่ Worker เลือก (/opt → root, exp) · แปลงเป็นสินค้า CME จากวันหมดอายุ:
//   OG (รายเดือน) → American Options เดือนถัดจากเดือนหมดอายุ · รายสัปดาห์ → กลุ่ม Weekly <วัน> "Week N - MON YYYY" (N = วันนั้นครั้งที่ N ของเดือน)
// ผล: cme_oi.json { root, exp, tradeDate, productId, expirationCode, fetchedAt, totals, rows: [[strike, 'C'|'P', oi]] }
import { chromium } from 'playwright';
import fs from 'node:fs';

const OUT = process.argv[2] || 'cme_oi.json';
const STATUS = 'cme_oi_status.json';
const status = (o) => fs.writeFileSync(STATUS, JSON.stringify(Object.assign({ at: new Date().toISOString() }, o)));
const W = 'https://gc-yahoo.oigoldpro.workers.dev/opt';
const PAGE = 'https://www.cmegroup.com/markets/metals/precious/gold.volume.options.html';
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYG = { 1: 'Weekly Monday Option', 2: 'Weekly Tuesday Option', 3: 'Weekly Wednesday Option', 4: 'Weekly Thursday Option', 5: 'Weekly Friday Option' };

let opt = {}, optTxt = '';
try { const r = await fetch(W + '?t=' + Date.now(), { headers: { 'user-agent': 'Mozilla/5.0 oi-gold-pro-actions' } }); optTxt = await r.text(); opt = JSON.parse(optTxt); } catch (e) { optTxt = 'ERR ' + e.message + ' ' + optTxt.slice(0, 200); }
const root = opt.root, exp = +opt.exp;
if (!root || !exp) { console.log('no contract from worker', optTxt.slice(0, 300)); status({ ok: false, step: 'worker', body: optTxt.slice(0, 300) }); process.exit(0); }
const y = Math.floor(exp / 10000), m = Math.floor(exp / 100) % 100, d = exp % 100;
const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const monthly = root === 'OG';
let wantGroup, wantLabel;
if (monthly) { const nm = m === 12 ? 1 : m + 1, ny = m === 12 ? y + 1 : y; wantGroup = 'American Options'; wantLabel = `${MON[nm - 1]} ${ny}`; }
else { wantGroup = DAYG[wd]; wantLabel = `Week ${Math.ceil(d / 7)} - ${MON[m - 1]} ${y}`; }
console.log('contract', root, exp, '→', wantGroup, '/', wantLabel);

// วันเทรดที่จะลอง: วันนี้ย้อนหลัง 6 วัน (ตามเวลาชิคาโก) ข้ามเสาร์-อาทิตย์
const chi = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Chicago' }));
const dates = [];
for (let i = 0; dates.length < 5 && i < 10; i++) {
  const t = new Date(chi); t.setDate(t.getDate() - i);
  if (t.getDay() === 0 || t.getDay() === 6) continue;
  dates.push(`${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}`);
}

const FETCHER = async ({ dates, wantGroup, wantLabel, root }) => {
    const j = async u => { const r = await fetch(u + (u.includes('?') ? '&' : '?') + 'isProtected&_t=' + Date.now()); if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + u); return r.json(); };
    const n = s => +String(s).replace(/,/g, '') || 0;
    const log = [];
    // ราคา settlement ราย strike (ไว้คำนวณ IV เอง) · contractId เช่น G1MX26, optionExpiration เช่น 10143-X6
    const getSettle = async (e, td) => {
      try {
        const code = e.expirationCode, ex = code[0] + code.slice(-1), mdY = td.slice(4, 6) + '/' + td.slice(6, 8) + '/' + td.slice(0, 4);
        const sj = await j(`/CmeWS/mvc/Settlements/Options/Settlements/${e.productId}/OOF?strategy=DEFAULT&optionProductId=${e.productId}&monthYear=${root}${code}&optionExpiration=${e.productId}-${ex}&tradeDate=${mdY}&pageSize=500`);
        const sr = (sj.settlements || []).map(x => [+x.strike, /^c/i.test(x.type) ? 'C' : 'P', +String(x.settle).replace(/[^0-9.]/g, '')]).filter(x => x[0] > 0 && x[2] > 0);
        if (sr.length) return { tradeDate: String(sj.tradeDate || mdY), reportType: sj.reportType || '', rows: sr };
        log.push(td + ' settle empty');
      } catch (er) { log.push(td + ' settle ' + er.message); }
      return null;
    };
    let newest = null; // V4.5.10: settle ของวันล่าสุด แม้ OI ของวันนั้นยังไม่ออก (CME ออก settle ก่อน OI)
    for (const td of dates) {
      let groups;
      try { groups = await j(`/CmeWS/mvc/Volume/Options/Expirations?productid=437&tradedate=${td}`); } catch (e) { log.push(td + ' exp ' + e.message); continue; }
      const g = (groups || []).find(x => x.label === wantGroup);
      const exps = g ? [].concat(g.expirations || [], g.weekly || [], g.daily || [], g.sto || []) : []; // V4.5.10: รูปแบบใหม่ของ CME แยก weekly/daily/sto
      let e = exps.find(x => x && x.label === wantLabel);
      // บางวัน CME ส่งกลุ่มแบบไม่มีรายการ expiration (มีแค่ productIds = สัปดาห์ 1–5) → สร้างเอง: pid ของสัปดาห์ N + รหัสเดือน (เช่น X26)
      if (!e && g && Array.isArray(g.productIds)) {
        const mw = /Week (\d) - ([A-Z]{3}) (\d{4})/.exec(wantLabel), MC = { JAN: 'F', FEB: 'G', MAR: 'H', APR: 'J', MAY: 'K', JUN: 'M', JUL: 'N', AUG: 'Q', SEP: 'U', OCT: 'V', NOV: 'X', DEC: 'Z' };
        if (mw && g.productIds[+mw[1] - 1]) e = { label: wantLabel, productId: +g.productIds[+mw[1] - 1], expirationCode: MC[mw[2]] + mw[3].slice(2), built: true };
      } // กลุ่มบางวัน (ตัวเลขเบื้องต้น) ไม่มี expirations → ลองวันถัดไป
      if (!e) { log.push(td + ' no ' + wantGroup + '/' + wantLabel + (g ? ' g=' + JSON.stringify(g).slice(0, 700) : ' groups=' + (Array.isArray(groups) ? groups.map(x => x.label).join('|') : typeof groups))); continue; }
      const det = await j(`/CmeWS/mvc/Volume/Options/Details?productid=${e.productId}&tradedate=${td}&expirationcode=${e.expirationCode}&reporttype=P`);
      const rows = [], totals = { C: 0, P: 0 }, vol = {};
      (det.monthData || []).forEach(md => {
        const t = /Call/i.test(md.monthID) ? 'C' : 'P';
        totals[t] = n(md.totalData && md.totalData.atClose);
        (md.strikeData || []).forEach(s => {
          const v = n(s.atClose); if (v > 0) rows.push([+s.strike, t, v]);
          const vv = n(s.totalVolume); if (vv > 0) { const k = +s.strike; const a = vol[k] || (vol[k] = [0, 0]); a[t === 'C' ? 0 : 1] = vv; }
        });
      });
      if (!rows.length) { log.push(td + ' empty'); if (!newest) newest = await getSettle(e, td); continue; }
      const settle = newest || await getSettle(e, td);
      return { tradeDate: td, productId: e.productId, expirationCode: e.expirationCode, totals, rows, vol, settle, log };
    }
    return { error: 'not found', log };
};

// V4.6.1: OI รวม Call/Put ของทุกสัญญารายสัปดาห์ที่หมดอายุในสัปดาห์นี้ (จ.–ศ. เวลาชิคาโก · เสาร์-อาทิตย์ = สัปดาห์หน้า)
const WEEKDAYS = (() => {
  const t = new Date(chi); const wd0 = t.getDay(); t.setDate(t.getDate() + (wd0 === 6 ? 2 : wd0 === 0 ? 1 : 1 - wd0));
  const out = [];
  for (let i = 0; i < 5; i++) { const x = new Date(t); x.setDate(t.getDate() + i); const y = x.getFullYear(), m = x.getMonth() + 1, d = x.getDate();
    out.push({ ymd: y * 10000 + m * 100 + d, group: DAYG[i + 1], label: `Week ${Math.ceil(d / 7)} - ${MON[m - 1]} ${y}` }); }
  return out;
})();
const WEEKF = async ({ td, days }) => {
  const j = async u => { const r = await fetch(u + (u.includes('?') ? '&' : '?') + 'isProtected&_t=' + Date.now()); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
  const n = s => +String(s).replace(/,/g, '') || 0;
  const MC = { JAN: 'F', FEB: 'G', MAR: 'H', APR: 'J', MAY: 'K', JUN: 'M', JUL: 'N', AUG: 'Q', SEP: 'U', OCT: 'V', NOV: 'X', DEC: 'Z' };
  const groups = await j(`/CmeWS/mvc/Volume/Options/Expirations?productid=437&tradedate=${td}`);
  const out = [];
  for (const dy of days) {
    const g = (groups || []).find(x => x.label === dy.group);
    let e = g ? [].concat(g.expirations || [], g.weekly || [], g.daily || [], g.sto || []).find(x => x && x.label === dy.label) : null;
    if (!e && g && Array.isArray(g.productIds)) { const mw = /Week (\d) - ([A-Z]{3}) (\d{4})/.exec(dy.label); if (mw && g.productIds[+mw[1] - 1]) e = { productId: +g.productIds[+mw[1] - 1], expirationCode: MC[mw[2]] + mw[3].slice(2) }; }
    if (!e) { out.push({ ...dy, err: 'ไม่พบสัญญา' }); continue; }
    try {
      const det = await j(`/CmeWS/mvc/Volume/Options/Details?productid=${e.productId}&tradedate=${td}&expirationcode=${e.expirationCode}&reporttype=P`);
      const tot = { C: 0, P: 0 };
      (det.monthData || []).forEach(md => { tot[/Call/i.test(md.monthID) ? 'C' : 'P'] = n(md.totalData && md.totalData.atClose); });
      out.push({ ...dy, C: tot.C, P: tot.P });
    } catch (er) { out.push({ ...dy, err: er.message }); }
  }
  return out;
};

// CME มีระบบกันบอต (Akamai) → ลองหลายแบบจนกว่าจะผ่าน (headful ต้องรันใต้ xvfb)
const STRATS = [
  { name: 'chrome-headful', channel: 'chrome', headless: false, args: [] },
  { name: 'chrome-headful-nohttp2', channel: 'chrome', headless: false, args: ['--disable-http2'] },
  { name: 'chrome-headless', channel: 'chrome', headless: true, args: [] },
  { name: 'chromium-nohttp2', channel: undefined, headless: true, args: ['--disable-http2'] },
];
let result = null, err = null; const tries = [];
for (const st of STRATS) {
  if (st.headless === false && !process.env.DISPLAY) { tries.push(st.name + ': no display'); continue; }
  let browser;
  try {
    browser = await chromium.launch({ channel: st.channel, headless: st.headless, args: ['--disable-blink-features=AutomationControlled', ...st.args] });
    const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1366, height: 900 } });
    await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });
    const page = await ctx.newPage();
    const resp = await page.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 45000 });
    globalThis.__pageStatus = resp && resp.status(); globalThis.__title = await page.title().catch(() => '');
    await page.waitForTimeout(6000);
    result = await page.evaluate(FETCHER, { dates, wantGroup, wantLabel, root });
    if (result && !result.error) { try { result.week = await page.evaluate(WEEKF, { td: result.tradeDate, days: WEEKDAYS }); } catch (e) { result.week = null; } }
    tries.push(st.name + ': ' + (result && !result.error ? 'ok' : 'page ' + globalThis.__pageStatus + ' ' + JSON.stringify(result).slice(0, 200)));
  } catch (e) { tries.push(st.name + ': ' + e.message.split('\n')[0]); result = null; }
  try { if (browser) await browser.close(); } catch (e) {}
  if (result && !result.error) break;
}
err = tries.join(' | ');
console.log(err);

if (!result || result.error) { console.log('FAILED', err || JSON.stringify(result)); status({ ok: false, root, exp, want: wantGroup + ' / ' + wantLabel, page: globalThis.__pageStatus, title: globalThis.__title, err, result }); process.exit(0); }
const prevWeek = () => { try { return JSON.parse(fs.readFileSync(OUT, 'utf8')).week || null; } catch (e) { return null; } };
const out = { root, exp, tradeDate: result.tradeDate, productId: result.productId, expirationCode: result.expirationCode, group: wantGroup, label: wantLabel, fetchedAt: Math.floor(Date.now() / 1000), totals: result.totals, settle: result.settle || null, week: result.week || (prevWeek()), rows: result.rows.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1])), vol: result.vol || null };
let prev = null; try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) {}
const same = prev && prev.root === out.root && prev.exp === out.exp && prev.tradeDate === out.tradeDate && JSON.stringify(prev.rows) === JSON.stringify(out.rows) && JSON.stringify(prev.settle) === JSON.stringify(out.settle) && JSON.stringify(prev.week) === JSON.stringify(out.week) && JSON.stringify(prev.vol) === JSON.stringify(out.vol);
console.log('WEEK', JSON.stringify(out.week));
console.log('OK', out.root, out.exp, 'trade', out.tradeDate, 'C', out.totals.C, 'P', out.totals.P, 'strikes', out.rows.length, same ? '(unchanged)' : '(new)');
if (!same) fs.writeFileSync(OUT, JSON.stringify(out));
status({ ok: true, root, exp, tradeDate: out.tradeDate, strikes: out.rows.length, settle: out.settle ? out.settle.rows.length : 0, log: result.log, page: globalThis.__pageStatus });
