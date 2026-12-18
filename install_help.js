// Help with installing the consultant widget.
// When a shop asks for help connecting the widget or pasting the code (support chat, mail, bot, messenger),
// the AI assistant and support reply politely and offer: "we will connect it for you - give us access to the ABCP admin
// or tell us where the code is pasted". The operator immediately gets a short Telegram notice: who, what they ask, a link.
// ABCP access, if sent, is accepted and connected by abcp_autoconnect.js (AC.handle) automatically.
const fs = require('fs'), path = require('path');
const DIR = __dirname;

// (in JS \b does not work with Cyrillic - boundaries via [^а-яё])
const ASK = new RegExp([
  '(помо(чь|гите|гли|щь|жет)|подскаж|подсоб)[^.?!]{0,60}(подключ|установ|вставит|вставк|настро|код|виджет|окно|консультант)',
  '(не\\s+получается|не\\s+могу|не\\s+выходит|не\\s+знаю\\s+как|не\\s+понимаю\\s+как|затрудня)[^.?!]{0,50}(подключ|установ|вставить|вставка|настро|разобрат|сдела)',
  '(как|куда)\\s+(мне\\s+)?(вставить|установить|подключить|добавить|поставить)[^.?!]{0,40}(код|виджет|окно|консультант|скрипт|чат)',
  '(подключ|установ|настро|сдела|постав)(ите|ьте|йте)[^.?!]{0,30}(за\\s+(нас|меня)|сами|вы)',
  'сам(и|им)?\\s+(подключ|установ|сдела|постав)',
  '(кто[\\s-]*(нибудь|то)?\\s+может|есть\\s+кто)\\s+[^.?!]{0,30}(помочь|подключить|установить|сделать)',
  '(удал[её]нно|anydesk|any\\s*desk|rudesktop|ru\\s*desktop|rudesk|тимвьювер|teamviewer|ammyy)',
  '(нет\\s+времени|некогда|нет\\s+программиста)[^.?!]{0,40}(подключ|установ|настро)',
  '(куда|где)\\s+(вставлять|вставить|вставляется|вставляют)\\s+(этот\\s+)?(код|скрипт)',
  '(help|assist)\\s+(me\\s+)?(to\\s+)?(install|connect|set\\s*up|add)',
].join('|'), 'i');

const detect = text => ASK.test(String(text || ''));

const OFFER = 'Подключим за вас, это бесплатно и займёт несколько минут. Пришлите любое из двух: доступ к админке ABCP (логин и пароль или ключ API) либо напишите, где у вас на сайте вставляется код (платформа и раздел), и мы всё сделаем сами. Пробные 3 дня начнём считать с момента, когда окно заработает.';

function env() { try { return Object.fromEntries(fs.readFileSync(path.join(DIR, '.env'), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])); } catch { return {}; } }

// to the operator: immediately, once per conversation per day
const seen = new Map();
async function alertOwner({ who, channel, text, link, key }) {
  const k = key || (channel + ':' + who), now = Date.now();
  for (const [a, t] of seen) if (now - t > 86400e3) seen.delete(a);
  if (seen.has(k)) return false; seen.set(k, now);
  const E = env(), tok = E.TG_BOT_TOKEN; if (!tok) return false;
  const body = `🛠 Просят помочь с установкой (${channel})\nКто: ${String(who || '').slice(0, 120)}\nЧто пишет: ${String(text || '').replace(/\s+/g, ' ').slice(0, 400)}\n${link || ''}\n\nМы уже ответили: предложили подключить за них (доступ к ABCP или место вставки кода).`;
  let ok = false;
  for (const id of String(E.OWNER_TG_ID || '0').split(',').map(x => x.trim()).filter(Boolean)) {
    try { const r = await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: id, text: body, disable_web_page_preview: true }), signal: AbortSignal.timeout(10000) }); ok = ok || r.ok; } catch {}
  }
  return ok;
}
module.exports = { detect, OFFER, alertOwner, ASK };
