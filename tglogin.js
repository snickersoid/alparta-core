// Site login via Telegram: a button on the login page -> the bot (/start l_<code>) confirms,
// the login page learns about it by polling and receives a session. The code is bound to the browser (cookie al_tgl),
// so a foreign link cannot be intercepted.
// After confirmation the bot sends a "log in" button: a signed one-time link /login/tg/go?c=<code>&s=<hmac>
// (15 minutes, single use) that logs in the browser where it was opened (on phones the original tab may have been unloaded). Polling is kept.
// After login an admin goes to /admin, a customer to /lk.
const crypto = require('crypto');
module.exports = function mount(app, { db, auth, login, tgNotify, safeNext, SECRET, BASE_URL, isAdmin }) {
  db.exec(`CREATE TABLE IF NOT EXISTS tg_logins (code TEXT PRIMARY KEY, user_id INTEGER, created_at TEXT DEFAULT (datetime('now')), used INTEGER DEFAULT 0)`);
  for (const c of ['nxt TEXT', 'go_used INTEGER DEFAULT 0']) { try { db.exec('ALTER TABLE tg_logins ADD COLUMN ' + c); } catch { /* already exists */ } }
  const fresh = r => r && Date.now() - new Date(r.created_at.replace(' ', 'T') + 'Z').getTime() < 15 * 60e3;
  const sign = code => crypto.createHmac('sha256', SECRET).update('tgo:' + code).digest('base64url').slice(0, 32);
  const dest = (u, nxt) => (isAdmin(u) && (!nxt || nxt === '/lk')) ? '/admin' : (nxt || '/lk');
  const TG = '<svg viewBox="0 0 24 24" width=26 height=26 fill=currentColor aria-hidden=true><path d="M9.8 15.6l-.4 4.1c.6 0 .9-.3 1.2-.6l2.9-2.7 6 4.4c1.1.6 1.9.3 2.2-1L24 4.3c.4-1.6-.6-2.3-1.6-1.9L1.6 10.5c-1.5.6-1.5 1.4-.3 1.8l5.4 1.7L19.2 6c.6-.4 1.1-.2.7.2z"/></svg>';
  app.get('/login/tg', (req, res) => {
    const code = crypto.randomBytes(16).toString('base64url');
    const next = safeNext(String(req.query.next || '/lk'));
    db.prepare('INSERT INTO tg_logins (code, nxt) VALUES (?,?)').run(code, next);
    db.prepare("DELETE FROM tg_logins WHERE created_at < datetime('now','-1 day')").run();
    res.cookie('al_tgl', code, { httpOnly: true, sameSite: 'lax', secure: true, maxAge: 15 * 60e3 });
    res.send(auth('Вход через Telegram', `<p class=tg-hint style=margin:0>Откроется Telegram, нажмите «Запустить» — и вы в кабинете.</p>
      <p style=margin-top:16px><a class=tg-big href="https://t.me/NewALPARTABot?start=l_${code}">${TG}Открыть Telegram</a></p>
      <ol class=muted style="font-size:14.5px;line-height:1.6;padding-left:20px;margin:18px 0 0"><li>Нажмите кнопку выше — откроется бот @NewALPARTABot.</li><li>Нажмите в нём «Запустить» (Start).</li><li>Бот пришлёт кнопку «✅ Войти на сайт» — нажмите её. Если эта страница ещё открыта, она войдёт сама.</li></ol>
      <p class=muted style=text-align:center;margin-top:14px id=st>Ждём подтверждения в Telegram…</p><p class=muted style=text-align:center><a href=/login>← Войти по почте</a></p>
      <script>setInterval(function(){fetch('/login/tg/state',{credentials:'same-origin'}).then(function(r){return r.json()}).then(function(d){if(d.ok)location.href=d.to||${JSON.stringify(next).replace(/[<>&]/g, c => String.fromCharCode(92) + 'u00' + c.charCodeAt(0).toString(16).padStart(2, '0'))};else if(d.error==='expired')document.getElementById('st').textContent='Ссылка устарела, обновите страницу.'})},2500)</script>`));
  });
  app.get('/login/tg/state', (req, res) => {
    const code = String(req.cookies.al_tgl || ''); const r = code && db.prepare('SELECT * FROM tg_logins WHERE code=?').get(code);
    if (!r || !fresh(r)) return res.json({ ok: false, error: 'expired' });
    if (!r.user_id || r.used) return res.json({ ok: false });
    db.prepare('UPDATE tg_logins SET used=1 WHERE code=?').run(code);
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(r.user_id);
    if (!u || !u.active) return res.json({ ok: false, error: 'blocked' });
    db.prepare("UPDATE users SET last_login=datetime('now') WHERE id=?").run(u.id);
    login(res, u); res.clearCookie('al_tgl'); res.json({ ok: true, to: dest(u, r.nxt) });
  });
  // one-time link from the bot button
  app.get('/login/tg/go', (req, res) => {
    const c = String(req.query.c || ''), s = String(req.query.s || '');
    const bad = (t, extra) => res.status(400).send(auth('Вход через Telegram', `<p class=err>${t}</p>${extra || ''}<p style=margin-top:16px><a class=tg-big href=/login/tg>${TG}Войти через Telegram ещё раз</a></p><p class=muted style=text-align:center;margin-top:12px><a href=/login>Войти по почте</a></p>`));
    const ok = c && s.length === sign(c).length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(sign(c)));
    if (!ok) return bad('Ссылка недействительна.');
    if (/bot|crawler|spider|preview|facebookexternalhit|slackbot/i.test(req.get('user-agent') || '')) return res.status(200).send('ok');   // a link preview must not burn the single attempt
    const r = db.prepare('SELECT * FROM tg_logins WHERE code=?').get(c);
    if (!r || !fresh(r) || !r.user_id) return bad('Ссылка устарела (она живёт 15 минут).');
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(r.user_id);
    if (!u || !u.active) return bad('Кабинет отключён. Напишите в поддержку.');
    if (req.user && req.user.id === u.id) return res.redirect(dest(u, r.nxt));
    const took = db.prepare('UPDATE tg_logins SET go_used=1 WHERE code=? AND go_used=0').run(c);
    if (!took.changes) return bad('Эта ссылка уже использована.');
    db.prepare("UPDATE users SET last_login=datetime('now') WHERE id=?").run(u.id);
    login(res, u); res.clearCookie('al_tgl'); res.redirect(dest(u, r.nxt));
  });
  // the bot confirms: the account is looked up by Telegram id, created if missing
  app.post('/api/tglogin', require('express').json({ limit: '4kb' }), (req, res) => {
    if (!/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress) || !process.env.BOT_LINK_SECRET || req.get('x-link-secret') !== process.env.BOT_LINK_SECRET) return res.status(403).json({ ok: false });
    const { code, tg } = req.body || {}; const id = String((tg && tg.id) || '').replace(/\D/g, '');
    const r = db.prepare('SELECT * FROM tg_logins WHERE code=?').get(String(code || ''));
    if (!id) return res.json({ ok: false }); if (!r || !fresh(r) || r.used) return res.json({ ok: false, error: 'expired' });
    let u = db.prepare('SELECT * FROM users WHERE tg_id=?').get(id);
    if (!u) {
      const info = db.prepare("INSERT INTO users (email, name, tg_id, tg_username, email_verified, last_ip) VALUES (?,?,?,?,1,'telegram')").run(`tg${id}@telegram.alparta`, String(tg.name || '').slice(0, 80), id, String(tg.username || '').slice(0, 60));
      u = db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
      tgNotify(`Новый аккаунт через Telegram (вход на сайт): ${u.tg_username ? '@' + u.tg_username : u.name}`);
    }
    db.prepare('UPDATE tg_logins SET user_id=? WHERE code=?').run(u.id, r.code);
    res.json({ ok: true, go: `${BASE_URL}/login/tg/go?c=${encodeURIComponent(r.code)}&s=${sign(r.code)}`, admin: !!isAdmin(u) });
  });
};
