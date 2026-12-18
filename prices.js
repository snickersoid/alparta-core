// Price monitoring ('price change notifications'). Items are put under watch from the price-check result page
// or as a list; once a day (07:00 Moscow time) market prices are compared through /parts/bulk, and if a price
// changed by more than the threshold (5% by default), the customer receives one summary e-mail 'Prices changed'.
const PARTS_URL = process.env.KB_PARTS_URL || '', PARTS_TOKEN = process.env.KB_PARTS_TOKEN || '';
const MAX_WATCH = 300;

async function bulk(items) {
  const r = await fetch(PARTS_URL + '/parts/bulk?token=' + encodeURIComponent(PARTS_TOKEN), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: items.map(({ brand, number }) => ({ brand, number })) }), signal: AbortSignal.timeout(120000) });
  const d = await r.json(); if (!d || !d.results) throw new Error('пустой ответ базы');
  return d.results.map(x => { const c = (x.cards || [])[0] || {}; return { found: !!x.found, brand: c.brand || '', number: c.number || '', name: c.name || '', market: c.min_price != null ? Number(c.min_price) : null, offers: c.offers ?? null }; });
}

module.exports = function mount(app, { db, layout, requireUser, requireAdmin, esc, mail }) {
  db.exec(`CREATE TABLE IF NOT EXISTS price_watch (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, brand TEXT, number TEXT NOT NULL, name TEXT,
    price REAL, offers INTEGER, prev_price REAL, changed_at TEXT, checked_at TEXT, created_at TEXT DEFAULT (datetime('now')), UNIQUE(user_id, brand, number))`);
  try { db.exec('ALTER TABLE users ADD COLUMN watch_threshold REAL DEFAULT 5'); } catch {}
  const money = v => v == null ? '—' : Number(v).toLocaleString('ru-RU') + ' ₽';
  const cnt = uid => db.prepare('SELECT count(*) n FROM price_watch WHERE user_id=?').get(uid).n;
  const ins = db.prepare('INSERT OR IGNORE INTO price_watch (user_id, brand, number, name, price, offers, checked_at) VALUES (?,?,?,?,?,?,datetime(\'now\'))');
  function add(uid, rows) { let n = 0, room = MAX_WATCH - cnt(uid); for (const r of rows) { if (room <= 0) break; if (!r.number) continue; const i = ins.run(uid, r.brand || '', r.number, r.name || '', r.market ?? null, r.offers === '' ? null : r.offers ?? null); if (i.changes) { n++; room--; } } return n; }

  app.get('/lk/prices', requireUser, (req, res) => {
    const u = req.user, rows = db.prepare('SELECT * FROM price_watch WHERE user_id=? ORDER BY (changed_at IS NULL), changed_at DESC, id DESC').all(u.id);
    const th = u.watch_threshold ?? 5, on = mail.prefs(u).prices;
    const ch = r => r.prev_price && r.price ? Math.round((r.price - r.prev_price) / r.prev_price * 1000) / 10 : null;
    res.send(layout('Мониторинг цен', (req.query.added ? `<div class=card><p class=ok style=margin:0>Добавлено на наблюдение: ${esc(req.query.added)} поз.</p></div>` : '') + (req.query.ok ? '<div class=card><p class=ok style=margin:0>Сохранено.</p></div>' : '') + `
    <div class=card><div style=display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap><div><h2>Мониторинг цен</h2><p class=muted style=margin:0>Раз в сутки сверяем минимальную цену рынка по каждой позиции. Если цена изменилась больше чем на ${th}%, пришлём письмо со списком${on ? '' : ' (сейчас письма об изменении цен выключены в <a href=/lk/notifications>настройках</a>)'}.</p></div>
    <div class=tile style=min-width:170px><div class=k>Под наблюдением</div><div class=v>${rows.length} <span class=muted style=font-size:14px>из ${MAX_WATCH}</span></div></div></div></div>
    <div class="grid g2"><div class=card><h3>Добавить позиции</h3><p class=muted>Номер в строке, можно с брендом: <code>TRW GDB3480</code>. Или откройте результат <a href=/lk/procenka>проценки</a> и нажмите «Следить за ценами».</p>
    <form method=post action=/lk/prices/add><textarea name=list rows=5 placeholder="TRW GDB3480&#10;MANN W712/75"></textarea><div style=margin-top:12px><button class="btn grad">Добавить</button></div></form></div>
    <div class=card><h3>Порог</h3><form method=post action=/lk/prices/threshold><label>Сообщать, если цена изменилась больше чем на, %</label><select name=t>${[3, 5, 10, 15, 20].map(v => `<option${v === th ? ' selected' : ''}>${v}</option>`).join('')}</select><div style=margin-top:12px><button class=btn>Сохранить</button></div></form>
    ${rows.length ? `<form method=post action=/lk/prices/clear style=margin-top:18px onsubmit="return confirm('Убрать все позиции с наблюдения?')"><button class="btn ghost sm">Очистить список</button></form>` : ''}</div></div>
    <div class=card>${rows.length ? `<div class=tw><table><tr><th>Деталь</th><th>Цена рынка</th><th>Изменение</th><th>Проверено</th><th></th></tr>${rows.map(r => { const d = ch(r); return `<tr><td><b>${esc(r.brand)} ${esc(r.number)}</b><div class=muted style=font-size:13px>${esc(r.name || '')}</div></td><td><b>${money(r.price)}</b>${r.prev_price ? `<div class=muted style=font-size:12px>было ${money(r.prev_price)}</div>` : ''}</td><td>${d == null ? '<span class=muted>—</span>' : `<span class="badge ${d > 0 ? 'r' : 'g'}">${d > 0 ? '▲ +' : '▼ '}${d}%</span>`}</td><td class=muted style=font-size:13px>${esc((r.checked_at || '').slice(0, 16))}</td><td><form method=post action=/lk/prices/del/${r.id}><button class="btn sm ghost" title="Убрать">✕</button></form></td></tr>`; }).join('')}</table></div>`
      : '<div class=empty><div class=ei>📈</div><p>Пока ничего не отслеживается.</p><p class=muted>Добавьте номера слева или поставьте на наблюдение позиции из проценки.</p></div>'}</div>`, u, '/lk/prices'));
  });
  app.post('/lk/prices/add', requireUser, async (req, res) => {
    const items = String(req.body.list || '').split(/\r?\n/).map(l => l.trim().split(/\s+/)).filter(t => t[0]).slice(0, 100).map(t => ({ brand: t.length > 1 ? t.slice(0, -1).join(' ') : '', number: t[t.length - 1] }));
    if (!items.length) return res.redirect('/lk/prices');
    let R; try { R = await bulk(items); } catch (e) { return res.redirect('/lk/prices'); }
    res.redirect('/lk/prices?added=' + add(req.user.id, R.filter(r => r.found)));
  });
  // from the price-check result page: all found items
  app.post('/lk/procenka/r/:id/watch', requireUser, (req, res) => {
    const j = db.prepare('SELECT data FROM procenka_jobs WHERE id=? AND user_id=?').get(String(req.params.id), req.user.id); if (!j) return res.redirect('/lk/prices');
    res.redirect('/lk/prices?added=' + add(req.user.id, JSON.parse(j.data).filter(r => r.found)));
  });
  app.post('/lk/prices/del/:id', requireUser, (req, res) => { db.prepare('DELETE FROM price_watch WHERE id=? AND user_id=?').run(Number(req.params.id), req.user.id); res.redirect('/lk/prices'); });
  app.post('/lk/prices/clear', requireUser, (req, res) => { db.prepare('DELETE FROM price_watch WHERE user_id=?').run(req.user.id); res.redirect('/lk/prices'); });
  app.post('/lk/prices/threshold', requireUser, (req, res) => { const t = [3, 5, 10, 15, 20].includes(Number(req.body.t)) ? Number(req.body.t) : 5; db.prepare('UPDATE users SET watch_threshold=? WHERE id=?').run(t, req.user.id); res.redirect('/lk/prices?ok=1'); });

  // ---- daily comparison ----
  async function checkUser(uid, { send = true } = {}) {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(uid), rows = db.prepare('SELECT * FROM price_watch WHERE user_id=?').all(uid);
    if (!u || !rows.length) return { changes: 0 };
    const th = u.watch_threshold ?? 5, changes = [];
    for (let i = 0; i < rows.length; i += 150) {
      const part = rows.slice(i, i + 150), R = await bulk(part);
      part.forEach((w, k) => {
        const r = R[k]; if (!r || !r.found || r.market == null) { db.prepare("UPDATE price_watch SET checked_at=datetime('now') WHERE id=?").run(w.id); return; }
        const d = w.price ? Math.round((r.market - w.price) / w.price * 1000) / 10 : null;
        if (d != null && Math.abs(d) >= th) {
          changes.push({ brand: w.brand, number: w.number, name: w.name, old: w.price, now: r.market, delta: d });
          db.prepare("UPDATE price_watch SET prev_price=price, price=?, offers=?, changed_at=datetime('now'), checked_at=datetime('now') WHERE id=?").run(r.market, r.offers, w.id);
        } else db.prepare("UPDATE price_watch SET price=COALESCE(price, ?), offers=?, checked_at=datetime('now') WHERE id=?").run(r.market, r.offers, w.id);
      });
    }
    changes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    if (changes.length && send) await mail.notify(u, 'priceAlert', { changes, total: rows.length, threshold: th });
    return { changes: changes.length, total: rows.length };
  }
  async function runAll() {
    const ids = db.prepare('SELECT DISTINCT user_id FROM price_watch').all().map(r => r.user_id);
    for (const id of ids) { try { const r = await checkUser(id); console.log('[prices]', id, JSON.stringify(r)); } catch (e) { console.error('[prices]', id, e.message); } }
  }
  // once a day at 07:00 Moscow time: check every 10 minutes whether it is time (the last run date is stored in a file)
  const fs = require('fs'), STAMP = require('path').join(__dirname, 'data', 'prices_last_run');
  setInterval(() => {
    const msk = new Date(Date.now() + 3 * 3600e3), today = msk.toISOString().slice(0, 10);
    let last = ''; try { last = fs.readFileSync(STAMP, 'utf8'); } catch {}
    if (msk.getUTCHours() >= 7 && last !== today) { fs.writeFileSync(STAMP, today); runAll(); }
  }, 600e3).unref();
  // manual run for testing (admin): /admin/prices/run?uid=
  app.post('/admin/prices/run', requireAdmin, async (req, res) => res.json(await checkUser(Number(req.body.uid || req.user.id))));
  return { checkUser, runAll };
};
