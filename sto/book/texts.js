'use strict';
// Human-friendly texts for shop clients. No bureaucratese; one idea, one step ("book" link).
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const DOW = ['воскресенье', 'понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу'];
const DOWN = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const pd = s => { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; };
const dayMonth = s => { const { m, d } = pd(s); return d + ' ' + MONTHS[m - 1]; };
const firstName = n => { const p = String(n || '').trim().split(/\s+/); return p.length > 1 && /^[А-ЯЁ]/.test(p[0]) && p[0].length > 2 && !/(ов|ев|ин|ский|ова|ева|ина|ская)$/i.test(p[0]) ? p[0] : (p[0] || ''); };
// "Ivan Petrov" -> Ivan; "Petrov Ivan" -> Ivan (heuristic on surname endings)
const nameOf = n => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); if (!p.length) return ''; if (p.length === 1) return p[0]; return /(ов|ев|ёв|ин|ын|ский|цкий|ова|ева|ёва|ина|ына|ская|цкая|ко|енко|юк|ук)$/i.test(p[0]) && !/(ов|ев|ёв|ин|ын|ский|цкий|ова|ева|ёва|ина|ына|ская|цкая|ко|енко|юк|ук)$/i.test(p[1]) ? p[1] : p[0]; };
function whenWords(date, time, today) {
  if (!date) return '';
  const d0 = new Date(today + 'T00:00:00Z'), d1 = new Date(date + 'T00:00:00Z'); const diff = Math.round((d1 - d0) / 864e5);
  const dm = dayMonth(date) ;
  const w = diff === 0 ? 'сегодня' : diff === 1 ? 'завтра' : diff === 2 ? 'послезавтра' : 'в ' + DOW[d1.getUTCDay()].replace(/^в /, '');
  return (diff <= 2 ? w + ', ' : w + ', ') + dm + (time ? ' в ' + time : '');
}
function monthsAgoWords(date, today) {
  const a = pd(date), b = pd(today); let m = (b.y - a.y) * 12 + (b.m - a.m) - (b.d < a.d ? 1 : 0);
  if (m <= 0) return 'меньше месяца назад';
  if (m >= 12) { const y = Math.floor(m / 12), r = m % 12; return (y === 1 ? 'год' : y + ' года') + (r ? ' и ' + r + ' мес.' : '') + ' назад'; }
  return m + ' ' + (m === 1 ? 'месяц' : m < 5 ? 'месяца' : 'месяцев') + ' назад';
}
const fmtKm = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

// item: {client, sto, car, what, lastDate, lastKm, reason:'time'|'km'|'both'|'rec'|'season', recText, season:'winter'|'summer', slot:{date,time}, link, today}
function reminderText(it) {
  const hi = it.client ? 'Здравствуйте, ' + nameOf(it.client) + '!' : 'Здравствуйте!';
  const intro = it.head ? hi : hi + ' Это ' + it.sto + '.';
  let body;
  if (it.reason === 'season') {
    body = it.season === 'winter'
      ? `Скоро холода — по ${it.car} пора переобуться на зимнюю резину. Лучше не тянуть: в первые заморозки очереди на шиномонтаж обычно в два раза длиннее.`
      : `Тепло пришло — по ${it.car} пора возвращать летнюю резину. Заодно можем проверить подвеску после зимы.`;
  } else if (it.reason === 'rec') {
    body = `Когда ${it.recDate ? dayMonth(it.recDate) + ' ' : ''}были у нас с ${it.car}, мы советовали: «${it.recText}». Сейчас как раз подходит срок.`;
  } else {
    const last = it.lastDate ? `в последний раз делали ${dayMonth(it.lastDate)} (${monthsAgoWords(it.lastDate, it.today)})` : '';
    const km = it.lastKm ? `, пробег тогда был ${fmtKm(it.lastKm)} км` : '';
    body = `По ${it.car} подходит ${it.what}${last ? ': ' + last + km : ''}.` + (it.note ? ' ' + it.note : '');
  }
  const slot = it.slot ? `\nМы уже присмотрели окно: ${whenWords(it.slot.date, it.slot.time, it.today)}. Записаться одним нажатием:\n${it.link}\nЕсли время неудобно — на той же странице можно выбрать другое.`
    : `\nВыбрать удобное время:\n${it.link}`;
  const bye = '\nЕсли уже всё сделали — просто ответьте «не нужно», больше не напомним.';
  return (it.head ? it.head + '\n' : '') + [intro, body].join(' ') + slot + bye;
}
function confirmText(b) { return (b.head ? b.head + '\n' : '') + `${b.client ? nameOf(b.client) + ', вы' : 'Вы'} записаны${b.head ? '' : ' в ' + b.sto}: ${whenWords(b.date, b.time, b.today)}${b.service ? ', ' + b.service : ''}${b.car ? ', ' + b.car : ''}.\nИзменить или отменить запись:\n${b.link}`; }
function bookingRemindText(b) { return (b.head ? b.head + '\n' : '') + `${b.client ? nameOf(b.client) + ', напоминаем' : 'Напоминаем'}: ${whenWords(b.date, b.time, b.today)} ждём вас${b.head ? '' : ' в ' + b.sto}${b.service ? ' — ' + b.service : ''}${b.car ? ' (' + b.car + ')' : ''}.\nЕсли планы поменялись — перенесите или отмените, чтобы окно досталось другому клиенту:\n${b.link}`; }
module.exports = { reminderText, confirmText, bookingRemindText, whenWords, dayMonth, monthsAgoWords, nameOf, fmtKm, MONTHS, DOWN };
