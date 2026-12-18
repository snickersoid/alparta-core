// Promotion of the ALPARTA extension: sites (forums, Telegram, trackers, media), analytics for each - whether we can post ourselves,
// paid advertising, contacts, authors to agree with; work status, action log and clicks on our own link /go/<code> -> /extension/.
// Nothing is published automatically: publications and e-mails are done by people or by tasks approved by the owner. Analysis data is loaded by an import script.
const crypto = require('crypto');

module.exports = function mountPromo(app, { db, layout, requireAdmin, esc }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS promo_platforms (id INTEGER PRIMARY KEY, priority INTEGER, grp TEXT, name TEXT, url TEXT, audience TEXT, activity TEXT, old_rules TEXT,
      alive TEXT, self_post TEXT, self_post_where TEXT, rules_url TEXT, paid TEXT, paid_price TEXT, paid_contact TEXT, contacts TEXT, authors TEXT DEFAULT '[]',
      approach TEXT, score INTEGER, research_notes TEXT, researched_at TEXT, status TEXT DEFAULT 'new', notes TEXT DEFAULT '', code TEXT UNIQUE, updated_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS promo_events (id INTEGER PRIMARY KEY AUTOINCREMENT, platform_id INTEGER, at TEXT DEFAULT (datetime('now')), kind TEXT, text TEXT, by TEXT);
    CREATE TABLE IF NOT EXISTS promo_clicks (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT, at TEXT DEFAULT (datetime('now')), ip TEXT, ua TEXT);
    CREATE INDEX IF NOT EXISTS promo_clicks_code ON promo_clicks(code);`);

  const ST = [['new', 'новая', ''], ['researched', 'изучена', ''], ['text', 'готов текст', ''], ['contacted', 'написали', 'w'], ['agreed', 'договорились', 'w'],
    ['published', 'опубликовано', 'd'], ['paid', 'платная реклама', 'd'], ['declined', 'отказ', 'e'], ['skip', 'не подходит', 'e']];
  const stName = s => (ST.find(x => x[0] === s) || [s, s])[1], stCls = s => (ST.find(x => x[0] === s) || [])[2] || '';
  const KIND = { note: 'заметка', text: 'текст подготовлен', contact: 'написали', reply: 'ответ', post: 'опубликовали', paid: 'оплатили рекламу', other: 'другое' };

  // we advertise the extension, the link points straight to the Chrome Web Store (not the site); the site tag in utm_source is visible in the store statistics
  const CWS = 'https://chromewebstore.google.com/detail/plonibmbdcpmclcjkbleemlilakhcegj';
  const cws = code => CWS + '?utm_source=' + encodeURIComponent(code) + '&utm_medium=promo&utm_campaign=alparta-extension';
  // short link alparta.ru/go/<code> -> Chrome Web Store with a tag (clicks are counted on our side) - for when the long store link is inconvenient
  app.get('/go/:code', (req, res) => {
    const code = String(req.params.code).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
    if (code && db.prepare('SELECT 1 FROM promo_platforms WHERE code=?').get(code)) {
      const ip = crypto.createHash('sha256').update(String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0] + 'promo').digest('hex').slice(0, 16);
      if (!/bot|crawl|spider|preview|telegrambot|whatsapp|vkshare|facebookexternal/i.test(req.headers['user-agent'] || ''))
        db.prepare('INSERT INTO promo_clicks(code, ip, ua) VALUES(?,?,?)').run(code, ip, String(req.headers['user-agent'] || '').slice(0, 200));
    }
    res.redirect(302, cws(code || 'unknown'));
  });

  const STYLE = `<style>.kp{display:grid;grid-template-columns:repeat(6,1fr);gap:12px;margin-bottom:18px}@media(max-width:1000px){.kp{grid-template-columns:repeat(3,1fr)}}
    .st{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12.5px;font-weight:700;background:#eef5ff;color:#0848b0;white-space:nowrap}.st.d{background:#e7f7ef;color:#0b7a45}.st.e{background:#fdecea;color:#b3261e}.st.w{background:#fff4e0;color:#8a5a00}
    .pr td{vertical-align:top;font-size:14px}.pr td:first-child{min-width:240px}.yes{color:#12a660;font-weight:700}.no{color:#e0443a;font-weight:700}.q{color:#5d6b85}
    .flt{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}.flt a{padding:6px 12px;border-radius:10px;background:#eef2f8;color:#0f2a66;font-size:13.5px;text-decoration:none}.flt a.on{background:#0a5bd8;color:#fff}
    textarea{width:100%;min-height:70px;padding:8px;border:1px solid #e3e8f2;border-radius:10px;font:inherit}</style>`;
  const sp = v => { const s = String(v || '').toLowerCase(); return s.startsWith('да') ? '<span class=yes>да</span>' : s.startsWith('нет') ? '<span class=no>нет</span>' : s ? '<span class=q>неясно</span>' : '<span class=q>—</span>'; };
  const clicks = () => new Map(db.prepare('SELECT code, count(*) n FROM promo_clicks GROUP BY code').all().map(r => [r.code, r.n]));

  app.get('/admin/promo', requireAdmin, (req, res) => {
    const f = { grp: req.query.grp || '', st: req.query.st || '', sp: req.query.sp || '', paid: req.query.paid || '' };
    let rows = db.prepare('SELECT * FROM promo_platforms ORDER BY coalesce(score,0) DESC, priority, id').all();
    const all = rows, ck = clicks();
    if (f.grp) rows = rows.filter(r => r.grp === f.grp);
    if (f.st) rows = rows.filter(r => r.status === f.st);
    if (f.sp) rows = rows.filter(r => String(r.self_post || '').toLowerCase().startsWith(f.sp));
    if (f.paid) rows = rows.filter(r => r.paid && !/^нет|^—|^$/i.test(r.paid));
    const totalClicks = [...ck.values()].reduce((a, b) => a + b, 0);
    const tile = (k, v, s) => `<div class=tile><div class=k>${k}</div><div class=v>${v}</div><div class=muted style=font-size:13px>${s || ''}</div></div>`;
    const q = o => '?' + new URLSearchParams(Object.entries({ ...f, ...o }).filter(([, v]) => v)).toString();
    const groups = [...new Set(all.map(r => r.grp))];
    const ev7 = db.prepare("SELECT count(*) n FROM promo_events WHERE at > datetime('now','-7 days')").get().n;
    res.send(layout('Продвижение расширения', STYLE + (app.locals.promoTabs ? app.locals.promoTabs('p') : '') + `
      <div class=kp>${tile('Площадок', all.length, 'в работе')}${tile('Разобрано', all.filter(r => r.researched_at).length, 'правила, реклама, авторы')}${tile('Можно самим', all.filter(r => /^да/i.test(r.self_post || '')).length, 'разрешено разместить')}
        ${tile('Платная реклама', all.filter(r => r.paid && !/^нет|^—/i.test(r.paid)).length, 'есть форматы')}${tile('Опубликовано', all.filter(r => ['published', 'paid'].includes(r.status)).length, ev7 + ' действий за 7 дней')}${tile('Переходы', totalClicks, 'по ссылкам /go/')}</div>
      <div class=card><h2>📣 Площадки</h2>
        <div class=flt><a href="/admin/promo" class="${!f.grp && !f.st && !f.sp && !f.paid ? 'on' : ''}">Все</a>${groups.map(g => `<a href="${q({ grp: f.grp === g ? '' : g })}" class="${f.grp === g ? 'on' : ''}">${esc(g)}</a>`).join('')}
          <a href="${q({ sp: f.sp ? '' : 'да' })}" class="${f.sp ? 'on' : ''}">Можно самим</a><a href="${q({ paid: f.paid ? '' : '1' })}" class="${f.paid ? 'on' : ''}">Есть платная</a></div>
        <div class=flt>${ST.map(([k, t]) => `<a href="${q({ st: f.st === k ? '' : k })}" class="${f.st === k ? 'on' : ''}">${t} · ${all.filter(r => r.status === k).length}</a>`).join('')}</div>
        <div class="tw pr"><table><thead><tr><th>Площадка</th><th>Оценка</th><th>Самим</th><th>Платно</th><th>Авторы</th><th>Как заходить</th><th>Статус</th><th>Переходы</th></tr></thead><tbody>
        ${rows.map(r => { const au = JSON.parse(r.authors || '[]'); return `<tr><td><a href=/admin/promo/${r.id}><b>${esc(r.name)}</b></a><br><span class=muted style=font-size:12.5px>${esc(r.grp || '')} · приоритет ${r.priority || '—'}${r.audience ? ' · ' + esc(String(r.audience).slice(0, 60)) : ''}</span></td>
          <td>${r.score ? '★'.repeat(r.score) : '<span class=q>—</span>'}</td><td>${sp(r.self_post)}</td><td>${r.paid && !/^нет|^—/i.test(r.paid) ? esc(String(r.paid_price || 'есть').slice(0, 40)) : '<span class=q>—</span>'}</td>
          <td>${au.length || '<span class=q>—</span>'}</td><td style=max-width:340px>${esc(String(r.approach || '').slice(0, 220))}</td><td><span class="st ${stCls(r.status)}">${stName(r.status)}</span></td><td>${ck.get(r.code) || 0}</td></tr>`; }).join('')}
        </tbody></table></div></div>`, req.user, '/admin/promo'));
  });

  app.get('/admin/promo/:id', requireAdmin, (req, res) => {
    const r = db.prepare('SELECT * FROM promo_platforms WHERE id=?').get(Number(req.params.id)); if (!r) return res.redirect('/admin/promo');
    const au = JSON.parse(r.authors || '[]'), ev = db.prepare('SELECT * FROM promo_events WHERE platform_id=? ORDER BY id DESC').all(r.id);
    const ck = db.prepare('SELECT count(*) n, max(at) last FROM promo_clicks WHERE code=?').get(r.code);
    const row = (k, v) => v ? `<tr><th style=width:200px>${k}</th><td>${v}</td></tr>` : '';
    const link = s => /^https?:\/\//.test(s || '') ? `<a href="${esc(s)}" target=_blank rel=noopener>${esc(s)}</a>` : esc(s || '');
    res.send(layout('Площадка: ' + r.name, STYLE + `<p><a href=/admin/promo>← Все площадки</a></p>
      <div class=card><h2 style=margin:0>${esc(r.name)}</h2><p class=muted>${link(r.url)} · ${esc(r.grp || '')} · приоритет ${r.priority || '—'} · оценка ${r.score ? '★'.repeat(r.score) : '—'}</p>
        <p><b>Ссылка для публикаций</b> — прямо на расширение в Chrome Web Store, с меткой площадки (установки по метке видны в статистике магазина):<br><code style="word-break:break-all">${esc(cws(r.code))}</code></p>
        <p class=muted style=font-size:13.5px>Короткая с подсчётом переходов у нас: <code>https://alparta.ru/go/${esc(r.code)}</code> — переходов: <b>${ck.n}</b>${ck.last ? ', последний ' + esc(ck.last) : ''}. Ведёт туда же, в Chrome Web Store. Где ссылки на сторонние сайты запрещены — ставьте только ссылку магазина.</p></div>
      <div class=card><h2>Аналитика</h2><div class=tw><table><tbody>
        ${row('Площадка жива', esc(r.alive))}${row('Аудитория', esc(r.audience))}${row('Можно разместить самим', sp(r.self_post) + (r.self_post_where ? ' — ' + esc(r.self_post_where) : ''))}${row('Правила', link(r.rules_url))}
        ${row('Платная реклама', esc(r.paid) + (r.paid_price ? ' · <b>' + esc(r.paid_price) + '</b>' : '') + (r.paid_contact ? '<br>Заказ: ' + link(r.paid_contact) : ''))}${row('Администрация', esc(r.contacts))}
        ${row('Как заходить', '<b>' + esc(r.approach) + '</b>')}${row('Заметки разбора', esc(r.research_notes))}${row('Было в таблице', esc(r.old_rules))}${row('Разобрано', esc(r.researched_at))}
      </tbody></table></div></div>
      ${au.length ? `<div class=card><h2>Авторы для договорённости</h2><div class=tw><table><thead><tr><th>Кто</th><th>Почему подходит</th><th>Связь</th></tr></thead><tbody>${au.map(a => `<tr><td>${a.url ? `<a href="${esc(a.url)}" target=_blank rel=noopener>${esc(a.name || a.url)}</a>` : esc(a.name)}</td><td>${esc(a.why || '')}</td><td>${link(a.contact || '')}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
      <div class=card><h2>Работа</h2>
        <form method=post action=/admin/promo/${r.id}/status class=row style=align-items:flex-end><div><label>Статус</label><select name=status>${ST.map(([k, t]) => `<option value=${k} ${r.status === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
          <div style=flex:2><label>Заметка</label><input name=notes value="${esc(r.notes || '')}"></div><div style=flex:0><button class="btn grad">Сохранить</button></div></form>
        <form method=post action=/admin/promo/${r.id}/event style=margin-top:14px><label>Что сделали</label><div class=row><div style=flex:0;min-width:180px><select name=kind>${Object.entries(KIND).map(([k, t]) => `<option value=${k}>${t}</option>`).join('')}</select></div>
          <div style=flex:3><textarea name=text placeholder="Например: написали модератору в личку, ждём ответа; или ссылка на опубликованный пост"></textarea></div><div style=flex:0><button class="btn ghost">Добавить</button></div></div></form>
        ${ev.length ? `<div class=tw style=margin-top:14px><table><thead><tr><th>Когда</th><th>Что</th><th>Подробности</th><th>Кто</th></tr></thead><tbody>${ev.map(e => `<tr><td style=white-space:nowrap>${esc(e.at)}</td><td>${esc(KIND[e.kind] || e.kind)}</td><td>${esc(e.text || '')}</td><td>${esc(e.by || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>`, req.user, '/admin/promo'));
  });
  app.post('/admin/promo/:id/status', requireAdmin, (req, res) => {
    const id = Number(req.params.id), s = String(req.body.status || ''), old = db.prepare('SELECT status FROM promo_platforms WHERE id=?').get(id);
    if (old && ST.some(x => x[0] === s)) {
      db.prepare("UPDATE promo_platforms SET status=?, notes=?, updated_at=datetime('now') WHERE id=?").run(s, String(req.body.notes || '').slice(0, 1000), id);
      if (old.status !== s) db.prepare('INSERT INTO promo_events(platform_id, kind, text, by) VALUES(?,?,?,?)').run(id, 'other', 'статус: ' + stName(old.status) + ' → ' + stName(s), req.user && req.user.email);
    }
    res.redirect('/admin/promo/' + id);
  });
  app.post('/admin/promo/:id/event', requireAdmin, (req, res) => {
    const id = Number(req.params.id), t = String(req.body.text || '').trim();
    if (t) db.prepare('INSERT INTO promo_events(platform_id, kind, text, by) VALUES(?,?,?,?)').run(id, KIND[req.body.kind] ? req.body.kind : 'note', t.slice(0, 2000), req.user && req.user.email);
    res.redirect('/admin/promo/' + id);
  });
};
