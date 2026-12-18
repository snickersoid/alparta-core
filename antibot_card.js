// ANTIBOT: "Bot protection" block in the shop cabinet (/lk/consultant#antibot) and in the widget admin (/admin/widgets/:key#antibot).
// Settings: widget_shops.json -> shop.antibot; statistics are written by the consultant to antibot_stats.json (per day, Moscow time).
// Rollback: remove the ANTIBOT lines from selfwidget.js.
const fs = require('fs');
const STATS = process.env.ANTIBOT_STATS_FILE || require('path').join(__dirname, 'data', 'antibot_stats.json');
const DEF = { enabled: true, perMin: 5, perHour: 40, perDay: 120, netHour: 150, numbersHour: 15, abcpHour: 300, cacheMin: 20, challenge: true, decoy: false, whitelistIps: [] };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
function cfg(shop) { const a = (shop && shop.antibot) || {}; const o = { ...DEF, ...a }; o.enabled = a.enabled !== false; o.challenge = a.challenge !== false; o.decoy = a.decoy === true; return o; }
const dayMsk = off => new Date(Date.now() + 3 * 3600e3 - off * 86400e3).toISOString().slice(0, 10);
const nf = n => Number(n || 0).toLocaleString('ru-RU');
const WHY = { 'rate-min': 'слишком часто (в минуту)', 'rate-hour': 'слишком много за час', 'rate-day': 'слишком много за сутки', 'rate-net': 'много с одной сети', seq: 'перебор номеров подряд', many: 'много разных номеров', wd: 'автоматический браузер', noint: 'без касаний и клавиш', nosig: 'запрос не из окна', fast: 'вопрос мгновенно', dc: 'адрес хостинга', 'abcp-hour': 'лимит поиска гостя', 'old-ua': 'робот по подписи браузера', 'old-ip': 'адрес из списка ботов', 'old-rate': 'много новых посетителей с адреса', 'old-net': 'много посетителей с подсети', 'old-novid': 'без номера посетителя', 'old-net-day': 'суточный предел подсети', 'old-shop-hour': 'часовой предел магазина', 'old-shop-day': 'суточный предел магазина' };
function sum(arr) { const o = {}; for (const s of arr) for (const [k, v] of Object.entries(s || {})) { if (k === 'why') { o.why = o.why || {}; for (const [w, n] of Object.entries(v)) o.why[w] = (o.why[w] || 0) + n; } else if (typeof v === 'number') o[k] = (o[k] || 0) + v; } return o; }
function statFor(key) {
  const st = readJson(STATS, { days: {} }).days || {}, k = String(key).slice(0, 12);
  const days = [0, 1, 2, 3, 4, 5, 6].map(i => (st[dayMsk(i)] || {})[k] || {});
  return { today: days[0], yesterday: days[1], week: sum(days) };
}
function col(title, s) {
  const saved = (s.cached || 0) + (s.dedup || 0) + (s.saved || 0);
  const why = Object.entries((s.why) || {}).filter(([w]) => !/\+/.test(w) || true).sort((a, b) => b[1] - a[1]).slice(0, 4)
    .map(([w, n]) => w.split('+').map(x => WHY[x] || x).join(' + ') + ': ' + nf(n)).join('<br>');
  return `<div class=abcol><b>${title}</b>
  <div>Вопросов гостей проверено: <b>${nf(s.asks)}</b></div>
  <div>Отсечено (лимиты и боты): <b>${nf(s.blocked)}</b></div>
  <div>Проверка «я не робот»: показана ${nf(s.challenged)}, пройдена ${nf(s.passed)}</div>
  <div>Ответов без цен подозрительным: <b>${nf(s.noprice)}</b>${s.decoy ? `, с изменёнными ценами ${nf(s.decoy)}` : ''}</div>
  <div>Запросов консультанта в ваш ABCP (поиск): <b>${nf(s.abcpSearch)}</b>${s.abcpOther ? `, прочих ${nf(s.abcpOther)}` : ''}</div>
  <div>Взято из кэша: ${nf((s.cached || 0) + (s.dedup || 0))}</div>
  <div class=absave>Сэкономлено запросов ABCP: <b>${nf(saved)}</b></div>
  ${why ? `<div class=muted style="font-size:12px;margin-top:6px">Причины: <br>${why}</div>` : ''}</div>`;
}
function card(key, esc, action = '/lk/consultant/antibot', shopsFile = process.env.B24_SHOPS || require('path').join(__dirname, 'data', 'widget_shops.json')) {
  const shop = readJson(shopsFile, {})[key] || {}; const c = cfg(shop); const s = statFor(key);
  const ch = (n, on, t) => `<label style="display:flex;gap:8px;align-items:flex-start;margin:6px 0"><input type=checkbox name=${n} value=1 ${on ? 'checked' : ''} style="width:auto;margin-top:3px"><span>${t}</span></label>`;
  const num = (n, v, t) => `<div><label>${t}</label><input name=${n} type=number min=1 max=100000 value="${esc(String(v))}"></div>`;
  return `<div class=card id=antibot><h2>Защита от ботов</h2>
  <style>#antibot .abgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;margin:10px 0 14px}#antibot .abcol{border:1px solid var(--line,#dfe5f0);border-radius:12px;padding:12px 14px;font-size:14px;line-height:1.55}#antibot .absave{margin-top:6px;color:#0a7a3a}#antibot .row>div{min-width:140px}#antibot .st{display:inline-block;padding:2px 10px;border-radius:20px;font-weight:700;font-size:13px}#antibot .on{background:#e3f6ea;color:#0a7a3a}#antibot .off{background:#fdeaea;color:#b42318}</style>
  <p>Статус: <span class="st ${c.enabled ? 'on' : 'off'}">${c.enabled ? 'включена' : 'выключена'}</span></p>
  <p class=muted style=margin-top:0>Консультант сам защищает ваш лимит поисковых запросов ABCP: ограничивает частоту вопросов с одного устройства и адреса, замечает роботов (автоматический браузер, перебор номеров подряд, вопросы без касаний экрана), при подозрении просит решить простой пример, а цены подозрительным не показывает. Одинаковые номера берутся из кэша ${c.cacheMin} мин и в ABCP повторно не уходят. Вошедшие на сайте покупатели не проверяются.</p>
  <div class=abgrid>${col('Сегодня', s.today)}${col('Вчера', s.yesterday)}${col('За 7 дней', s.week)}</div>
  <p class=muted style="font-size:13px">Эти цифры только про окно консультанта. Поиск, который роботы делают прямо на страницах вашего сайта, идёт мимо нас: его видно в отчёте поисковых запросов ABCP и закрывается защитой от ботов ABCP.</p>
  <form method=post action="${esc(action)}">
  ${ch('enabled', c.enabled, '<b>Защита включена</b>')}
  <div class=row>${num('perMin', c.perMin, 'Вопросов в минуту с устройства')}${num('perHour', c.perHour, 'В час')}${num('perDay', c.perDay, 'В сутки')}${num('cacheMin', c.cacheMin, 'Кэш цен, минут')}</div>
  ${ch('challenge', c.challenge, 'Проверка «я не робот» (простой пример) при подозрении. Без неё подозрительный гость сразу получает ответ без цен.')}
  ${ch('decoy', c.decoy, 'Показывать подозрительным гостям изменённые цены (на 6–14 % выше) вместо «уточните у менеджера». <span style="color:#b42318">Осторожно: если система ошибётся, живой покупатель увидит неверную цену.</span> По умолчанию выключено.')}
  <div><label>Адреса без проверки (ваш офис, по одному в строке; можно начало адреса с точкой на конце, например 178.205.)</label><textarea name=whitelist rows=2 style="width:100%">${esc((c.whitelistIps || []).join('\n'))}</textarea></div>
  <div style=margin-top:10px><button class="btn grad">Сохранить</button></div></form></div>`;
}
function save(shop, body) {
  const a = { ...(shop.antibot || {}) };
  a.enabled = !!body.enabled; a.challenge = !!body.challenge; a.decoy = !!body.decoy;
  for (const k of ['perMin', 'perHour', 'perDay', 'cacheMin']) { const v = Math.round(Number(body[k])); if (isFinite(v) && v >= 1 && v <= 100000) a[k] = v; }
  if (a.cacheMin > 240) a.cacheMin = 240;
  a.whitelistIps = String(body.whitelist || '').split(/[\s,;]+/).map(x => x.trim()).filter(x => /^[0-9a-f:.]{3,45}$/i.test(x)).slice(0, 50);
  shop.antibot = a;
}
module.exports = { card, save, cfg, statFor };
