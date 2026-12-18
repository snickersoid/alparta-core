// Intake of the price-tracker browser extension history.
// The extension sends batches of events (product view, search, watch) only if the user enabled "Save history in the cloud".
// Storage: a separate database data/cenoskop.db, unrelated to the site database. A user can fetch their own history back by their key
// (restore on a new device); a site admin can export everything.
const path = require('path'), crypto = require('crypto');
const Database = require('better-sqlite3');

module.exports = function mount(app, { requireUser, isAdmin }) {
  const db = new Database(path.join(__dirname, 'data', 'cenoskop.db'));
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS installs (id TEXT PRIMARY KEY, key_hash TEXT, ver TEXT, role TEXT, created_at TEXT DEFAULT (datetime('now')), last_at TEXT, events INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, install TEXT, type TEXT, mp TEXT, item TEXT, q TEXT, title TEXT, brand TEXT,
      price INTEGER, old INTEGER, url TEXT, image TEXT, t INTEGER, raw TEXT, got_at TEXT DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS ev_install ON events(install, t); CREATE INDEX IF NOT EXISTS ev_item ON events(mp, item);`);
  const hash = k => crypto.createHash('sha256').update(String(k)).digest('hex');
  const cut = (v, n) => v == null ? null : String(v).slice(0, n);
  const int = v => Number.isFinite(+v) ? Math.round(+v) : null;
  const seen = new Map();   // simple rate limit: at most 30 batches per minute per install

  const cors = (req, res, next) => { res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS' }); if (req.method === 'OPTIONS') return res.sendStatus(204); next(); };
  app.use('/api/cs/v1', cors);   // express 5: no wildcard pattern

  app.post('/api/cs/v1/log', cors, require('express').json({ limit: '1mb' }), (req, res) => {
    const b = req.body || {}, id = String(b.install || '');
    if (!/^[a-f0-9-]{20,64}$/i.test(id) || !b.key || !Array.isArray(b.events)) return res.status(400).json({ ok: false });
    const now = Date.now(), w = (seen.get(id) || []).filter(t => now - t < 60e3); if (w.length >= 30) return res.status(429).json({ ok: false }); w.push(now); seen.set(id, w);
    const inst = db.prepare('SELECT * FROM installs WHERE id=?').get(id);
    if (inst && inst.key_hash !== hash(b.key)) return res.status(403).json({ ok: false });
    if (!inst) db.prepare('INSERT INTO installs (id, key_hash, ver, role) VALUES (?,?,?,?)').run(id, hash(b.key), cut(b.ver, 20), cut(b.role, 10));
    const ins = db.prepare('INSERT INTO events (install, type, mp, item, q, title, brand, price, old, url, image, t, raw) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
    const ev = b.events.slice(0, 500);
    db.transaction(() => { for (const e of ev) ins.run(id, cut(e.type, 20), cut(e.mp, 8), cut(e.id, 40), cut(e.q, 200), cut(e.title, 300), cut(e.brand, 100), int(e.price), int(e.old), cut(e.url, 400), cut(e.image, 400), int(e.t) || now, cut(JSON.stringify(e.extra || null), 2000)); })();
    db.prepare("UPDATE installs SET last_at=datetime('now'), ver=?, role=?, events=events+? WHERE id=?").run(cut(b.ver, 20), cut(b.role, 10), ev.length, id);
    res.json({ ok: true, n: ev.length });
  });

  // own history back: by install id and its secret key
  app.post('/api/cs/v1/history', cors, require('express').json({ limit: '4kb' }), (req, res) => {
    const b = req.body || {}, inst = db.prepare('SELECT * FROM installs WHERE id=?').get(String(b.install || ''));
    if (!inst || inst.key_hash !== hash(b.key)) return res.status(403).json({ ok: false });
    const rows = db.prepare('SELECT type, mp, item AS id, q, title, brand, price, old, url, image, t FROM events WHERE install=? ORDER BY t DESC LIMIT 20000').all(inst.id);
    res.json({ ok: true, events: rows });
  });


  // ---------- Telegram notifications via a bot ----------
  // Linking is done by the bot service: it binds an install to a chat using the one-time code from /tg/code.
  db.exec(`CREATE TABLE IF NOT EXISTS tg_links (install TEXT PRIMARY KEY, chat_id INTEGER, name TEXT, linked_at TEXT DEFAULT (datetime('now')), sent INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS tg_codes (code TEXT PRIMARY KEY, install TEXT, exp INTEGER);`);
  const envFile = Object.fromEntries((() => { try { return require('fs').readFileSync(path.join(__dirname, '.env'), 'utf8'); } catch { return ''; } })().split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
  const ZBOT = envFile.TRACKER_BOT_TOKEN, ZNAME = envFile.TRACKER_BOT_NAME || process.env.TRACKER_BOT_NAME || '';
  const tgSent = new Map();   // at most 30 messages per hour per install
  const auth = (b, create) => {
    const id = String(b.install || ''); if (!/^[a-f0-9-]{20,64}$/i.test(id) || !b.key) return null;
    const inst = db.prepare('SELECT * FROM installs WHERE id=?').get(id);
    if (inst) return inst.key_hash === hash(b.key) ? inst : null;
    if (!create) return null;
    db.prepare('INSERT INTO installs (id, key_hash, ver, role) VALUES (?,?,?,?)').run(id, hash(b.key), cut(b.ver, 20), null);
    return db.prepare('SELECT * FROM installs WHERE id=?').get(id);
  };
  const tgJson = require('express').json({ limit: '8kb' });
  app.post('/api/cs/v1/tg/code', cors, tgJson, (req, res) => {
    const inst = auth(req.body || {}, true); if (!inst) return res.status(403).json({ ok: false });
    const code = crypto.randomBytes(12).toString('base64url');
    db.prepare('INSERT INTO tg_codes (code, install, exp) VALUES (?,?,?)').run(code, inst.id, Date.now() + 30 * 60e3);
    res.json({ ok: true, url: `https://t.me/${ZNAME}?start=${code}` });
  });
  app.post('/api/cs/v1/tg/status', cors, tgJson, (req, res) => {
    const inst = auth(req.body || {}, false); if (!inst) return res.json({ ok: true, linked: false });
    const l = db.prepare('SELECT name FROM tg_links WHERE install=?').get(inst.id);
    res.json({ ok: true, linked: !!l, name: l ? l.name : '' });
  });
  app.post('/api/cs/v1/tg/unlink', cors, tgJson, (req, res) => {
    const inst = auth(req.body || {}, false); if (!inst) return res.status(403).json({ ok: false });
    db.prepare('DELETE FROM tg_links WHERE install=?').run(inst.id); res.json({ ok: true });
  });
  const okUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)(wildberries\.ru|ozon\.ru|market\.yandex\.ru|aliexpress\.ru)$/.test(x.hostname) ? x.toString() : ''; } catch { return ''; } };
  const h = s => String(s == null ? '' : s).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  app.post('/api/cs/v1/tg/send', cors, tgJson, async (req, res) => {
    const b = req.body || {}, inst = auth(b, false); if (!inst) return res.status(403).json({ ok: false });
    const l = db.prepare('SELECT * FROM tg_links WHERE install=?').get(inst.id); if (!l || !ZBOT) return res.json({ ok: false, linked: false });
    const now = Date.now(), w = (tgSent.get(inst.id) || []).filter(t => now - t < 3600e3); if (w.length >= 30) return res.status(429).json({ ok: false }); w.push(now); tgSent.set(inst.id, w);
    const url = okUrl(b.url);
    const text = `🔔 <b>${h(cut(b.title, 200))}</b>` + (b.text ? '\n\n' + h(cut(b.text, 1000)) : '') + (url ? `\n\n<a href="${h(url)}">Открыть товар</a>` : '');
    try {
      const r = await fetch(`https://api.telegram.org/bot${ZBOT}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: l.chat_id, text, parse_mode: 'HTML', disable_web_page_preview: !url }), signal: AbortSignal.timeout(15000) }).then(x => x.json());
      if (!r.ok && r.error_code === 403) { db.prepare('DELETE FROM tg_links WHERE install=?').run(inst.id); return res.json({ ok: false, linked: false }); }   // the user blocked the bot
      if (r.ok) db.prepare('UPDATE tg_links SET sent=sent+1 WHERE install=?').run(inst.id); db.prepare("UPDATE installs SET last_at=datetime('now') WHERE id=?").run(inst.id);
      res.json({ ok: !!r.ok });
    } catch { res.json({ ok: false }); }
  });

  // delete everything of one's own from the server (privacy policy): events, Telegram link, codes and the install itself
  app.post("/api/cs/v1/delete", cors, require("express").json({ limit: "4kb" }), (req, res) => {
    const b = req.body || {}, inst = db.prepare("SELECT * FROM installs WHERE id=?").get(String(b.install || ""));
    if (!inst) return res.json({ ok: true, n: 0 });   // nothing on the server - nothing to delete
    if (inst.key_hash !== hash(b.key)) return res.status(403).json({ ok: false });
    const n = db.transaction(() => {
      const e = db.prepare("DELETE FROM events WHERE install=?").run(inst.id).changes;
      db.prepare("DELETE FROM tg_links WHERE install=?").run(inst.id); db.prepare("DELETE FROM tg_codes WHERE install=?").run(inst.id);
      db.prepare("DELETE FROM installs WHERE id=?").run(inst.id); return e;
    })();
    res.json({ ok: true, n });
  });

  // admin: summary and full export
  app.get('/admin/cenoskop', requireUser, (req, res) => {
    if (!isAdmin(req.user)) return res.status(403).send('Нет доступа');
    if (req.query.export) {
      res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Content-Disposition': 'attachment; filename="cenoskop-events.ndjson"' });
      for (const r of db.prepare('SELECT * FROM events ORDER BY id').iterate()) res.write(JSON.stringify(r) + '\n');
      return res.end();
    }
    const st = db.prepare("SELECT (SELECT count(*) FROM installs) installs, (SELECT count(*) FROM events) events, (SELECT count(*) FROM events WHERE type='view') views, (SELECT count(*) FROM events WHERE type='search') searches, (SELECT count(*) FROM installs WHERE last_at > datetime('now','-1 day')) active").get();
    const top = db.prepare("SELECT mp, item, max(title) title, count(*) n FROM events WHERE type='view' GROUP BY mp, item ORDER BY n DESC LIMIT 20").all();
    const q = db.prepare("SELECT q, count(*) n FROM events WHERE type='search' AND q IS NOT NULL GROUP BY lower(q) ORDER BY n DESC LIMIT 20").all();
    const e = s => String(s == null ? '' : s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
    res.send(`<!doctype html><meta charset=utf-8><title>Ценоскоп — история</title><body style="font-family:system-ui;max-width:900px;margin:30px auto;color:#0f1b33">
      <h2>Ценоскоп: история пользователей</h2><p>Установок с включённым облаком: <b>${st.installs}</b>, активных за сутки: <b>${st.active}</b>. Событий: <b>${st.events}</b> (просмотров ${st.views}, поисков ${st.searches}).</p>
      <p><a href="?export=1">Выгрузить всё (NDJSON)</a></p>
      <h3>Чаще всего смотрят</h3><ol>${top.map(r => `<li>${e(r.mp)} ${e(r.item)} — ${e(r.title)} · ${r.n}</li>`).join('')}</ol>
      <h3>Частые поиски</h3><ol>${q.map(r => `<li>${e(r.q)} · ${r.n}</li>`).join('')}</ol></body>`);
  });
};
