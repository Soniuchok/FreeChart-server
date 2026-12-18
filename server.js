// FreeChart server: Telegram alerts 24/7, account link via Telegram, sync, Twelve Data cache.
// No dependencies. Node 18+.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = +process.env.PORT || 8080;
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const TD_KEY = process.env.TD_KEY || '';
const VOLUME = process.env.RAILWAY_VOLUME_MOUNT_PATH || '';
const DATA_DIR = process.env.DATA_DIR || VOLUME || (fs.existsSync('/data') ? '/data' : path.join(__dirname, 'data'));
const SITE_URL = process.env.SITE_URL || 'https://soniuchok.github.io/FreeChart/';
const TG_API = (process.env.TG_API || 'https://api.telegram.org').replace(/\/$/, '');
const TD_API = (process.env.TD_API || 'https://api.twelvedata.com').replace(/\/$/, '');
const BN_API = (process.env.BN_API || 'https://data-api.binance.vision').replace(/\/$/, '');
const CAL_API = process.env.CAL_API || 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const FX_API = (process.env.FX_API || 'https://api.frankfurter.dev/v1').replace(/\/$/, '');
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const SIGNAL_KEY = process.env.SIGNAL_KEY || '';
const CHANNEL_ID = process.env.CHANNEL_ID || '';
const POST_TIMES = (process.env.POST_TIMES || '09:00,19:00').split(',').map(x => x.trim()).filter(x => /^\d{2}:\d{2}$/.test(x));
const POST_TZ = process.env.POST_TZ || 'Europe/Kyiv';
let POSTS = []; try { POSTS = require('./posts.js'); } catch (e) { console.log('posts.js not found'); }
const CHECK_MS = +process.env.CHECK_MS || 15000;
const envAny = (...k) => { for (const x of k) if (process.env[x]) return process.env[x].trim(); return ''; };
const CAP_KEY = envAny('CAP_API_KEY', 'CAPITAL_API_KEY', 'CAP_KEY');
const CAP_ID = envAny('CAP_IDENTIFIER', 'CAP_LOGIN', 'CAP_EMAIL', 'CAPITAL_IDENTIFIER', 'CAPITAL_LOGIN', 'CAPITAL_EMAIL');
const CAP_PASS = envAny('CAP_PASSWORD', 'CAP_PASS', 'CAPITAL_PASSWORD');
const CAP_API = (process.env.CAP_API || (/^(0|false|no|live)$/i.test(process.env.CAP_DEMO || '') ? 'https://api-capital.backend-capital.com' : 'https://demo-api-capital.backend-capital.com')).replace(/\/$/, '');
const MAX_ALERTS = 200, MAX_SYNC = 2 * 1024 * 1024;

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- storage ----------
fs.mkdirSync(DATA_DIR, { recursive: true });
const FILE = path.join(DATA_DIR, 'data.json');
let db = { accounts: {}, devices: {}, codes: {}, alerts: {}, sync: {}, signals: [], tgmap: {}, gmap: {}, shares: {} };
try { db = { ...db, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; log('loaded', FILE); } catch (e) { log('new database at', FILE); }
let saveT = null;
function save() {
  if (saveT) return;
  saveT = setTimeout(() => {
    saveT = null;
    const tmp = FILE + '.tmp';
    fs.writeFile(tmp, JSON.stringify(db), e => { if (e) return log('save error', e.message); fs.rename(tmp, FILE, () => {}); });
  }, 800);
}
const accByChat = chat => (db.tgmap && db.tgmap[chat]) || ('tg' + chat);
function moveData(from, to) {
  if (!from || from === to) return;
  if (db.alerts[from]) { db.alerts[to] = [...(db.alerts[to] || []), ...db.alerts[from]].slice(-MAX_ALERTS); delete db.alerts[from]; }
  if (db.sync[from] && (!db.sync[to] || db.sync[from].ts > db.sync[to].ts)) db.sync[to] = db.sync[from];
  delete db.sync[from];
  for (const u in db.devices) if (db.devices[u] === from) db.devices[u] = to;
}
const rid = (n = 12) => crypto.randomBytes(n).toString('base64url');
const accOf = uid => (typeof uid === 'string' && uid.length >= 16 && uid.length <= 80) ? db.devices[uid] || null : null;

// ---------- i18n for bot messages ----------
const T = {
  uk: {
    hello: 'Привіт! Це бот FreeChart. Він надсилає цінові алерти з сайту 24/7.\n\nЩоб підключити, відкрий сайт → ⚙️ Налаштування → «Підключити Telegram».\n',
    linked: '✅ Telegram підключено до FreeChart. Алерти з сайту приходитимуть сюди навіть коли сайт закритий.',
    badCode: 'Посилання застаріло. Натисни «Підключити Telegram» на сайті ще раз.',
    fired: (s, lvl, p, up) => `🔔 ${s} ${up ? 'піднявся до' : 'опустився до'} ${lvl}\nЗараз: ${p}`,
    none: 'Активних алертів немає. Додай їх на сайті в налаштуваннях.',
    list: 'Активні алерти:',
    help: 'Команди:\n/alerts — активні алерти\n/stop — відключити цей Telegram від сайту',
    stopped: 'Telegram відключено. Алерти більше не надходитимуть.',
    open: 'Відкрити FreeChart',
  },
  en: {
    hello: 'Hi! This is the FreeChart bot. It sends your price alerts from the site 24/7.\n\nTo connect, open the site → ⚙️ Settings → “Connect Telegram”.\n',
    linked: '✅ Telegram is connected to FreeChart. Alerts from the site will arrive here even when the site is closed.',
    badCode: 'The link has expired. Tap “Connect Telegram” on the site again.',
    fired: (s, lvl, p, up) => `🔔 ${s} ${up ? 'rose to' : 'fell to'} ${lvl}\nNow: ${p}`,
    none: 'No active alerts. Add them on the site in Settings.',
    list: 'Active alerts:',
    help: 'Commands:\n/alerts — active alerts\n/stop — disconnect this Telegram from the site',
    stopped: 'Telegram disconnected. Alerts will no longer arrive.',
    open: 'Open FreeChart',
  },
};
T.ru = {
  ...T.en,
  hello: 'Привет! Это бот FreeChart. Он присылает ценовые алерты с сайта 24/7.\n\nЧтобы подключить, открой сайт → ⚙️ Настройки → «Подключить Telegram».\n',
  linked: '✅ Telegram подключён к FreeChart. Алерты с сайта будут приходить сюда, даже когда сайт закрыт.',
  badCode: 'Ссылка устарела. Нажми «Подключить Telegram» на сайте ещё раз.',
  fired: (s, lvl, p, up) => `🔔 ${s} ${up ? 'поднялся до' : 'опустился до'} ${lvl}\nСейчас: ${p}`,
  none: 'Активных алертов нет. Добавь их на сайте в настройках.',
  list: 'Активные алерты:',
  help: 'Команды:\n/alerts — активные алерты\n/stop — отключить этот Telegram от сайта',
  stopped: 'Telegram отключён. Алерты больше не будут приходить.',
  open: 'Открыть FreeChart',
};
const tr = lang => T[lang] || T[(lang || '').slice(0, 2)] || (['ru', 'uk'].includes(lang) ? T[lang] : T.en);

// ---------- symbols & formatting ----------
const isSt = s => s.startsWith('S:');
const isIx = s => s.startsWith('I:');
const isFx = s => s.includes('/');
const label = s => isSt(s) || isIx(s) ? s.slice(2) : isFx(s) ? s : s.replace(/(USDT|USDC|FDUSD|BTC|ETH|EUR|BNB)$/, '/$1');
function fmt(p) {
  if (p == null || !isFinite(p)) return '—';
  const d = p < 0.01 ? 7 : p < 1 ? 5 : p < 20 ? 4 : 2;
  return p.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/,/g, ' ');
}

// ---------- HTTP helpers ----------
async function getJSON(url, opt) {
  const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(15000) });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch (e) { throw new Error('bad json ' + r.status); }
  if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; e.body = j; throw e; }
  return j;
}

// ---------- Twelve Data limiter + cache ----------
const tdHits = [];
async function tdSlot() {
  for (;;) {
    const now = Date.now();
    while (tdHits.length && now - tdHits[0] > 61000) tdHits.shift();
    if (tdHits.length < 7) { tdHits.push(now); return; }
    await new Promise(r => setTimeout(r, 61000 - (now - tdHits[0]) + 50));
  }
}
const tdCache = new Map(), tdWait = new Map();
const TTL = { '1min': 55e3, '5min': 120e3, '15min': 300e3, '1h': 600e3, '4h': 1800e3, '1day': 3600e3, '1week': 6 * 3600e3 };
async function td(pathName, params) {
  if (!TD_KEY) { const e = new Error('no TD_KEY on server'); e.status = 503; throw e; }
  const q = new URLSearchParams(params); q.sort();
  const key = pathName + '?' + q;
  const ttl = pathName === 'time_series' ? (TTL[params.interval] || 300e3) : pathName === 'symbol_search' ? 24 * 3600e3 : 60e3;
  const c = tdCache.get(key);
  if (c && Date.now() - c.t < ttl) return c.v;
  if (tdWait.has(key)) return tdWait.get(key);
  const p = (async () => {
    try {
      if (pathName !== 'symbol_search') await tdSlot();
      q.set('apikey', TD_KEY);
      const v = await getJSON(`${TD_API}/${pathName}?${q}`);
      if (v && v.status === 'error') { if (c) return c.v; const e = new Error(v.message || 'Twelve Data error'); e.status = 502; e.body = v; throw e; }
      tdCache.set(key, { t: Date.now(), v });
      if (tdCache.size > 3000) tdCache.delete(tdCache.keys().next().value);
      return v;
    } finally { tdWait.delete(key); }
  })();
  tdWait.set(key, p);
  return p;
}

// ---------- Capital.com: stock indices (GER40, NAS100 ...) ----------
// name on the site -> [epic candidates, search term]
const IDX = {
  GER40: [['DE40', 'GER40'], 'Germany 40'], NAS100: [['US100', 'NAS100'], 'US Tech 100'], US500: [['US500', 'SPX500'], 'US 500'],
  US30: [['US30', 'DJ30'], 'Wall Street'], UK100: [['UK100', 'FTSE100'], 'UK 100'], JP225: [['J225', 'JP225'], 'Japan 225'],
  FRA40: [['FR40', 'FRA40'], 'France 40'], EU50: [['EU50', 'EU STOCKS 50'], 'Euro Stocks 50'], AUS200: [['AU200', 'AUS200'], 'Australia 200'],
  HK50: [['HK50', 'HK 50'], 'Hong Kong 50'], US2000: [['RTY', 'US2000'], 'US Russell 2000'], VIX: [['VIX'], 'Volatility Index'],
};
const CAP_RES = { '1m': 'MINUTE', '5m': 'MINUTE_5', '15m': 'MINUTE_15', '1h': 'HOUR', '4h': 'HOUR_4', '1d': 'DAY', '1w': 'WEEK' };
const TF_SEC = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400, '1w': 604800 };
const CAP_TTL = { '1m': 15e3, '5m': 25e3, '15m': 30e3, '1h': 45e3, '4h': 60e3, '1d': 120e3, '1w': 600e3 };
const capOn = () => !!(CAP_KEY && CAP_ID && CAP_PASS);
let capSess = null, capLogin = null, capErr = '';
const epics = {};
async function capSession(force) {
  if (!capOn()) throw Object.assign(new Error('indices are not configured on the server'), { status: 503 });
  if (!force && capSess && Date.now() - capSess.used < 8 * 60e3) return capSess;
  if (capLogin) return capLogin;
  capLogin = (async () => {
    try {
      const r = await fetch(CAP_API + '/api/v1/session', { method: 'POST', headers: { 'X-CAP-API-KEY': CAP_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({ identifier: CAP_ID, password: CAP_PASS, encryptedPassword: false }), signal: AbortSignal.timeout(15000) });
      if (!r.ok) { capErr = 'login HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200); throw Object.assign(new Error('Capital.com login failed'), { status: 502 }); }
      capSess = { cst: r.headers.get('cst'), xst: r.headers.get('x-security-token'), used: Date.now() }; capErr = '';
      log('capital: session ok'); return capSess;
    } finally { capLogin = null; }
  })();
  return capLogin;
}
async function capGet(pathQ, retry = true) {
  const S = await capSession();
  const r = await fetch(CAP_API + pathQ, { headers: { CST: S.cst, 'X-SECURITY-TOKEN': S.xst }, signal: AbortSignal.timeout(15000) });
  if ((r.status === 401 || r.status === 403) && retry) { capSess = null; return capGet(pathQ, false); }
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { j = { raw: t.slice(0, 200) }; }
  if (!r.ok) throw Object.assign(new Error('Capital.com HTTP ' + r.status), { status: r.status === 404 ? 404 : 502, body: j });
  S.used = Date.now(); return j;
}
async function epicOf(name) {
  if (epics[name]) return epics[name];
  const d = IDX[name]; if (!d) throw Object.assign(new Error('unknown index'), { status: 404 });
  for (const e of d[0]) { try { const j = await capGet('/api/v1/markets/' + encodeURIComponent(e)); if (j && (j.instrument || j.snapshot)) return (epics[name] = e); } catch (x) { if (x.status !== 404) throw x; } }
  const j = await capGet('/api/v1/markets?searchTerm=' + encodeURIComponent(d[1]));
  const m = (j.markets || []).find(x => /INDICES/i.test(x.instrumentType || '')) || (j.markets || [])[0];
  if (!m) throw Object.assign(new Error('index not found at Capital.com'), { status: 404 });
  return (epics[name] = m.epic);
}
const capCache = new Map(), capWait = new Map();
const mid = o => o ? (o.bid != null ? +o.bid : +o.ask) : NaN;   // bid, like broker charts
async function ixBars(name, tf, n) {
  const res = CAP_RES[tf]; if (!res) throw Object.assign(new Error('bad timeframe'), { status: 400 });
  n = Math.min(3000, Math.max(2, +n || 300));
  const key = name + '|' + tf + '|' + n, c = capCache.get(key);
  if (c && Date.now() - c.t < (CAP_TTL[tf] || 60e3)) return c.v;
  if (capWait.has(key)) return capWait.get(key);
  const p = (async () => {
    try {
      // Capital.com returns at most 1000 candles per call: take the latest page, then step back with from/to windows
      const epic = encodeURIComponent(await epicOf(name)), step = TF_SEC[tf] || 60, iso = t => new Date(t * 1000).toISOString().slice(0, 19);
      const conv = j => (j.prices || []).map(x => ({ time: Math.floor(Date.parse((x.snapshotTimeUTC || x.snapshotTime) + (/Z$/.test(x.snapshotTimeUTC || '') ? '' : 'Z')) / 1000),
        open: mid(x.openPrice), high: mid(x.highPrice), low: mid(x.lowPrice), close: mid(x.closePrice), volume: +x.lastTradedVolume || 0 }))
        .filter(b => isFinite(b.time) && isFinite(b.close));
      let v = conv(await capGet(`/api/v1/prices/${epic}?resolution=${res}&max=${Math.min(1000, n)}`)).sort((a, b) => a.time - b.time);
      let cur = v.length ? v[0].time : 0, empty = 0;
      for (let k = 0; k < 10 && cur && v.length < n && empty < 3; k++) {
        const to = cur - 1, from = to - 999 * step;
        let more = [];
        try { more = conv(await capGet(`/api/v1/prices/${epic}?resolution=${res}&max=1000&from=${iso(from)}&to=${iso(to)}`)); }
        catch (e) { if (e.status !== 404 && e.status !== 400) break; }
        more = more.filter(b => b.time < v[0].time).sort((a, b) => a.time - b.time);
        if (more.length) { v = more.concat(v); cur = v[0].time; empty = 0; } else { cur = from; empty++; }   // a window with no candles (weekend, holiday): keep stepping back
      }
      v = v.slice(-n);
      capCache.set(key, { t: Date.now(), v }); if (capCache.size > 500) capCache.delete(capCache.keys().next().value);
      return v;
    } catch (e) { if (c) return c.v; throw e; } finally { capWait.delete(key); }
  })();
  capWait.set(key, p); return p;
}
async function ixQuote(name) {
  const d = await ixBars(name, '1d', 3); const m = await ixBars(name, '1m', 2).catch(() => null);
  if (!d.length) return null;
  const last = (m && m.length ? m[m.length - 1].close : d[d.length - 1].close), prev = d.length > 1 ? d[d.length - 2].close : d[0].open;
  return { p: last, c: prev ? (last / prev - 1) * 100 : 0 };
}

// ---------- live ticks: Capital.com WebSocket -> browsers via Server-Sent Events ----------
// site symbol -> Capital epic (indices, forex, metals, US stocks); verified once via REST
const METAL = { 'XAU/USD': 'GOLD', 'XAG/USD': 'SILVER', 'XPT/USD': 'PLATINUM', 'XPD/USD': 'PALLADIUM' };
const epicCand = sym => isIx(sym) ? null : METAL[sym] ? [METAL[sym]] : isFx(sym) ? [sym.replace('/', '')] : isSt(sym) ? [sym.slice(2)] : null;
const liveEpic = {}, epicSym = {};          // sym -> epic|false ; epic -> Set(sym)
async function liveEpicOf(sym) {
  if (sym in liveEpic) return liveEpic[sym];
  let e = false;
  try {
    if (isIx(sym)) e = await epicOf(sym.slice(2));
    else for (const c of epicCand(sym) || []) {
      try { const j = await capGet('/api/v1/markets/' + encodeURIComponent(c)); if (j && j.snapshot) { e = c; break; } } catch (x) { if (x.status !== 404) throw x; }
    }
  } catch (x) { return false; }            // temporary error: try again next time
  liveEpic[sym] = e;
  if (e) (epicSym[e] = epicSym[e] || new Set()).add(sym);
  return e;
}
const clients = new Set();                   // {res, syms:Set}
const lastQ = {};                            // sym -> {p,t}
let cws = null, cwsReady = false, cwsSubs = new Set(), cwsPing = null, cwsBackoff = 1000;
function wantedEpics() { const s = new Set(); for (const c of clients) for (const y of c.syms) if (liveEpic[y]) s.add(liveEpic[y]); return s; }
function cwsSend(dest, payload) {
  if (!cws || !cwsReady || !capSess) return;
  cws.send(JSON.stringify({ destination: dest, correlationId: String(Date.now() % 1e9), cst: capSess.cst, securityToken: capSess.xst, ...(payload ? { payload } : {}) }));
}
function cwsSync() {
  const want = wantedEpics();
  if (!want.size) return;
  if (!cws) return cwsOpen();
  const add = [...want].filter(e => !cwsSubs.has(e));
  for (let i = 0; i < add.length; i += 40) { cwsSend('marketData.subscribe', { epics: add.slice(i, i + 40) }); }
  add.forEach(e => cwsSubs.add(e));
}
async function cwsOpen() {
  if (cws || typeof WebSocket === 'undefined' || !capOn()) return;
  try { await capSession(); } catch (e) { return setTimeout(cwsOpen, 15000); }
  cws = new WebSocket(process.env.CAP_WS || 'wss://api-streaming-capital.backend-capital.com/connect');
  cwsReady = false; cwsSubs = new Set();
  cws.onopen = () => { cwsReady = true; cwsBackoff = 1000; log('capital stream: open'); cwsSync();
    clearInterval(cwsPing); cwsPing = setInterval(() => { cwsSend('ping'); if (capSess) capSess.used = Date.now(); }, 120e3); };
  cws.onmessage = ev => {
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.destination === 'quote' && m.payload) {
      const q = m.payload, syms = epicSym[q.epic]; if (!syms) return;
      const price = q.bid != null ? +q.bid : +q.ofr, t = +q.timestamp || Date.now();
      if (!isFinite(price)) return;
      for (const sym of syms) {
        const L = lastQ[sym]; if (L && L.p === price && t - L.t < 1000) continue;
        lastQ[sym] = { p: price, t };
        const line = `data: ${JSON.stringify({ s: sym, p: price, t })}\n\n`;
        for (const c of clients) if (c.syms.has(sym)) { try { c.res.write(line); } catch (e) {} }
      }
    } else if (m.status && m.status !== 'OK') { log('capital stream:', JSON.stringify(m).slice(0, 200)); if (/session|token|auth/i.test(JSON.stringify(m))) { capSess = null; try { cws.close(); } catch (e) {} } }
  };
  cws.onclose = cws.onerror = () => {
    if (!cws) return; cws = null; cwsReady = false; clearInterval(cwsPing);
    if (clients.size) { setTimeout(cwsOpen, cwsBackoff); cwsBackoff = Math.min(60e3, cwsBackoff * 2); }
  };
}
async function liveSSE(req, res, u) {
  const syms = String(u.searchParams.get('syms') || '').split(',').map(x => x.trim().toUpperCase()).filter(x => SYM_RE.test(x)).slice(0, 20);
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive',
    'access-control-allow-origin': '*', 'x-accel-buffering': 'no' });
  res.write('retry: 3000\n\n');
  const c = { res, syms: new Set() }; clients.add(c);
  const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch (e) {} }, 20000);
  req.on('close', () => { clearInterval(hb); clients.delete(c); if (!clients.size && cws) setTimeout(() => { if (!clients.size && cws) { try { cws.close(); } catch (e) {} } }, 60e3); });
  for (const y of syms) { if (await liveEpicOf(y)) { c.syms.add(y); if (lastQ[y]) res.write(`data: ${JSON.stringify({ s: y, ...lastQ[y] })}\n\n`); } }
  res.write(`event: ok\ndata: ${JSON.stringify([...c.syms])}\n\n`);
  cwsSync();
}

// ---------- prices for alerts ----------
async function prices(syms) {
  const out = {};
  for (const s of syms.filter(isIx)) { try { const q = await ixQuote(s.slice(2)); if (q) out[s] = q.p; } catch (e) { log('ix price', s, e.message); } }
  syms = syms.filter(s => !isIx(s));
  const cr = syms.filter(s => !isFx(s) && !isSt(s)), other = syms.filter(s => isFx(s) || isSt(s));
  if (cr.length) {
    for (let i = 0; i < cr.length; i += 100) {
      const chunk = cr.slice(i, i + 100);
      try {
        const j = await getJSON(`${BN_API}/api/v3/ticker/price?symbols=${encodeURIComponent(JSON.stringify(chunk))}`);
        j.forEach(x => out[x.symbol] = +x.price);
      } catch (e) {
        for (const s of chunk) { try { const j = await getJSON(`${BN_API}/api/v3/ticker/price?symbol=${s}`); out[s] = +j.price; } catch (e2) {} }
      }
    }
  }
  if (other.length && TD_KEY) {
    const names = other.map(s => isSt(s) ? s.slice(2) : s);
    try {
      let j = await td('price', { symbol: names.join(',') });
      if (j && j.price != null && names.length === 1) j = { [names[0]]: j };
      other.forEach((s, i) => { const v = j[names[i]]; if (v && v.price != null) out[s] = +v.price; });
    } catch (e) { log('td price', e.message); }
  } else if (other.length) {
    for (const s of other.filter(isFx)) {
      const [a, b] = s.split('/');
      try { const j = await getJSON(`${FX_API}/latest?from=${a}&to=${b}`); if (j.rates && j.rates[b]) out[s] = +j.rates[b]; } catch (e) {}
    }
  }
  return out;
}

let lastTdCheck = 0, checking = false;
async function checkAlerts() {
  if (checking) return; checking = true;
  try {
    const active = [];
    for (const acc in db.alerts) for (const a of db.alerts[acc]) if (!a.fired) active.push([acc, a]);
    if (!active.length) return;
    let syms = [...new Set(active.map(x => x[1].sym))];
    const tdTime = Date.now() - lastTdCheck > 60000;
    if (!tdTime) syms = syms.filter(s => !isFx(s) && !isSt(s) && !isIx(s)); else if (syms.some(s => isFx(s) || isSt(s))) lastTdCheck = Date.now();
    if (!syms.length) return;
    const px = await prices(syms);
    let changed = false;
    for (const [acc, a] of active) {
      const p = px[a.sym]; if (p == null) continue;
      a.last = p;
      const hit = a.dir === 'up' ? p >= a.price : p <= a.price;
      if (!hit) continue;
      a.fired = Date.now(); changed = true;
      const A = db.accounts[acc];
      if (A && A.chat) sendTg(A.chat, tr(A.lang).fired(label(a.sym), fmt(a.price), fmt(p), a.dir === 'up'), A.lang);
    }
    if (changed) save();
  } catch (e) { log('check', e.message); } finally { checking = false; }
}

// ---------- Telegram ----------
let botName = process.env.BOT_NAME || '';
async function tg(method, body) {
  return getJSON(`${TG_API}/bot${BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
}
function sendTg(chat, text, lang) {
  if (!lang) { const a = Object.values(db.accounts).find(x => x.chat === chat); lang = (a && a.lang) || 'uk'; }
  if (!BOT_TOKEN) return;
  tg('sendMessage', { chat_id: chat, text, disable_web_page_preview: true, reply_markup: { inline_keyboard: [[{ text: tr(lang).open, url: SITE_URL }]] } })
    .catch(e => {
      log('send', chat, e.message);
      if (e.status === 403) { for (const id in db.accounts) if (db.accounts[id].chat === chat) db.accounts[id].blocked = true; save(); }
    });
}
async function onMessage(m) {
  const chat = m.chat && m.chat.id, text = (m.text || '').trim();
  if (!chat || !text) return;
  const acc = accByChat(chat);
  const lang = (db.accounts[acc] && db.accounts[acc].lang) || (m.from && m.from.language_code) || 'uk';
  const L = tr(lang);
  if (text.startsWith('/') && await ownerCmd(chat, text)) return;
  if (text.startsWith('/start')) {
    const code = text.split(/\s+/)[1];
    if (!code) return sendTg(chat, L.hello + '\n' + L.help, lang);
    const c = db.codes[code];
    if (!c || c.exp < Date.now()) return sendTg(chat, L.badCode, lang);
    delete db.codes[code];
    const name = [m.from && m.from.first_name, m.from && m.from.last_name].filter(Boolean).join(' ') || (m.from && m.from.username) || 'Telegram';
    const prevAcc = db.devices[c.uid];
    db.tgmap = db.tgmap || {};
    let target = db.tgmap[chat] || null;
    if (!target) target = (prevAcc && db.accounts[prevAcc] && !db.accounts[prevAcc].chat) ? prevAcc : 'tg' + chat;
    // a Google-only account on this device joins the Telegram account
    if (prevAcc && prevAcc !== target) {
      const P = db.accounts[prevAcc];
      if (P && P.google && !(db.accounts[target] && db.accounts[target].google)) { db.accounts[target] = { ...(db.accounts[target] || {}), google: P.google }; db.gmap[P.google.sub] = target; }
      moveData(prevAcc, target); if (P && !P.chat) delete db.accounts[prevAcc];
    }
    const T0 = db.accounts[target] || { created: Date.now() };
    db.accounts[target] = { ...T0, chat, name: T0.google && T0.name ? T0.name : name, tgName: name, user: m.from && m.from.username || '', lang: c.lang || lang, blocked: false };
    db.tgmap[chat] = target;
    db.devices[c.uid] = target;
    save();
    return sendTg(chat, tr(c.lang || lang).linked, c.lang || lang);
  }
  if (text.startsWith('/alerts')) {
    const list = (db.alerts[acc] || []).filter(a => !a.fired);
    return sendTg(chat, list.length ? L.list + '\n' + list.map(a => `• ${label(a.sym)} ${a.dir === 'up' ? '≥' : '≤'} ${fmt(a.price)}`).join('\n') : L.none, lang);
  }
  if (text.startsWith('/stop')) {
    if (db.accounts[acc]) { delete db.accounts[acc].chat; }
    delete db.tgmap[chat];
    if (!(db.accounts[acc] && db.accounts[acc].google)) for (const uid in db.devices) if (db.devices[uid] === acc) delete db.devices[uid];
    save();
    return sendTg(chat, L.stopped, lang);
  }
  return sendTg(chat, L.help, lang);
}
let tgOffset = 0;
async function poll() {
  if (!BOT_TOKEN) return log('BOT_TOKEN is not set: Telegram is off');
  try { const me = await tg('getMe'); botName = me.result.username; log('bot @' + botName); }
  catch (e) { log('getMe failed', e.message); return setTimeout(poll, 30000); }
  try { await tg('setMyCommands', { commands: [{ command: 'alerts', description: 'Active alerts' }, { command: 'stop', description: 'Disconnect' }] }); } catch (e) {}
  for (;;) {
    try {
      const j = await getJSON(`${TG_API}/bot${BOT_TOKEN}/getUpdates?timeout=50&offset=${tgOffset}`, { signal: AbortSignal.timeout(65000) });
      for (const u of j.result || []) { tgOffset = u.update_id + 1; if (u.message) await onMessage(u.message).catch(e => log('msg', e.message)); if (u.callback_query) await onCallback(u.callback_query).catch(e => log('cb', e.message)); }
    } catch (e) { log('poll', e.message); await new Promise(r => setTimeout(r, e.status === 409 ? 10000 : 3000)); }
  }
}


// ---------- channel autoposting ----------
const CH = () => (db.ch = { owner: null, auto: false, paused: false, idx: 0, done: {}, drafts: {}, ...(db.ch || {}) });
const MONTHS = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
function kyivNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: POST_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour === '24' ? '00' : p.hour}:${p.minute}`, d: +p.day, m: +p.month, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function money(v, cur) {
  if (v == null || !isFinite(v)) return '—';
  const d = v >= 1000 ? 0 : v >= 20 ? 2 : 4;
  return (cur || '') + v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/,/g, ' ');
}
const pct = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2).replace('.', ',') + '%';
async function marketPost() {
  const n = kyivNow(), rows = [];
  try {
    const j = await getJSON(`${BN_API}/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(['BTCUSDT', 'ETHUSDT']))}`);
    for (const x of j) {
      const nm = x.symbol === 'BTCUSDT' ? '₿ <b>BTC/USDT</b>' : '◆ <b>ETH/USDT</b>';
      rows.push(`${nm} — ${money(+x.lastPrice, '$')} (${pct(+x.priceChangePercent)} за добу)\nДіапазон доби: ${money(+x.lowPrice, '$')} – ${money(+x.highPrice, '$')}`);
    }
  } catch (e) { log('market crypto', e.message); }
  if (TD_KEY) {
    try {
      const q = await td('quote', { symbol: 'EUR/USD,XAU/USD' });
      for (const [sym, nm, cur] of [['EUR/USD', '💶 <b>EUR/USD</b>', ''], ['XAU/USD', '🥇 <b>Золото XAU/USD</b>', '$']]) {
        const x = q && q[sym]; if (!x || x.close == null) continue;
        const c = +x.close, pc = +x.percent_change;
        rows.push(`${nm} — ${sym === 'EUR/USD' ? c.toFixed(4) : money(c, cur)} (${pct(pc)} за добу)`);
      }
    } catch (e) { log('market fx', e.message); }
  }
  if (!rows.length) return null;
  return `☀️ <b>Ранковий огляд · ${n.d} ${MONTHS[n.m - 1]}</b>\n\n${rows.join('\n\n')}\n\n📈 Графіки з індикаторами, свої рівні й алерти в Telegram — на <a href="${SITE_URL}grafik-btc-usdt.html">графіку BTC</a>.\n\n🌐 <a href="${SITE_URL}">FreeChart</a>\n<i>Не є фінансовою порадою.</i>`;
}
const WD = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const EVT = { 'FOMC Statement': 'Рішення ФРС щодо ставки', 'Federal Funds Rate': 'Ставка ФРС', 'FOMC Press Conference': 'Пресконференція ФРС', 'CPI m/m': 'Інфляція CPI м/м', 'CPI y/y': 'Інфляція CPI р/р', 'Core CPI m/m': 'Базова інфляція CPI м/м', 'Non-Farm Employment Change': 'Зайнятість NFP', 'Unemployment Rate': 'Рівень безробіття', 'Average Hourly Earnings m/m': 'Середня погодинна зарплата', 'Main Refinancing Rate': 'Ставка ЄЦБ', 'Monetary Policy Statement': 'Рішення щодо монетарної політики', 'ECB Press Conference': 'Пресконференція ЄЦБ', 'Advance GDP q/q': 'ВВП (попередні дані)', 'Retail Sales m/m': 'Роздрібні продажі', 'Core Retail Sales m/m': 'Базові роздрібні продажі', 'Core PCE Price Index m/m': 'Базовий індекс цін PCE', 'ISM Manufacturing PMI': 'PMI виробництва (ISM)', 'ISM Services PMI': 'PMI послуг (ISM)', 'PPI m/m': 'Ціни виробників PPI', 'Core PPI m/m': 'Базові ціни виробників PPI', 'Official Bank Rate': 'Ставка Банку Англії', 'JOLTS Job Openings': 'Вакансії JOLTS', 'Unemployment Claims': 'Заявки на допомогу з безробіття' };
const evName = t => EVT[t] || (/Powell|Fed Chair/i.test(t) ? 'Виступ голови ФРС' : /Lagarde/i.test(t) ? 'Виступ голови ЄЦБ' : t);
const FLAG = { USD: '🇺🇸', EUR: '🇪🇺', GBP: '🇬🇧', JPY: '🇯🇵', CHF: '🇨🇭', CAD: '🇨🇦', AUD: '🇦🇺', CNY: '🇨🇳' };
async function weekStats() {
  const out = [];
  for (const [sym, nm] of [['BTCUSDT', '₿ <b>BTC/USDT</b>'], ['ETHUSDT', '◆ <b>ETH/USDT</b>']]) {
    try {
      const k = await getJSON(`${BN_API}/api/v3/klines?symbol=${sym}&interval=1d&limit=8`);
      const last = +k[k.length - 1][4], base = +k[0][4], wk = k.slice(1);
      out.push({ nm, cur: '$', last, ch: (last / base - 1) * 100, hi: Math.max(...wk.map(x => +x[2])), lo: Math.min(...wk.map(x => +x[3])) });
    } catch (e) { log('week crypto', e.message); }
  }
  if (TD_KEY) for (const [sym, nm, cur] of [['EUR/USD', '💶 <b>EUR/USD</b>', ''], ['XAU/USD', '🥇 <b>Золото XAU/USD</b>', '$']]) {
    try {
      const j = await td('time_series', { symbol: sym, interval: '1day', outputsize: '6' }), v = (j.values || []).map(x => ({ c: +x.close, h: +x.high, l: +x.low }));
      if (v.length < 6) continue;
      const wk = v.slice(0, 5);
      out.push({ nm, cur, fx: sym === 'EUR/USD', last: v[0].c, ch: (v[0].c / v[5].c - 1) * 100, hi: Math.max(...wk.map(x => x.h)), lo: Math.min(...wk.map(x => x.l)) });
    } catch (e) { log('week fx', e.message); }
  }
  return out;
}
const px = (r, v) => r.fx ? v.toFixed(4) : money(v, r.cur);
async function weeklyReview() {
  const n = kyivNow(), rows = await weekStats();
  if (!rows.length) return null;
  const best = rows.reduce((a, b) => (b.ch > a.ch ? b : a));
  return `📅 <b>Підсумки торгового тижня · ${n.d} ${MONTHS[n.m - 1]}</b>\n\n` +
    rows.map(r => `${r.nm} — ${px(r, r.last)} (${pct(r.ch)} за тиждень)\nМаксимум тижня: ${px(r, r.hi)} · мінімум: ${px(r, r.lo)}`).join('\n\n') +
    `\n\n🏆 Найкраще за тиждень: ${best.nm.replace(/<\/?b>/g, '')} (${pct(best.ch)})\n\n📈 Подивитися тижневі свічки й намалювати рівні — на <a href="${SITE_URL}">FreeChart</a> (таймфрейм 1Д або 1Т).\n<i>Не є фінансовою порадою.</i>`;
}
async function weekAhead() {
  const n = kyivNow(), rows = await weekStats();
  let ev = [];
  try {
    const cal = await getJSON(CAL_API);
    const tf = new Intl.DateTimeFormat('uk-UA', { timeZone: POST_TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false });
    ev = (Array.isArray(cal) ? cal : []).filter(e => e.impact === 'High' && ['USD', 'EUR', 'GBP'].includes(e.country) && Date.parse(e.date) > Date.now())
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date)).slice(0, 10).map(e => {
        const d = new Date(e.date), p = Object.fromEntries(tf.formatToParts(d).map(x => [x.type, x.value]));
        const wdI = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone: POST_TZ, weekday: 'short' }).format(d));
        return `• ${WD[wdI]} ${p.day}.${p.month}, ${p.hour}:${p.minute} — ${FLAG[e.country] || ''} ${esc(evName(e.title))}${e.forecast ? ` (прогноз ${esc(e.forecast)})` : ''}`;
      });
  } catch (e) { log('calendar', e.message); }
  if (!rows.length && !ev.length) return null;
  let t = `🗓 <b>Тиждень попереду: що важливо знати</b>\n\n`;
  if (rows.length) t += `📍 <b>Рівні минулого тижня</b> — ринок часто реагує на них:\n` + rows.map(r => `${r.nm}: ${px(r, r.lo)} – ${px(r, r.hi)} (зараз ${px(r, r.last)})`).join('\n') + '\n\n';
  if (ev.length) t += `⚡️ <b>Головні події тижня</b> (час київський):\n${ev.join('\n')}\n\nУ ці моменти можлива різка волатильність — постав алерти на рівні заздалегідь.\n\n`;
  return t + `🔔 Алерти в Telegram і графіки — на <a href="${SITE_URL}">FreeChart</a>\n<i>Не є фінансовою порадою.</i>`;
}
function libPost() {
  if (!POSTS.length) return null;
  const c = CH(), p = POSTS[c.idx % POSTS.length]; c.idx = (c.idx + 1) % POSTS.length; save();
  return p.text.replace(/\{SITE\}/g, SITE_URL);
}
async function publish(text) {
  if (!CHANNEL_ID || !BOT_TOKEN) throw new Error('CHANNEL_ID not set');
  await tg('sendMessage', { chat_id: CHANNEL_ID, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
}
async function deliver(text, label, force) {
  if (!text) return;
  const c = CH();
  if (c.auto && !force) { try { await publish(text); log('posted', label); } catch (e) { log('post failed', e.message); if (c.owner) tg('sendMessage', { chat_id: c.owner, text: '⚠️ Не вдалося опублікувати: ' + e.message }).catch(() => {}); } return; }
  if (!c.owner) return log('no owner for draft', label);
  const id = rid(5); c.drafts[id] = { text, t: Date.now() };
  for (const k of Object.keys(c.drafts)) if (Date.now() - c.drafts[k].t > 3 * 86400e3) delete c.drafts[k];
  save();
  await tg('sendMessage', { chat_id: c.owner, text: `📝 <b>Чернетка для каналу</b> (${esc(label)})\n➖➖➖➖➖\n` + text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [[{ text: '✅ Опублікувати', callback_data: 'pub:' + id }, { text: '⏭ Пропустити', callback_data: 'skip:' + id }]] } }).catch(e => log('draft', e.message));
}
let slotBusy = false;
async function slotTick() {
  if (slotBusy || !BOT_TOKEN || !CHANNEL_ID) return; const c = CH(); if (c.paused) return;
  const n = kyivNow();
  for (let i = 0; i < POST_TIMES.length; i++) {
    const t = POST_TIMES[i], key = n.date + ' ' + t;
    if (c.done[key]) continue;
    const [h, m] = t.split(':').map(Number), [nh, nm] = n.hm.split(':').map(Number), diff = (nh * 60 + nm) - (h * 60 + m);
    if (diff < 0 || diff > 30) continue;
    c.done[key] = true; for (const k of Object.keys(c.done)) if (k.slice(0, 10) < n.date.slice(0, 8) + '01' && Object.keys(c.done).length > 200) delete c.done[k];
    save(); slotBusy = true;
    try {
      let text, label;
      if (i === 0 && n.wd === 6) { text = await weeklyReview(); label = 'підсумки тижня'; }
      else if (i === POST_TIMES.length - 1 && i > 0 && n.wd === 0) { text = await weekAhead(); label = 'тиждень попереду'; }
      else if (i === 0) { text = await marketPost(); label = 'ранковий огляд ' + t; }
      else { text = libPost(); label = 'пост ' + t; }
      await deliver(text, label);
    }
    catch (e) { log('slot', e.message); } finally { slotBusy = false; }
  }
}
async function onCallback(q) {
  const c = CH(), chat = q.message && q.message.chat && q.message.chat.id, data = q.data || '';
  const ans = text => tg('answerCallbackQuery', { callback_query_id: q.id, text }).catch(() => {});
  if (!c.owner || chat !== c.owner) return ans('⛔');
  const [act, id] = data.split(':'), d = c.drafts[id];
  if (!d) { ans('Чернетка застаріла'); return tg('editMessageReplyMarkup', { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {}); }
  delete c.drafts[id]; save();
  let note = '⏭ Пропущено';
  if (act === 'pub') { try { await publish(d.text); note = '✅ Опубліковано'; } catch (e) { note = '⚠️ Помилка: ' + e.message; } }
  ans(note);
  tg('editMessageReplyMarkup', { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [[{ text: note, callback_data: 'noop:0' }]] } }).catch(() => {});
}
async function ownerCmd(chat, text) {
  const c = CH(), cmd = text.split(/\s+/)[0].split('@')[0];
  if (cmd === '/admin') {
    if (!SIGNAL_KEY || text.split(/\s+/)[1] !== SIGNAL_KEY) { sendTg(chat, '⛔ Невірний ключ.'); return true; }
    c.owner = chat; save();
    sendTg(chat, `✅ Ти власник каналу.\n\nРежим: ${c.auto ? 'автопублікація' : 'чернетки на підтвердження'}.\nРозклад: щодня ${POST_TIMES.join(', ')} (${POST_TZ}); у суботу зранку — підсумки тижня, у неділю ввечері — огляд на наступний тиждень.\n\nКоманди:\n/status — стан\n/market — ранковий огляд зараз\n/next — наступний пост зараз\n/week — підсумки тижня зараз\n/ahead — огляд на наступний тиждень зараз\n/auto — публікувати без підтвердження\n/manual — надсилати чернетки мені\n/pause — зупинити розклад\n/resume — увімкнути розклад`);
    return true;
  }
  if (!c.owner || chat !== c.owner) return false;
  if (cmd === '/status') { sendTg(chat, `Режим: ${c.auto ? 'автопублікація' : 'чернетки'}${c.paused ? ' (на паузі)' : ''}\nРозклад: ${POST_TIMES.join(', ')} (${POST_TZ})\nКанал: ${CHANNEL_ID || 'не задано'}\nНаступний пост з бібліотеки: ${POSTS.length ? (c.idx % POSTS.length) + 1 : 0} з ${POSTS.length}`); return true; }
  if (cmd === '/market') { const t = await marketPost(); if (!t) sendTg(chat, '⚠️ Не вдалося отримати ціни'); else await deliver(t, 'ранковий огляд', true); return true; }
  if (cmd === '/week') { const t = await weeklyReview(); if (!t) sendTg(chat, '⚠️ Не вдалося отримати дані'); else await deliver(t, 'підсумки тижня', true); return true; }
  if (cmd === '/ahead') { const t = await weekAhead(); if (!t) sendTg(chat, '⚠️ Не вдалося отримати дані'); else await deliver(t, 'тиждень попереду', true); return true; }
  if (cmd === '/next') { await deliver(libPost(), 'пост з бібліотеки', true); return true; }
  if (cmd === '/auto') { c.auto = true; save(); sendTg(chat, '🤖 Автопублікація увімкнена: пости виходитимуть у канал за розкладом без підтвердження.'); return true; }
  if (cmd === '/manual') { c.auto = false; save(); sendTg(chat, '📝 Чернетки: перед публікацією я надсилатиму пост тобі на підтвердження.'); return true; }
  if (cmd === '/pause') { c.paused = true; save(); sendTg(chat, '⏸ Розклад на паузі.'); return true; }
  if (cmd === '/resume') { c.paused = false; save(); sendTg(chat, '▶️ Розклад увімкнено.'); return true; }
  return false;
}
setInterval(slotTick, 30000); setTimeout(slotTick, 5000);

// ---------- HTTP API ----------
const ALLOW = (process.env.ALLOW_ORIGINS || '*').split(',').map(s => s.trim());
function send(res, code, obj, req) {
  const o = req && req.headers.origin;
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': ALLOW.includes('*') ? '*' : (ALLOW.includes(o) ? o : ALLOW[0]),
    'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}
function body(req) {
  return new Promise((ok, bad) => {
    let n = 0; const ch = [];
    req.on('data', d => { n += d.length; if (n > MAX_SYNC + 65536) { bad(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else ch.push(d); });
    req.on('end', () => { try { ok(ch.length ? JSON.parse(Buffer.concat(ch).toString('utf8')) : {}); } catch (e) { bad(Object.assign(new Error('bad json'), { status: 400 })); } });
    req.on('error', bad);
  });
}
const SYM_RE = /^(S:[A-Z0-9.\-]{1,12}|I:[A-Z0-9]{2,8}|[A-Z]{2,6}\/[A-Z]{2,6}|[A-Z0-9]{3,20})$/;
const pubAlert = a => ({ id: a.id, sym: a.sym, price: a.price, dir: a.dir, created: a.created, fired: a.fired || null, last: a.last ?? null });

const pubSig = x => ({ id: x.id, sym: x.sym, side: x.side, price: x.price, sl: x.sl, tp: x.tp, tf: x.tf, note: x.note, time: x.time });
const routes = {
  // forex/crypto bot posts signals here (header-less, key in body)
  'POST /api/signal': async (q, b) => {
    if (!SIGNAL_KEY || b.key !== SIGNAL_KEY) throw Object.assign(new Error('forbidden'), { status: 403 });
    const sym = String(b.sym || '').toUpperCase(), side = b.side === 'sell' ? 'sell' : 'buy', price = +b.price;
    if (!SYM_RE.test(sym) || !(price > 0)) throw Object.assign(new Error('bad signal'), { status: 400 });
    const num = v => (v == null || v === '' || !isFinite(+v) || +v <= 0) ? null : +v;
    const x = { id: rid(6), sym, side, price, sl: num(b.sl), tp: num(b.tp), tf: typeof b.tf === 'string' ? b.tf.slice(0, 4) : '', note: typeof b.note === 'string' ? b.note.slice(0, 200) : '', time: +b.time > 0 ? +b.time : Date.now() };
    db.signals = [...(db.signals || []), x].slice(-500); save();
    if (CHANNEL_ID && BOT_TOKEN) {
      const t = `${side === 'buy' ? '🟢 BUY' : '🔴 SELL'} ${label(sym)}${x.tf ? ' · ' + x.tf : ''}\nВхід: ${fmt(price)}${x.sl ? '\nStop: ' + fmt(x.sl) : ''}${x.tp ? '\nTake: ' + fmt(x.tp) : ''}${x.note ? '\n' + x.note : ''}\n\nНе є фінансовою порадою.`;
      tg('sendMessage', { chat_id: CHANNEL_ID, text: t, disable_web_page_preview: true, reply_markup: { inline_keyboard: [[{ text: '📈 FreeChart', url: SITE_URL + '?s=' + encodeURIComponent(sym) }]] } }).catch(e => log('channel', e.message));
    }
    return { ok: true, signal: pubSig(x) };
  },
  'POST /api/share': async (q, b) => {
    const d = b && b.data; if (!d || typeof d !== 'object') throw Object.assign(new Error('bad share'), { status: 400 });
    const js = JSON.stringify(d); if (js.length > 400000) throw Object.assign(new Error('too large'), { status: 413 });
    db.shares = db.shares || {};
    const keys = Object.keys(db.shares); if (keys.length >= 20000) { keys.sort((a, b) => db.shares[a].t - db.shares[b].t).slice(0, 2000).forEach(k => delete db.shares[k]); }
    let id; do { id = rid(6); } while (db.shares[id]);
    db.shares[id] = { t: Date.now(), d }; save();
    return { id };
  },
  'GET /api/share': async q => {
    const s = db.shares && db.shares[String(q.get('id') || '')];
    if (!s) throw Object.assign(new Error('not found'), { status: 404 });
    return { data: s.d, t: s.t };
  },
  'GET /api/signals': async q => {
    const sym = String(q.get('sym') || '').toUpperCase(), all = db.signals || [];
    return { signals: (sym ? all.filter(x => x.sym === sym) : all).slice(-50).map(pubSig) };
  },
  'GET /api/ix/bars': async q => {
    const name = String(q.get('sym') || '').toUpperCase().replace(/^I:/, '');
    if (!IDX[name]) throw Object.assign(new Error('unknown index'), { status: 404 });
    return { sym: 'I:' + name, bars: await ixBars(name, String(q.get('tf') || '1h'), +q.get('n') || 300) };
  },
  'GET /api/ix/quote': async q => {
    const names = String(q.get('syms') || '').toUpperCase().split(',').map(x => x.replace(/^I:/, '')).filter(x => IDX[x]).slice(0, 20);
    const out = {}; for (const n of names) { try { const v = await ixQuote(n); if (v) out['I:' + n] = v; } catch (e) {} }
    return out;
  },
  'GET /api/ix/list': async () => ({ on: capOn(), list: Object.keys(IDX).map(k => ({ sym: 'I:' + k, name: IDX[k][1] })) }),
  'GET /api/health': async () => ({ ok: true, bot: botName || null, td: !!TD_KEY, ix: capOn() ? (capErr ? 'error: ' + capErr : capSess ? 'ok' : 'configured') : false, live: { stream: !!cwsReady, clients: clients.size, epics: cwsSubs.size }, volume: VOLUME || null, data: DATA_DIR, time: Date.now() }),
  'POST /api/link': async (q, b) => {
    const uid = b.uid; if (typeof uid !== 'string' || uid.length < 16 || uid.length > 80) throw Object.assign(new Error('bad uid'), { status: 400 });
    if (!BOT_TOKEN || !botName) throw Object.assign(new Error('bot is not configured'), { status: 503 });
    for (const k in db.codes) if (db.codes[k].exp < Date.now()) delete db.codes[k];
    const code = rid(9);
    db.codes[code] = { uid, exp: Date.now() + 20 * 60e3, lang: typeof b.lang === 'string' ? b.lang.slice(0, 5) : 'uk' };
    save();
    return { code, url: `https://t.me/${botName}?start=${code}` };
  },
  'GET /api/me': async q => {
    const acc = accOf(q.get('uid')); const A = acc && db.accounts[acc];
    return A ? { linked: true, name: A.name, user: A.user, tg: !!A.chat, google: A.google ? A.google.email : null, blocked: !!A.blocked, bot: botName || null, gid: GOOGLE_CLIENT_ID || null } : { linked: false, bot: botName || null, gid: GOOGLE_CLIENT_ID || null };
  },
  'POST /api/google': async (q, b) => {
    if (!GOOGLE_CLIENT_ID) throw Object.assign(new Error('google is not configured'), { status: 503 });
    const uid = b.uid; if (typeof uid !== 'string' || uid.length < 16 || uid.length > 80) throw Object.assign(new Error('bad uid'), { status: 400 });
    if (typeof b.credential !== 'string' || b.credential.length > 5000) throw Object.assign(new Error('bad credential'), { status: 400 });
    let t; try { t = await getJSON((process.env.G_TOKENINFO || 'https://oauth2.googleapis.com/tokeninfo') + '?id_token=' + encodeURIComponent(b.credential)); } catch (e) { throw Object.assign(new Error('invalid google token'), { status: 401 }); }
    if (t.aud !== GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(t.iss) || +t.exp * 1000 < Date.now() || !t.sub) throw Object.assign(new Error('invalid google token'), { status: 401 });
    const g = { sub: t.sub, email: t.email || '', name: t.name || t.given_name || t.email || 'Google' };
    db.gmap = db.gmap || {};
    const cur = accOf(uid), ex = db.gmap[g.sub];
    let acc;
    if (ex && db.accounts[ex]) { acc = ex; if (cur && cur !== ex) { const C = db.accounts[cur]; if (C && C.chat && !db.accounts[ex].chat) { db.accounts[ex].chat = C.chat; db.tgmap[C.chat] = ex; } moveData(cur, ex); if (C) delete db.accounts[cur]; } }
    else if (cur && db.accounts[cur]) { acc = cur; }
    else { acc = 'g' + g.sub; db.accounts[acc] = { created: Date.now(), name: g.name, lang: typeof b.lang === 'string' ? b.lang.slice(0, 5) : 'uk' }; }
    db.accounts[acc].google = g; if (!db.accounts[acc].name) db.accounts[acc].name = g.name;
    db.gmap[g.sub] = acc; db.devices[uid] = acc; save();
    return { ok: true, name: db.accounts[acc].name, email: g.email };
  },
  'POST /api/unlink': async (q, b) => { if (accOf(b.uid)) { delete db.devices[b.uid]; save(); } return { ok: true }; },
  'POST /api/lang': async (q, b) => { const acc = accOf(b.uid); if (acc && db.accounts[acc] && typeof b.lang === 'string') { db.accounts[acc].lang = b.lang.slice(0, 5); save(); } return { ok: true }; },
  'GET /api/alerts': async q => {
    const acc = accOf(q.get('uid')); if (!acc) throw Object.assign(new Error('not linked'), { status: 401 });
    return { alerts: (db.alerts[acc] || []).map(pubAlert) };
  },
  'POST /api/alerts': async (q, b) => {
    const acc = accOf(b.uid); if (!acc) throw Object.assign(new Error('not linked'), { status: 401 });
    const sym = String(b.sym || ''), price = +b.price, dir = b.dir === 'down' ? 'down' : 'up';
    if (!SYM_RE.test(sym) || !(price > 0) || !isFinite(price)) throw Object.assign(new Error('bad alert'), { status: 400 });
    const list = db.alerts[acc] = db.alerts[acc] || [];
    if (list.length >= MAX_ALERTS) { const i = list.findIndex(a => a.fired); if (i >= 0) list.splice(i, 1); else throw Object.assign(new Error('too many alerts'), { status: 429 }); }
    const a = { id: typeof b.id === 'string' && /^[\w-]{4,40}$/.test(b.id) ? b.id : rid(6), sym, price, dir, created: Date.now(), fired: null };
    const j = list.findIndex(x => x.id === a.id); if (j >= 0) list[j] = a; else list.push(a);
    save(); setTimeout(checkAlerts, 300);
    return { alert: pubAlert(a) };
  },
  'DELETE /api/alerts': async (q, b) => {
    const acc = accOf(b.uid || q.get('uid')); if (!acc) throw Object.assign(new Error('not linked'), { status: 401 });
    const id = b.id || q.get('id');
    db.alerts[acc] = (db.alerts[acc] || []).filter(a => id === '*fired' ? !a.fired : a.id !== id); save();
    return { ok: true };
  },
  'GET /api/sync': async q => {
    const acc = accOf(q.get('uid')); if (!acc) throw Object.assign(new Error('not linked'), { status: 401 });
    const s = db.sync[acc]; return s ? { ts: s.ts, data: s.data } : { ts: 0, data: null };
  },
  'PUT /api/sync': async (q, b) => {
    const acc = accOf(b.uid); if (!acc) throw Object.assign(new Error('not linked'), { status: 401 });
    const ts = +b.ts; if (!(ts > 0) || !b.data || typeof b.data !== 'object') throw Object.assign(new Error('bad sync'), { status: 400 });
    if (JSON.stringify(b.data).length > MAX_SYNC) throw Object.assign(new Error('too large'), { status: 413 });
    const cur = db.sync[acc];
    if (cur && cur.ts > ts && !b.force) return { ok: false, ts: cur.ts, data: cur.data, newer: true };
    db.sync[acc] = { ts, data: b.data }; save();
    return { ok: true, ts };
  },
};

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') return send(res, 204, {}, req);
    const u = new URL(req.url, 'http://x');
    if (req.method === 'GET' && u.pathname === '/') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('FreeChart server is running. Site: ' + SITE_URL); }
    if (req.method === 'GET' && u.pathname.startsWith('/api/td/')) {
      const p = u.pathname.slice(8);
      if (!['time_series', 'quote', 'price', 'symbol_search'].includes(p)) return send(res, 404, { error: 'not found' }, req);
      const params = {}; for (const [k, v] of u.searchParams) if (['symbol', 'interval', 'outputsize', 'timezone'].includes(k)) params[k] = String(v).slice(0, 400);
      if (params.outputsize) params.outputsize = String(Math.min(5000, Math.max(1, +params.outputsize || 30)));
      return send(res, 200, await td(p, params), req);
    }
    if (req.method === 'GET' && u.pathname === '/api/live') return liveSSE(req, res, u);
    const h = routes[req.method + ' ' + u.pathname];
    if (!h) return send(res, 404, { error: 'not found' }, req);
    const b = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await body(req) : {};
    send(res, 200, await h(u.searchParams, b), req);
  } catch (e) {
    send(res, e.status || 500, { error: e.message, ...(e.body && e.body.message ? { message: e.body.message } : {}) }, req);
  }
});
server.listen(PORT, () => log('listening on', PORT, '| data', DATA_DIR, '| td', !!TD_KEY, '| indices', capOn() ? CAP_API : 'off'));
if (capOn()) setTimeout(() => capSession().catch(e => log('capital', e.message, capErr)), 2000);
setInterval(checkAlerts, CHECK_MS);
poll();
process.on('SIGTERM', () => { try { fs.writeFileSync(FILE, JSON.stringify(db)); } catch (e) {} process.exit(0); });
