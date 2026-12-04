// V4.9.178 — ไลบรารีกลางของ "กลุ่มอินดี้ไซเวย์" (กรอบเหลือง) ในเมนู ƒx
// ทุกโมดูลในกลุ่ม (sideways.js, sw-*.js) ใช้ตัวช่วยจากไฟล์นี้:
//   OI_SW.bars()        แท่งของ TF ที่แสดง (แคชร่วมกัน 2 วิ)
//   OI_SW.atrArr(B,p)   ATR แบบ Wilder
//   OI_SW.drawBoxes()   วาดกล่องเหลืองครอบแท่งเทียน
//   OI_SW.menu.add()    เพิ่มปุ่มเปิด/ปิดของตัวเองเข้ากลุ่ม "อินดี้ไซเวย์"
//   OI_SW.attach(fn)    ต่อเข้ากราฟ (primitive) + วนวาดเอง
//   OI_SW.saved()/keep() จำผลไว้ข้ามการเปิดแอป
(function (root) {
  'use strict';
  const O = root.OI;
  if (!O || !O.chart || !O.series) return;

  const COLOR = '#ffd400';
  const FILL = 'rgba(255,212,0,.08)';
  const FILL_LIVE = 'rgba(255,212,0,.16)';
  const GROUP_ID = 'swGroup';
  const MAX_BOXES = 16;

  // ---------- แท่ง (แคชร่วมกันทุกโมดูล กัน map ซ้ำทุกเฟรม) ----------
  let barsCache = [], barsKey = '', barsAt = 0;
  function bars() {
    const raw = O.rawBars || [];
    const key = (O.tf || '') + '|' + (O.displayedTF || '') + '|' + raw.length + '|' + (raw.length ? raw[raw.length - 1][0] : 0);
    if (key !== barsKey || Date.now() - barsAt > 2000) {
      barsCache = O.chartBars ? O.chartBars() : [];
      barsKey = key; barsAt = Date.now();
    }
    return barsCache;
  }
  function secPerBar(B) {
    return (B && B.length > 1 && B[1].time > B[0].time) ? B[1].time - B[0].time : 900;
  }

  // ---------- ตัวช่วยคำนวณ ----------
  function atrArr(B, p) {
    p = p || 14;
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

  // ---------- วาดกล่อง (ทุกโมดูลใช้สีเหลืองเดียวกัน) ----------
  function drawBoxes(ctx, w, h, zones, liveAfter) {
    if (!zones || !zones.length) return 0;
    const ts = O.chart.timeScale();
    const step = ts.options().barSpacing || 6;
    const W = Math.min(w, ts.width() || w);
    let drawn = 0;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, h); ctx.clip();
    ctx.setLineDash([]);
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
      const live = liveAfter != null ? z.t1 >= liveAfter : !!z.lv;
      ctx.fillStyle = live ? FILL_LIVE : FILL;
      ctx.fillRect(left, top, right - left, bh);
      ctx.strokeStyle = COLOR;
      ctx.lineWidth = live ? 2 : 1.3;
      ctx.strokeRect(left + 0.5, top + 0.5, Math.max(right - left - 1, 1), Math.max(bh - 1, 1));
      drawn++;
    }
    ctx.restore();
    return drawn;
  }

  // ---------- จำผลไว้ข้ามการเปิดแอป (แยกตามชื่อโมดูล) ----------
  const ZKEY = 'oi_sw_zones' + (O.psfx || '');
  let store = {};
  try { store = JSON.parse(localStorage.getItem(ZKEY) || 'null') || {}; } catch (e) { store = {}; }
  function saved(key) {
    const s = store[key];
    return (s && Array.isArray(s.z)) ? s.z : null;
  }
  function keep(key, z) {
    store[key] = { sym: O.sym, tf: O.tf, at: Date.now(), z };
    try { localStorage.setItem(ZKEY, JSON.stringify(store)); } catch (e) {}
  }

  // ---------- เมนู ƒx: กลุ่ม "อินดี้ไซเวย์" ----------
  function ensureGroup(m) {
    let g = document.getElementById(GROUP_ID);
    if (g && g.parentNode === m && !m.hidden) return g;
    g = document.createElement('div');
    g.id = GROUP_ID;
    g.className = 'gsbox';
    g.innerHTML = '<div class="t">▣ กลุ่มอินดี้ไซเวย์ (กรอบเหลือง)</div><div id="swgRows"></div>';
    const anchor = m.querySelector('.t');
    if (anchor) anchor.after(g); else m.appendChild(g);
    return g;
  }
  const REG = []; // ทุกโมดูลที่ขอแถวในกลุ่ม — เมนู re-render เมื่อไหร่ re-mount ใหม่ให้หมด
  const menuApi = {
    ensure: () => { const m = $('indMenu'); return m && !m.hidden ? ensureGroup(m) : null; },
    add(cfg) {
      // cfg: {id, title, info, defOn, onToggle(on)} → คืน {on(), set(on)}
      let on = cfg.defOn !== false;
      const rowId = 'swg_row_' + cfg.id;
      const mount = () => {
        const g = menuApi.ensure();
        if (!g) return;
        const rows = g.querySelector('#swgRows');
        if (!rows || document.getElementById(rowId)) return;
        const el = document.createElement('div');
        el.id = rowId;
        el.innerHTML =
          '<div class="row"><button data-swx="' + cfg.id + '" class="gsb' + (on ? ' on' : '') + '">' +
          '<i style="background:' + COLOR + '"></i>' + cfg.title + '</button></div>' +
          (cfg.extra || '') +
          '<div class="gsinfo">' + cfg.info + '</div>';
        rows.appendChild(el);
      };
      REG.push({ cfg, mount });
      mount();
      if (menu) {
        menu.addEventListener('click', e => {
          if (!e.target.closest('[data-swx="' + cfg.id + '"]')) return;
          on = !on;
          const b = document.querySelector('[data-swx="' + cfg.id + '"]');
          if (b) b.classList.toggle('on', on);
          if (cfg.onToggle) cfg.onToggle(on);
        });
      }
      return { get on() { return on; }, set(v) { on = !!v; if (cfg.onToggle) cfg.onToggle(on); }, mount };
    }
  };
  function $(id) { return document.getElementById(id); }
  const menu = $('indMenu');
  if (menu) new MutationObserver(() => {
    if ($('indMenu').hidden) return;
    ensureGroup($('indMenu'));
    REG.forEach(r => r.mount());
  }).observe(menu, { childList: true });

  // ---------- ต่อเข้ากราฟ + วนวาด ----------
  function attach(drawFn) {
    let requestUpdate = () => {};
    if (O.series.attachPrimitive) {
      const renderer = {
        draw: target => target.useMediaCoordinateSpace(s => drawFn(s.context, s.mediaSize.width, s.mediaSize.height))
      };
      O.series.attachPrimitive({
        attached(p) { requestUpdate = p.requestUpdate; requestUpdate(); },
        detached() { requestUpdate = () => {}; },
        paneViews: () => [{ zOrder: () => 'top', renderer: () => renderer }]
      });
    } else {
      O.hooks?.push((ctx, w, h) => drawFn(ctx, w, h - O.chart.timeScale().height()));
    }
    setInterval(() => { if (!document.hidden) { try { O.markDirty(); } catch (e) {} requestUpdate(); } }, 1500);
  }

  root.OI_SW = { COLOR, FILL, FILL_LIVE, MAX_BOXES, bars, secPerBar, atrArr, drawBoxes, saved, keep, menu: menuApi, attach };
})(typeof window === 'undefined' ? globalThis : window);
