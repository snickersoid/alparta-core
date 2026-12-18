'use strict';
// Parsing a phrase (text or voice transcript) into a structure. LLM: DeepSeek -> GLM chain.
// If LLMs are unavailable - a simple fallback word-based parser for frequent requests (no errors shown to the user).
const llm = require('./llm');
const U = require('./util');

const SYS = (today, wd, role, posts) => `Ты разбираешь короткие сообщения сотрудников автосервиса (СТО, Россия, МСК) в JSON. Ответ — ТОЛЬКО один JSON-объект, без пояснений.
Сегодня: ${today} (${wd}). Роль пользователя: ${role}. Посты СТО: ${posts || 'не заданы'}.
Поле "intent" одно из:
- "book" — записать клиента/машину на дату и время. Поля: date (YYYY-MM-DD, считай относительные даты от сегодняшней: «завтра», «в пятницу», «23 декабря» (если дата уже прошла в этом году — следующий год)), time (HH:MM, 24ч; «9 утра»=09:00, «3 дня»=15:00, «в 2 часа дня»=14:00), durationMin (минуты; «полтора часа»=90, «час»=60; если не сказано — null), post (номер или название поста как сказано, иначе null), car (марка/модель/номер), service (что делать), client (имя), phone (телефон как сказан), comment.
- "schedule" — показать записи/загрузку. Поля: dateFrom, dateTo (YYYY-MM-DD; «завтра» = один день; «на неделю» = 7 дней от сегодня; «что у меня сегодня» = сегодня), post (номер/название или null).
- "stock_search" — есть ли деталь на складе. Поле: query (артикул/название, как сказано, бренд+артикул вместе).
- "stock_income" — оприходовать товар. Поля: supplier (поставщик или null), items: [{article, brand, name, qty (число), price (число или null — цена за штуку)}]. Артикул пиши как сказано; если артикула нет — оставь article "" и заполни name.
- "money" — записать деньги. Поля: type ("income" приход/получили/оплата от клиента, "expense" расход/потратили/заплатили), amount (число рублей), counterparty (кто/кому или null), category (аренда, зарплата, запчасти, ТО, и т.п. или null), comment, date (YYYY-MM-DD, по умолчанию сегодня).
- "debts" — «кто нам должен», долги, взаиморасчёты.
- "balance" — касса, баланс, выручка, прибыль.
- "summary" — утренняя сводка, «как дела на СТО», загрузка постов сегодня.
- "help" — что ты умеешь.
- "other" — всё остальное (приветствие, болтовня, непонятно).
Если поле не названо — null (не выдумывай). Числа — числами. Если дан "Черновик записи", это продолжение той же записи: объедини черновик с новыми словами и верни intent "book" со всеми полями.
Пример: «на 23 декабря на 9 утра запиши Ford Focus на замену масла, полтора часа, клиент Иван +7 978 111-22-33» → {"intent":"book","date":"<год>-12-23","time":"09:00","durationMin":90,"post":null,"car":"Ford Focus","service":"замена масла","client":"Иван","phone":"+7 978 111-22-33","comment":null}`;

async function parse(text, { role, posts, draft } = {}) {
  const np = U.nowParts();
  const sys = SYS(np.date, U.weekday(np.date), role || 'owner', (posts || []).map(p => p.name).join(', '));
  const user = (draft ? 'Черновик записи: ' + JSON.stringify(draft) + '\nНовое сообщение: ' : '') + text;
  let out;
  try {
    out = llm.extractJson(await llm.chat([{ role: 'system', content: sys }, { role: 'user', content: user }], { maxTokens: 700 }));
  } catch (e) {
    console.error('[sto-bot] parse llm fail:', String(e.message).slice(0, 200));
    const f = fallback(text);
    if (f) return { ...f, _fallback: true };
    return { intent: 'unavailable' };
  }
  return sanitize(out);
}

function sanitize(o) {
  if (!o || typeof o !== 'object') return { intent: 'other' };
  const num = v => { if (v === null || v === undefined || v === '') return null; const n = Number(String(v).replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : null; };
  const str = v => (v === null || v === undefined || v === '' || v === 'null') ? null : String(v).trim();
  const r = { intent: String(o.intent || 'other') };
  if (r.intent === 'book') Object.assign(r, { date: U.isDate(o.date) ? o.date : null, time: U.isTime(o.time) ? U.fromMin(U.toMin(o.time)) : null, durationMin: num(o.durationMin), post: str(o.post), car: str(o.car), service: str(o.service), client: str(o.client), phone: str(o.phone) ? U.normPhone(o.phone) : null, comment: str(o.comment) });
  else if (r.intent === 'schedule') Object.assign(r, { dateFrom: U.isDate(o.dateFrom) ? o.dateFrom : null, dateTo: U.isDate(o.dateTo) ? o.dateTo : null, post: str(o.post) });
  else if (r.intent === 'stock_search') r.query = str(o.query);
  else if (r.intent === 'stock_income') { r.supplier = str(o.supplier); r.items = (Array.isArray(o.items) ? o.items : []).map(i => ({ article: str(i.article) || '', brand: str(i.brand) || '', name: str(i.name) || '', qty: num(i.qty) || 0, price: num(i.price) })).filter(i => i.qty > 0 && (i.article || i.name)); }
  else if (r.intent === 'money') Object.assign(r, { type: o.type === 'income' ? 'income' : o.type === 'expense' ? 'expense' : null, amount: num(o.amount), counterparty: str(o.counterparty), category: str(o.category), comment: str(o.comment), date: U.isDate(o.date) ? o.date : null });
  return r;
}

// Fallback parsing without an LLM: only the most frequent cases.
function fallback(text) {
  const t = String(text || '').toLowerCase();
  const today = U.nowParts().date;
  if (/кто.*долж|долги/.test(t)) return { intent: 'debts' };
  if (/сводк|как дела/.test(t)) return { intent: 'summary' };
  if (/баланс|касс/.test(t)) return { intent: 'balance' };
  if (/что у меня|записи|график|загрузк/.test(t)) {
    if (/завтра/.test(t)) return { intent: 'schedule', dateFrom: U.addDays(today, 1), dateTo: U.addDays(today, 1), post: null };
    if (/недел/.test(t)) return { intent: 'schedule', dateFrom: today, dateTo: U.addDays(today, 6), post: (/пост\s*(\d+)/.exec(t) || [])[1] || null };
    return { intent: 'schedule', dateFrom: today, dateTo: today, post: (/пост\s*(\d+)/.exec(t) || [])[1] || null };
  }
  const m = /(?:есть|наличие|найди)\s+(.{3,40})\??$/.exec(t);
  if (m) return { intent: 'stock_search', query: m[1].trim() };
  if (/помощь|что умеешь/.test(t)) return { intent: 'help' };
  return null;
}

module.exports = { parse, fallback, sanitize };
