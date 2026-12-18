// Extension sign-in through an alparta.ru account (e-mail, with Telegram as an addition).
// The extension generates a code and opens /x/login?code=...; the person signs in by e-mail (regular dashboard) or via the @NewALPARTABot bot
// and confirms; the extension, polling /api/xlink?code=..., receives the user key "u.<id>.<signature>" (limits are 4x higher).
const crypto = require('crypto');
module.exports = function mount(app, { db, auth, esc, tgNotify, requireUser, clientIp, mail }) {
  db.exec(`CREATE TABLE IF NOT EXISTS ext_links (code TEXT PRIMARY KEY, user_id INTEGER, via TEXT, created_at TEXT DEFAULT (datetime('now')), linked_at TEXT, taken_at TEXT)`);
  for (const c of ['tg_id TEXT', 'tg_username TEXT', 'ext_linked INTEGER DEFAULT 0']) { try { db.exec('ALTER TABLE users ADD COLUMN ' + c); } catch {} }
  const CODE = /^[A-Za-z0-9_-]{16,40}$/;
  const userKey = uid => 'u.' + uid + '.' + crypto.createHmac('sha256', process.env.EXT_USER_SECRET || '').update(String(uid)).digest('base64url').slice(0, 22);
  const fresh = r => r && Date.now() - new Date(r.created_at.replace(' ', 'T') + 'Z').getTime() < 30 * 60e3;
  function link(code, uid, via) {
    db.prepare("INSERT INTO ext_links (code) VALUES (?) ON CONFLICT(code) DO NOTHING").run(code);
    db.prepare("UPDATE ext_links SET user_id=?, via=?, linked_at=datetime('now') WHERE code=?").run(uid, via, code);
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
    // mail about a new extension sign-in (service / security)
    if (mail) mail.notify(u, 'extLinked', { when: new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) }).catch(() => {});
    if (!u.ext_linked) { db.prepare('UPDATE users SET ext_linked=1 WHERE id=?').run(uid); tgNotify(`Расширение подключено к аккаунту (${via === 'tg' ? 'через Telegram' : 'почтой'}): ${u.tg_username ? '@' + u.tg_username : u.email}${u.name ? ', ' + u.name : ''}`); }
  }
  const BENEFITS = `<ul style="text-align:left;color:var(--muted);margin:14px 0 18px;padding-left:20px;line-height:1.8"><li>600 карточек в день вместо 150</li><li>Ваш аккаунт работает и на сайте, и в боте</li><li>Проценка прайсов и кабинет alparta.ru</li></ul>`;
  const wrong = () => auth('Ссылка устарела', '<p class=muted style=text-align:center>Нажмите «Войти» в расширении ещё раз — откроется новая страница входа.</p>');

  app.get('/x/login', (req, res) => {
    const code = String(req.query.code || ''); if (!CODE.test(code)) return res.send(wrong());
    db.prepare("INSERT INTO ext_links (code) VALUES (?) ON CONFLICT(code) DO NOTHING").run(code);
    const r = db.prepare('SELECT * FROM ext_links WHERE code=?').get(code);
    if (!fresh(r)) return res.send(wrong());
    if (r.user_id) return res.send(auth('Расширение подключено', `<p class=ok style=text-align:center>Готово! Можно вернуться в браузер — расширение уже знает ваш аккаунт.</p><p style=text-align:center><a class="btn ghost" href=/lk>Открыть кабинет</a></p>`));
    const next = encodeURIComponent('/x/login?code=' + code);
    const tgBtn = `<a class="btn lg" style="width:100%;background:#229ED9" href="https://t.me/NewALPARTABot?start=x_${code}" target=_blank rel=noopener>✈️ Войти через Telegram</a>`;
    if (req.user) return res.send(auth('Подключить расширение', `<p class=muted style=text-align:center>Расширение ALPARTA будет работать с вашим аккаунтом <b>${esc(req.user.tg_username ? '@' + req.user.tg_username : req.user.email)}</b>.</p>${BENEFITS}
      <form method=post action=/x/login><input type=hidden name=code value="${code}"><button class="btn grad lg" style=width:100%>Подключить расширение</button></form>
      <p class=muted style=text-align:center;margin-top:14px>Другой аккаунт? <a href="/logout?next=${next}">Выйти и войти заново</a></p>`));
    res.send(auth('Вход в расширение ALPARTA', `<p class=muted style=text-align:center>Войдите удобным способом — расширение подключится к вашему аккаунту.</p>${BENEFITS}
      <a class="btn grad lg" style=width:100% href="/login?next=${next}">Войти по почте</a>
      <div style="display:flex;align-items:center;gap:10px;margin:14px 0;color:var(--muted);font-size:13px"><span style="flex:1;height:1px;background:var(--line)"></span>или<span style="flex:1;height:1px;background:var(--line)"></span></div>
      ${tgBtn}
      <p class=muted style=text-align:center;margin-top:16px>Нет аккаунта? <a href="/register?x=${code}">Создать по почте</a> или просто войдите через Telegram — аккаунт создастся сам.</p>
      <script>setInterval(function(){fetch('/api/xlink/state?code=${code}').then(function(r){return r.json()}).then(function(d){if(d.linked)location.reload()})},3000)</script>`));
  });
  app.post('/x/login', requireUser, (req, res) => {
    const code = String(req.body.code || ''); const r = CODE.test(code) && db.prepare('SELECT * FROM ext_links WHERE code=?').get(code);
    if (!fresh(r)) return res.send(wrong());
    link(code, req.user.id, 'email'); res.redirect('/x/login?code=' + code);
  });
  // the sign-in page refreshes itself once the person confirmed in Telegram
  app.get('/api/xlink/state', (req, res) => { const r = db.prepare('SELECT user_id FROM ext_links WHERE code=?').get(String(req.query.code || '')); res.json({ linked: !!(r && r.user_id) }); });
  // the extension takes the key (once, within 30 minutes)
  app.get('/api/xlink', (req, res) => {
    const code = String(req.query.code || ''); const r = CODE.test(code) && db.prepare('SELECT * FROM ext_links WHERE code=?').get(code);
    if (!r || !fresh(r)) return res.json({ ok: false, error: 'expired' });
    if (!r.user_id) return res.json({ ok: true, linked: false });
    if (r.taken_at) return res.json({ ok: false, error: 'taken' });
    db.prepare("UPDATE ext_links SET taken_at=datetime('now') WHERE code=?").run(code);
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(r.user_id);
    res.json({ ok: true, linked: true, key: userKey(u.id), user: { name: u.name || '', email: /@telegram\.alparta$/.test(u.email) ? '' : u.email, tg: u.tg_username || '' } });
  });
  // the @NewALPARTABot bot confirms sign-in: the account is looked up by Telegram id, created if missing
  app.post('/api/xlink/tg', require('express').json({ limit: '4kb' }), (req, res) => {
    if (!/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress) || !process.env.BOT_LINK_SECRET || req.get('x-link-secret') !== process.env.BOT_LINK_SECRET) return res.status(403).json({ ok: false });
    const { code, tg } = req.body || {}; const id = String((tg && tg.id) || '').replace(/\D/g, '');
    const r = CODE.test(String(code || '')) && db.prepare('SELECT * FROM ext_links WHERE code=?').get(code);
    if (!id) return res.json({ ok: false, error: 'no_user' });
    if (!r || !fresh(r)) return res.json({ ok: false, error: 'expired' });
    let u = db.prepare('SELECT * FROM users WHERE tg_id=?').get(id);
    if (!u) {
      const info = db.prepare("INSERT INTO users (email, name, tg_id, tg_username, email_verified, last_ip) VALUES (?,?,?,?,1,'telegram')").run(`tg${id}@telegram.alparta`, String(tg.name || '').slice(0, 80), id, String(tg.username || '').slice(0, 60));
      u = db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
      tgNotify(`Новый аккаунт через Telegram: ${u.tg_username ? '@' + u.tg_username : u.name}`);
    } else db.prepare('UPDATE users SET tg_username=?, name=coalesce(nullif(name,\'\'), ?) WHERE id=?').run(String(tg.username || '').slice(0, 60), String(tg.name || '').slice(0, 80), u.id);
    link(code, u.id, 'tg'); res.json({ ok: true, name: u.name || '' });
  });
};
