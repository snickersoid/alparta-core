'use strict';
// Dates (MSK) and small helpers of the shop bot.
const TZ = 'Europe/Moscow';
const WD = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function nowParts(d = new Date()) {
  const f = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d);
  return { date: f.slice(0, 10), time: f.slice(11, 16) };
}
function addDays(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function weekday(iso) { return WD[new Date(iso + 'T12:00:00Z').getUTCDay()]; }
function ruDate(iso) { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MON[m - 1]} (${weekday(iso)})`; }
function toMin(t) { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? +m[1] * 60 + +m[2] : null; }
function fromMin(n) { n = Math.max(0, Math.min(1439, Math.round(n))); return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0'); }
function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(new Date(s + 'T12:00:00Z')); }
function isTime(s) { return /^\d{1,2}:\d{2}$/.test(String(s || '')) && toMin(s) !== null && toMin(s) < 1440; }
function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 11 && (d[0] === '8' || d[0] === '7')) d = '7' + d.slice(1);
  else if (d.length === 10 && d[0] === '9') d = '7' + d;
  return '+' + d;
}
function money(n) { const v = Number(n) || 0; return v.toLocaleString('ru-RU', { maximumFractionDigits: 2 }).replace(/ /g, ' ') + ' ₽'; }
function dur(min) { const h = Math.floor(min / 60), m = min % 60; return (h ? h + ' ч' : '') + (h && m ? ' ' : '') + (m ? m + ' мин' : ''); }
function overlap(aFrom, aLen, bFrom, bLen) { return aFrom < bFrom + bLen && bFrom < aFrom + aLen; }

module.exports = { TZ, nowParts, addDays, weekday, ruDate, toMin, fromMin, isDate, isTime, normPhone, money, dur, overlap };
