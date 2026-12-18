'use strict';
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const fmt = n => r2(n).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const ruDate = s => { if (!isDate(s)) return s || ''; const [y, m, d] = s.split('-'); return `${d}.${m}.${y}`; };
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const ruDateLong = s => { if (!isDate(s)) return s || ''; const [y, m, d] = s.split('-'); return `«${d}» ${MONTHS[+m - 1]} ${y} г.`; };

// amount in words (roubles, kopecks)
function rubWords(n) {
  n = r2(n); let rub = Math.floor(n), kop = Math.round((n - rub) * 100);
  const ones = [['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'], ['', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять']];
  const teens = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
  const tens = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
  const hund = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];
  const form = (x, a) => { const t = x % 100, u = x % 10; if (t > 10 && t < 20) return a[2]; if (u === 1) return a[0]; if (u > 1 && u < 5) return a[1]; return a[2]; };
  const trio = (x, g) => { const o = []; o.push(hund[Math.floor(x / 100)]); const t = x % 100; if (t >= 10 && t < 20) o.push(teens[t - 10]); else { o.push(tens[Math.floor(t / 10)]); o.push(ones[g][t % 10]); } return o.filter(Boolean).join(' '); };
  let parts = [];
  if (rub === 0) parts.push('ноль');
  else {
    const m = Math.floor(rub / 1e6), t = Math.floor((rub % 1e6) / 1000), h = rub % 1000;
    if (m) parts.push(trio(m, 0), form(m, ['миллион', 'миллиона', 'миллионов']));
    if (t) parts.push(trio(t, 1), form(t, ['тысяча', 'тысячи', 'тысяч']));
    if (h) parts.push(trio(h, 0));
  }
  parts.push(form(rub, ['рубль', 'рубля', 'рублей']));
  const s = parts.filter(Boolean).join(' ') + ' ' + String(kop).padStart(2, '0') + ' ' + form(kop, ['копейка', 'копейки', 'копеек']);
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function lines(arr, kind) {
  if (typeof arr === 'string') { try { arr = JSON.parse(arr); } catch { arr = []; } }
  return (Array.isArray(arr) ? arr : []).map(x => {
    const qty = Number(x.qty) > 0 ? Number(x.qty) : 1, price = r2(x.price);
    return { article: x.article || '', brand: x.brand || '', name: String(x.name || '').slice(0, 300), qty, unit: x.unit || (kind === 'works' ? 'усл.' : 'шт.'), price, sum: r2(qty * price), stockId: x.stockId || null };
  }).filter(x => x.name);
}
module.exports = { r2, fmt, today, isDate, ruDate, ruDateLong, rubWords, lines };
