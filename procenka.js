// Price check ('procenka') in the Alparta account (work with price lists).
// A list of part numbers or a price file (Excel/CSV) -> our database (/parts/bulk on the data server):
// name, brand, cross references, applicability, minimum market price, number of offers; if the file has your price - the difference from the market.
// Per-customer item limit: users.pos_limit (demo 1000), admin is unlimited.
const ExcelJS = require('exceljs');
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const PARTS_URL = process.env.KB_PARTS_URL || '';
const PARTS_TOKEN = process.env.KB_PARTS_TOKEN || '';
const MAX = 500;
const PT = require(process.env.PRICE_TRUST_MODULE || './closed/price_trust.cjs');   // PTRUST: prices by tier, freshness and without outliers

// price row -> {brand, number, price}: the number is the token with the highest share of digits, the last number is the price (if requested)
function parseLine(s, withPrice) {
  const toks = String(s).split(/[\t;]+|\s{2,}|\s+/).map(x => x.trim()).filter(Boolean);
  if (!toks.length) return null;
  let price = null;
  if (withPrice && toks.length >= 2) { const last = toks[toks.length - 1].replace(/\s/g, ''); if (/^\d+([.,]\d{1,2})?$/.test(last) && !/^\d{6,}$/.test(last)) { price = Number(last.replace(',', '.')); toks.pop(); } }
  if (toks.length === 1) return { brand: '', number: toks[0], price };
  const digits = t => (t.match(/\d/g) || []).length / Math.max(1, t.length);
  let bi = -1, bs = -1; toks.forEach((t, i) => { const d = digits(t); if (d >= bs && d > 0) { bs = d; bi = i; } });
  if (bi < 0) bi = toks.length - 1;
  let number = toks[bi], brand = toks.filter((_, i) => i !== bi).join(' ');
  const nums = toks.filter(t => /^\d+$/.test(t));
  if (toks.length > 2 && nums.length >= 2 && nums.length === toks.length - 1) { number = nums.join(''); brand = toks.find(t => !/^\d+$/.test(t)) || ''; }
  return { brand: brand.slice(0, 40), number: number.slice(0, 40), price };
}
const parseText = (text, withPrice, max = MAX) => String(text || '').split(/\r?\n/).map(l => parseLine(l, withPrice)).filter(x => x && x.number).slice(0, max);

async function parseFile(file, max = MAX) {
  const name = (file.originalname || '').toLowerCase();
  let rows = [];
  if (/\.xlsx$/.test(name)) {
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(file.buffer);
    const ws = wb.worksheets[0];
    ws.eachRow({ includeEmpty: false }, r => { rows.push((r.values || []).slice(1).map(v => v && typeof v === 'object' ? (v.text || v.result || '') : v).map(v => String(v == null ? '' : v).trim())); });
  } else {
    let t = file.buffer.toString('utf8'); if (t.includes('�')) t = new TextDecoder('windows-1251').decode(file.buffer);
    rows = t.split(/\r?\n/).map(l => l.split(/[;\t]/).map(x => x.replace(/^"|"$/g, '').trim()));
  }
  // columns by header, otherwise by content
  const H = (rows[0] || []).map(x => x.toLowerCase());
  const find = re => H.findIndex(h => re.test(h));
  let ib = find(/бренд|производ|brand|марка|фирма/), in_ = find(/артикул|номер|код|number|article|part/), ip = find(/цена|price|стоим/);
  const hasHeader = in_ >= 0;
  const out = [];
  for (const r of rows.slice(hasHeader ? 1 : 0)) {
    if (!r.some(Boolean)) continue;
    if (hasHeader) {
      const number = String(r[in_] || '').trim(); if (!number) continue;
      const p = ip >= 0 ? Number(String(r[ip] || '').replace(/\s/g, '').replace(',', '.')) : NaN;
      out.push({ brand: ib >= 0 ? String(r[ib] || '').slice(0, 40) : '', number: number.slice(0, 40), price: Number.isFinite(p) && p > 0 ? p : null });
    } else { const x = parseLine(r.filter(Boolean).join('\t'), true); if (x && x.number) out.push(x); }
    if (out.length >= max) break;
  }
  return out;
}

async function bulk(items) {
  // large lists are processed in chunks of 500
  if (items.length > 500) { const parts = []; for (let i = 0; i < items.length; i += 500) parts.push(await bulk(items.slice(i, i + 500))); return parts.flat(); }
  const r = await fetch(PARTS_URL + '/parts/bulk?token=' + encodeURIComponent(PARTS_TOKEN), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: items.map(({ brand, number }) => ({ brand, number })) }), signal: AbortSignal.timeout(90000) });
  const d = await r.json(); if (!d || !d.results) throw new Error('пустой ответ базы'); await PT.fixBulk(d);   // PTRUST
  return d.results.map((x, i) => { const c = (x.cards || [])[0] || {}; const my = items[i] && items[i].price; const mk = c.min_price != null ? Number(c.min_price) : null;
    return { input: x.input || ((items[i].brand ? items[i].brand + ' ' : '') + items[i].number), found: !!x.found, brand: c.brand || '', number: c.number || '', name: c.name || '', crosses: c.crosses ?? '', appl: c.appl ?? '', imgs: c.imgs ?? '', market: mk, offers: c.offers ?? '', low: !!c.price_offers_low, other: x.brand_match === false && !!x.found, my, delta: my && mk ? Math.round((my - mk) / mk * 1000) / 10 : null }; });
}

// evaluate a price row against the market
const VERDICT = { hot: ['🔥 Очень выгодно', '#0b6b47', '#d6f5e6'], good: ['✓ Выгодно', '#0f8a5f', '#e8f8ef'], par: ['По рынку', '#45546b', '#eef2f8'], exp: ['Дороже рынка', '#b03a2e', '#fde8e6'], none: ['Нет на рынке', '#8a5a00', '#fff4dc'] };
const verdict = r => { if (r.my == null || !r.found) return null; if (r.market == null) return 'none'; const d = r.delta; if (d == null) return null; return d <= -20 ? 'hot' : d < -5 ? 'good' : d <= 5 ? 'par' : 'exp'; };
module.exports = function mount(app, { db, layout, requireUser, isAdmin, esc, tgNotify, mail }) {
  try { db.exec('ALTER TABLE users ADD COLUMN pos_used INTEGER DEFAULT 0'); } catch {}
  try { db.exec('ALTER TABLE users ADD COLUMN pos_limit INTEGER DEFAULT 1000'); } catch {}
  db.exec('CREATE TABLE IF NOT EXISTS procenka_jobs (id TEXT PRIMARY KEY, user_id INTEGER, n INTEGER, data TEXT, created_at TEXT DEFAULT (datetime(\'now\')))');
  // title - name (file), keep - do not delete after 30 days (carried-over price checks)
  for (const c of ['title TEXT', 'keep INTEGER']) { try { db.exec('ALTER TABLE procenka_jobs ADD COLUMN ' + c); } catch {} }
  const unlim = u => isAdmin(u) || Number(u.pos_limit) >= 1e9;   // unlimited
  const maxRows = u => unlim(u) ? 20000 : MAX;
  const left = u => unlim(u) ? Infinity : Math.max(0, (u.pos_limit ?? 1000) - (u.pos_used || 0));
  const money = v => v == null || v === '' ? '—' : Number(v).toLocaleString('ru-RU') + ' ₽';

  const form = (u, err, keepList) => `${err ? `<div class=card><p class=err style=margin:0>${err}</p></div>` : ''}
  <div class=card><div style=display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap><div><h2>Проценка по базе Alparta</h2><p class=muted style=margin:0>По каждому номеру: название, бренд, аналоги, применяемость, минимальная цена на рынке и число предложений. Если в прайсе есть ваша цена — покажем, насколько она выше или ниже рынка.</p></div>
  <div class=tile style=min-width:190px><div class=k>Осталось позиций</div><div class=v>${unlim(u) ? 'без лимита' : left(u).toLocaleString('ru-RU')}</div></div></div></div>
  <div class="grid g2"><div class=card><h3>Списком</h3><p class=muted>Номер в строке, можно с брендом и вашей ценой: <code>BOSCH 0451103316 520</code>. До ${MAX} строк.</p>
  <form method=post action=/lk/procenka><textarea name=list rows=10 placeholder="BOSCH 0451103316 520&#10;0986452041&#10;MANN W712/75 430">${keepList ? esc(keepList) : ''}</textarea><label style="display:flex;gap:8px;font-weight:500"><input type=checkbox name=withprice value=1 checked> Последнее число в строке — моя цена</label><div style=margin-top:12px><button class="btn grad">Проценить</button></div></form></div>
  <div class=card><h3>Файлом прайса</h3><p class=muted>Excel (.xlsx) или CSV. Колонки найдём по заголовкам «Бренд», «Артикул», «Цена»; без заголовков — по содержимому. До ${MAX} строк за раз.</p>
  <form method=post action=/lk/procenka/file enctype=multipart/form-data><label class=drop><span class=ico>📄</span><span class=fn>Перетащите файл сюда или выберите</span><span class=pick>Выбрать</span><input type=file name=file accept=".xlsx,.csv,.txt" required></label><div style=margin-top:12px><button class="btn grad">Загрузить и проценить</button></div></form>
  <div class=hint style=margin-top:16px>Проценка по вашим собственным поставщикам (их API и прайсы) — следующий этап. <a href=/lk/requests>Оставьте заявку</a>, если нужно в первую очередь.</div></div></div>`;

  app.get('/lk/procenka', requireUser, (req, res) => res.send(layout('Проценка', form(req.user), req.user, '/lk/procenka')));

  async function run(req, res, items) {
    const u = req.user;
    if (!items.length) return res.send(layout('Проценка', form(u, 'Не нашли ни одного номера. Проверьте список или файл.'), u, '/lk/procenka'));
    if (items.length > left(u)) return res.send(layout('Проценка', form(u, `Не хватает лимита: в запросе ${items.length} позиций, осталось ${left(u)}. Чтобы увеличить, выберите тариф в разделе <a href=/lk/data>ALPARTA Data</a>.`), u, '/lk/procenka'));
    let R; try { R = await bulk(items); } catch (e1) {
      console.error('[procenka] 1-я попытка:', e1.message);
      try { await new Promise(r => setTimeout(r, 2500)); R = await bulk(items); } catch (e) {   // one automatic retry; pos_used is charged below and only on success
        console.error('[procenka]', e.message);
        const keep = (typeof req.body?.list === 'string' && req.body.list) ? req.body.list : items.map(i => [i.brand, i.number, i.price].filter(x => x != null && x !== '').join(' ')).join('\n');   // the entered list is not lost
        return res.send(layout('Проценка', form(u, 'База временно не ответила, мы попробовали дважды. Ваш список сохранён ниже, позиции не списаны: нажмите «Проценить» ещё раз через минуту.', keep), u, '/lk/procenka'));
      }
    }
    if (!isAdmin(u)) db.prepare('UPDATE users SET pos_used = COALESCE(pos_used,0) + ? WHERE id=?').run(items.length, u.id);
    const id = require('crypto').randomBytes(9).toString('base64url');
    db.prepare('INSERT INTO procenka_jobs (id, user_id, n, data) VALUES (?,?,?,?)').run(id, u.id, items.length, JSON.stringify(R));
    db.prepare("DELETE FROM procenka_jobs WHERE created_at < datetime('now','-30 days') AND coalesce(keep,0)=0").run();
    if (!isAdmin(u) && !db.prepare('SELECT 1 FROM procenka_jobs WHERE user_id=? AND id<>? LIMIT 1').get(u.id, id)) tgNotify(`Первая проценка: ${u.email}${u.company ? ', ' + u.company : ''}, ${items.length} поз.`);
    res.redirect('/lk/procenka/r/' + id);
    // e-mails: summary of a large price check (50+ items) and a warning that the limit is almost used up (once, until the limit is changed)
    if (mail) {
      const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(u.id);
      if (items.length >= 50) {
        const withD = R.filter(r => r.delta != null);
        mail.notify(fresh, 'procenkaReady', { id, n: R.length, found: R.filter(r => r.found).length, withMarket: R.filter(r => r.market).length, mine: withD.length > 0,
          above: withD.filter(r => r.delta > 5).length, below: withD.filter(r => r.delta < -5).length, top: withD.filter(r => r.delta > 5).sort((a, b) => b.delta - a.delta).slice(0, 5) }).catch(() => {});
      }
      const lim = fresh.pos_limit ?? 1000, lf = left(fresh);
      if (!isAdmin(fresh) && !fresh.limit_warned && lf < lim * 0.1) { db.prepare('UPDATE users SET limit_warned=1 WHERE id=?').run(u.id); mail.notify(fresh, 'limitLow', { left: lf, limit: lim }).catch(() => {}); }
    }
  }
  app.post('/lk/procenka', requireUser, (req, res) => run(req, res, parseText(req.body.list, !!req.body.withprice, maxRows(req.user))));
  app.post('/lk/procenka/file', requireUser, upload.single('file'), async (req, res) => {
    if (!req.file) return res.send(layout('Проценка', form(req.user, 'Выберите файл.'), req.user, '/lk/procenka'));
    let items; try { items = await parseFile(req.file, maxRows(req.user)); } catch (e) { return res.send(layout('Проценка', form(req.user, 'Не получилось прочитать файл. Сохраните его как .xlsx или .csv и попробуйте снова.'), req.user, '/lk/procenka')); }
    run(req, res, items);
  });

  const job = (req) => { const j = db.prepare('SELECT * FROM procenka_jobs WHERE id=? AND user_id=?').get(String(req.params.id), req.user.id); return j && { ...j, R: JSON.parse(j.data) }; };
  app.get('/lk/procenka/r/:id', requireUser, (req, res) => {
    const j = job(req); if (!j) return res.redirect('/lk/procenka');
    const R = j.R, mine = R.some(r => r.my), SHOW = 1000;
    const view = R.length > SHOW ? (mine ? R.slice().sort((a, b) => Math.abs(b.delta ?? -1) - Math.abs(a.delta ?? -1)) : R).slice(0, SHOW) : R;
    const tile = (k, v, c) => `<div class=tile><div class=k>${k}</div><div class=v${c ? ` style=color:${c}` : ''}>${v}</div></div>`;
    const above = R.filter(r => r.delta != null && r.delta > 5).length, below = R.filter(r => r.delta != null && r.delta < -5).length;
    const cnt = k => R.filter(r => verdict(r) === k).length;
    const f = mine && VERDICT[req.query.f] ? req.query.f : 'all';
    let list = f === 'all' ? R : R.filter(r => verdict(r) === f);
    if (mine && f !== 'all') list = list.slice().sort((a, b) => (a.delta ?? 1e9) - (b.delta ?? 1e9));
    const viewF = list.length > SHOW ? list.slice(0, SHOW) : list;
    const tabs = mine ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin:14px 0 4px">${[['all', 'Все', R.length], ...Object.entries(VERDICT).map(([k, v]) => [k, v[0], cnt(k)])].map(([k, l, n]) => `<a href="/lk/procenka/r/${j.id}?f=${k}" style="padding:7px 13px;border-radius:999px;text-decoration:none;font-size:13.5px;font-weight:600;${f === k ? 'background:#1d4fd8;color:#fff' : 'background:#eef3fb;color:#1d2a3d'}">${l} <span style=opacity:.75>${n}</span></a>`).join('')}</div>` : '';
    const vb = r => { const k = verdict(r); if (!k) return '—'; const v = VERDICT[k]; return `<span class=badge style="background:${v[2]};color:${v[1]};white-space:nowrap">${v[0]}</span>`; };
    res.send(layout('Проценка: результат', `<div class="grid g4" style=margin-bottom:16px>${tile('Позиций', R.length)}${tile('Найдено в базе', R.filter(r => r.found).length, 'var(--ok)')}${mine ? tile('Дешевле рынка', cnt('hot') + cnt('good'), '#0f8a5f') + tile('Дороже рынка', cnt('exp'), cnt('exp') ? '#c2392e' : '') : tile('С ценой рынка', R.filter(r => r.market).length) + tile('Аналогов всего', R.reduce((a, r) => a + (Number(r.crosses) || 0), 0).toLocaleString('ru-RU'))}</div>
    <div class=card><div style=display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center><div><h2 style=margin:0>Результат</h2>${j.title ? `<div class=muted style=font-size:13.5px>${esc(j.title)}</div>` : ''}</div><div style=display:flex;gap:8px;flex-wrap:wrap><a class="btn ghost sm" href=/lk/procenka/r/${j.id}/xlsx>Скачать Excel</a><a class="btn ghost sm" href=/lk/procenka/r/${j.id}/csv>Скачать CSV</a><form method=post action=/lk/procenka/r/${j.id}/watch style=display:inline><button class="btn ghost sm" title="Раз в сутки сверять цены этих позиций и писать, если они изменились">📈 Следить за ценами</button></form><a class="btn sm" href=/lk/procenka>Новая проценка</a></div></div>
    ${mine ? `<p class=muted style=margin-bottom:0>Цена в прайсе сравнивается с минимальной ценой рынка: <b>очень выгодно</b> — дешевле рынка на 20% и больше, <b>выгодно</b> — на 5–20%, <b>по рынку</b> — ±5%, <b>дороже</b> — выше рынка больше чем на 5%. <b>Нет на рынке</b> — других предложений не нашли.</p>` : ''}
    ${tabs}
    ${list.length > SHOW ? `<div class=hint>На странице ${SHOW.toLocaleString('ru-RU')} из ${list.length.toLocaleString('ru-RU')} позиций. Полная таблица с оценкой — в Excel.</div>` : ''}
    <div class=tw style=margin-top:12px><table><tr><th>Запрос</th><th>Бренд</th><th>Наименование</th><th>Аналоги</th><th>Авто</th><th>Мин. цена рынка</th><th>Предл.</th>${mine ? '<th>Цена в прайсе</th><th>Разница</th><th>Оценка</th>' : ''}</tr>
    ${viewF.map(r => r.found ? `<tr><td>${esc(r.input)}</td><td>${esc(r.brand)}${r.other ? '<div class=muted style=font-size:12px>указанный бренд не найден</div>' : ''}</td><td>${esc(r.name)}</td><td>${esc(r.crosses)}</td><td>${esc(r.appl)}</td><td><b>${money(r.market)}</b>${r.low ? '<div><span class="badge o" title="Цена по одному-двум предложениям, может быть неточной">мало предложений</span></div>' : ''}</td><td>${esc(r.offers)}</td>${mine ? `<td>${money(r.my)}</td><td>${r.delta == null ? '—' : `${r.delta > 0 ? '+' : ''}${r.delta}%`}</td><td>${vb(r)}</td>` : ''}</tr>` : `<tr><td>${esc(r.input)}</td><td colspan=${mine ? 9 : 6} class=muted>не найдено в базе</td></tr>`).join('')}</table></div></div>`, req.user, '/lk/procenka'));
  });
  const H = ['Запрос', 'Бренд', 'Артикул', 'Наименование', 'Аналогов', 'Применяемость', 'Мин. цена рынка', 'Предложений', 'Цена в прайсе', 'Разница, %', 'Оценка', 'Примечание'];
  const row = r => [r.input, r.brand, r.number, r.name || (r.found ? '' : 'не найдено'), r.crosses, r.appl, r.market, r.offers, r.my, r.delta, verdict(r) ? VERDICT[verdict(r)][0].replace(/^[^А-Яа-я]+/, '') : '', [r.low ? 'мало предложений' : '', r.other ? 'указанный бренд не найден' : ''].filter(Boolean).join('; ')];
  app.get('/lk/procenka/r/:id/csv', requireUser, (req, res) => { const j = job(req); if (!j) return res.redirect('/lk/procenka');
    const cell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename=procenka.csv');
    res.send('﻿' + [H, ...j.R.map(row)].map(r => r.map(cell).join(';')).join('\r\n')); });
  app.get('/lk/procenka/r/:id/xlsx', requireUser, async (req, res) => { const j = job(req); if (!j) return res.redirect('/lk/procenka');
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Проценка');
    ws.columns = H.map((h, i) => ({ header: h, width: [18, 14, 18, 40, 10, 14, 16, 12, 14, 12, 18, 26][i] })); ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }]; ws.autoFilter = { from: 'A1', to: 'L1' };
    j.R.forEach(r => { const x = ws.addRow(row(r)); const k = verdict(r); if (k) x.getCell(11).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + VERDICT[k][2].slice(1).toUpperCase() } }; });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', 'attachment; filename=procenka.xlsx');
    res.send(Buffer.from(await wb.xlsx.writeBuffer())); });
};
