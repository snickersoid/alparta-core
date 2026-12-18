// ALPARTA e-mails: all service e-mails are branded, have an unsubscribe link and notification settings in the account area.
// One layout for all e-mails, texts in Russian and English (user language users.lang), notification categories
// configurable in the account area (/lk/notifications) and unsubscribe via the e-mail link (/unsub, plus the List-Unsubscribe header).
// Account access e-mails (verification, password, login) cannot be disabled. News are opt-in only (off by default).
const crypto = require('crypto');

const CATS = {
  account: { ru: 'Доступ и безопасность', en: 'Access and security', d_ru: 'подтверждение почты, сброс и смена пароля, подключение расширения', d_en: 'email confirmation, password reset and change, extension sign-in', required: true },
  requests: { ru: 'Заявки и поддержка', en: 'Requests and support', d_ru: 'заявка принята, ответ по заявке, ответы поддержки', d_en: 'request received, request updates, support replies', def: 1 },
  billing: { ru: 'Счета и лимиты', en: 'Invoices and limits', d_ru: 'счета, заканчивается лимит позиций', d_en: 'invoices, item limit running low', def: 1 },
  procenka: { ru: 'Результаты проценки', en: 'Price check results', d_ru: 'итог больших проценок (от 50 позиций) со ссылкой на таблицу', d_en: 'summary of large price checks (50+ items) with a link to the table', def: 1 },
  prices: { ru: 'Изменения цен', en: 'Price changes', d_ru: 'раз в день: какие позиции из мониторинга подешевели или подорожали', d_en: 'daily: which watched items got cheaper or more expensive', def: 1 },
  news: { ru: 'Новости и предложения', en: 'News and offers', d_ru: 'новые возможности ALPARTA, акции; не чаще пары раз в месяц', d_en: 'new ALPARTA features and offers, at most a couple of times a month', def: 0 },
};

module.exports = function createMailer({ db, BASE_URL, SECRET, sendRaw, mailtrack }) {
  for (const c of ['notify TEXT', 'lang TEXT', 'limit_warned INTEGER DEFAULT 0']) { try { db.exec('ALTER TABLE users ADD COLUMN ' + c); } catch {} }
  db.exec(`CREATE TABLE IF NOT EXISTS mail_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, email TEXT, kind TEXT, ok INTEGER, created_at TEXT DEFAULT (datetime('now')))`);

  const esc = s => String(s == null ? '' : s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
  const fake = e => !e || /@telegram\.alparta$/i.test(e);
  const prefs = u => { let p = {}; try { p = JSON.parse(u && u.notify || '{}') || {}; } catch {} const o = {}; for (const [k, c] of Object.entries(CATS)) o[k] = c.required ? 1 : (p[k] ?? c.def) ? 1 : 0; return o; };
  const sig = (uid, cat) => crypto.createHmac('sha256', SECRET).update('unsub:' + uid + ':' + cat).digest('base64url').slice(0, 22);
  const unsubUrl = (uid, cat) => `${BASE_URL}/unsub?u=${uid}&c=${cat}&s=${sig(uid, cat)}`;
  const checkUnsub = (uid, cat, s) => !!(uid && CATS[cat] && !CATS[cat].required && s && s.length === 22 && crypto.timingSafeEqual(Buffer.from(sig(uid, cat)), Buffer.from(s)));
  const money = (v, lang) => v == null || v === '' ? '—' : Number(v).toLocaleString(lang === 'en' ? 'en-US' : 'ru-RU') + ' ₽';

  // ---------- e-mail layout ----------
  // tables and inline styles: the e-mail looks the same in Gmail, Yandex, Mail.ru, Outlook and on phones
  const C = { navy: '#0a1a3f', blue: '#0a5bd8', sky: '#22a6f2', ink: '#0f1b33', muted: '#6b7488', line: '#e3e8f2', bg: '#f2f5fb', ok: '#12a660', warn: '#e69a0b' };
  const btn = (href, text) => `<table role=presentation cellspacing=0 cellpadding=0 border=0 style="margin:22px 0 6px"><tr><td style="border-radius:12px;background:${C.blue};background-image:linear-gradient(135deg,${C.blue},${C.sky})"><a href="${href}" style="display:inline-block;padding:14px 28px;font:700 15px/1 Arial,Helvetica,sans-serif;color:#ffffff;text-decoration:none;border-radius:12px">${text}</a></td></tr></table>`;
  const box = (html, color) => `<div style="margin:16px 0;padding:14px 16px;border-radius:12px;background:${color ? color + '14' : C.bg};border:1px solid ${color ? color + '40' : C.line};font:15px/1.55 Arial,Helvetica,sans-serif;color:${C.ink}">${html}</div>`;
  const stats = items => `<table role=presentation width=100% cellspacing=0 cellpadding=0 border=0 style="margin:18px 0"><tr>${items.map(([k, v, col]) => `<td style="padding:4px" width="${Math.floor(100 / items.length)}%"><div style="border:1px solid ${C.line};border-radius:12px;padding:12px 12px 10px;background:#fff"><div style="font:600 11px/1.3 Arial,Helvetica,sans-serif;color:${C.muted};text-transform:uppercase;letter-spacing:.04em">${k}</div><div style="font:800 22px/1.3 Arial,Helvetica,sans-serif;color:${col || C.ink};margin-top:4px">${v}</div></div></td>`).join('')}</tr></table>`;
  const table = (head, rows) => `<table role=presentation width=100% cellspacing=0 cellpadding=0 border=0 style="margin:12px 0;border-collapse:collapse;font:13.5px/1.45 Arial,Helvetica,sans-serif;color:${C.ink}"><tr>${head.map((h, i) => `<td style="padding:8px 6px;border-bottom:2px solid ${C.line};font-weight:700;color:${C.muted};font-size:12px;${i >= head.length - 2 ? 'text-align:right' : ''}">${h}</td>`).join('')}</tr>${rows.map(r => `<tr>${r.map((c, i) => `<td style="padding:8px 6px;border-bottom:1px solid ${C.line};${i >= r.length - 2 ? 'text-align:right;white-space:nowrap' : ''}">${c}</td>`).join('')}</tr>`).join('')}</table>`;
  const p = t => `<p style="margin:0 0 12px;font:15px/1.6 Arial,Helvetica,sans-serif;color:${C.ink}">${t}</p>`;

  function shell({ lang, pre, title, body, cat, uid }) {
    const t = (r, e) => lang === 'en' ? e : r;
    const c = CATS[cat] || CATS.account;
    const why = c.required
      ? t('Это служебное письмо о вашем аккаунте ALPARTA, его нельзя отключить.', 'This is a service email about your ALPARTA account and cannot be turned off.')
      : t(`Вы получили это письмо, потому что в кабинете ALPARTA включены уведомления «${c.ru}».`, `You received this email because «${c.en}» notifications are on in your ALPARTA account.`);
    const links = [`<a href="${BASE_URL}/lk/notifications" style="color:${C.muted};text-decoration:underline">${t('Настроить уведомления', 'Notification settings')}</a>`]
      .concat(!c.required && uid ? [`<a href="${unsubUrl(uid, cat)}" style="color:${C.muted};text-decoration:underline">${t('Отписаться от этих писем', 'Unsubscribe from these emails')}</a>`] : []);
    return `<!doctype html><html lang=${lang === 'en' ? 'en' : 'ru'}><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta name=color-scheme content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${C.bg}"><div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.bg}">${esc(pre || '')}&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role=presentation width=100% cellspacing=0 cellpadding=0 border=0 style="background:${C.bg}"><tr><td align=center style="padding:24px 12px">
<table role=presentation width=600 cellspacing=0 cellpadding=0 border=0 style="width:100%;max-width:600px">
<tr><td style="background:${C.navy};background-image:linear-gradient(135deg,${C.navy} 0%,#0d2b6b 60%,${C.blue} 130%);border-radius:18px 18px 0 0;padding:22px 28px">
<a href="${BASE_URL}" style="text-decoration:none"><img src="${BASE_URL}/mark.png" width=34 height=34 alt="" style="vertical-align:middle;background:#fff;border-radius:9px;padding:4px;border:0"> <img src="${BASE_URL}/word-white.png" height=16 alt="ALPARTA" style="vertical-align:middle;margin-left:8px;border:0;color:#fff;font:800 18px Arial"></a></td></tr>
<tr><td style="background:#ffffff;padding:30px 28px 26px;border-radius:0 0 18px 18px;box-shadow:0 6px 24px rgba(10,26,63,.06)">
<h1 style="margin:0 0 14px;font:800 23px/1.3 Arial,Helvetica,sans-serif;color:${C.ink}">${title}</h1>
${body}
<p style="margin:22px 0 0;font:14px/1.6 Arial,Helvetica,sans-serif;color:${C.muted}">${t('Команда ALPARTA', 'The ALPARTA team')}<br><a href="mailto:info@alparta.ru" style="color:${C.blue};text-decoration:none">info@alparta.ru</a> · <a href="${BASE_URL}" style="color:${C.blue};text-decoration:none">alparta.ru</a><br>${t('Бот', 'Bot')}: <a href="https://t.me/NewALPARTABot" style="color:${C.blue};text-decoration:none">Telegram</a> · <a href="https://max.ru/" style="color:${C.blue};text-decoration:none">MAX</a></p>
</td></tr>
<tr><td style="padding:18px 28px 6px;font:12px/1.6 Arial,Helvetica,sans-serif;color:${C.muted};text-align:center">${why}<br>${links.join(' · ')}<br><span style="color:#9aa3b5">ALPARTA — ${t('сервисы для магазинов автозапчастей. Данные: ALPARTA Data.', 'services for auto parts shops. Data: ALPARTA Data.')}</span></td></tr>
</table></td></tr></table></body></html>`;
  }

  // ---------- templates ----------
  // each: (data, lang) -> {cat, subject, pre, title, body}
    const PG = () => { try { const S = require('./payg_cfg').settings(); return { price: S.price, min: S.minTopup }; } catch (e) { return { price: 4, min: 500 }; } };   // price from settings, fallback 4/500
  const T = {
    verify: (d, lang, t) => ({ cat: 'account', subject: t('Подтвердите почту — ALPARTA', 'Confirm your email — ALPARTA'), pre: t('Подтвердите почту и задайте пароль', 'Confirm your email and set a password'),
      title: t('Подтвердите почту', 'Confirm your email'),
      body: p(t('Вы создали кабинет ALPARTA. Нажмите кнопку, подтвердите адрес и задайте пароль для входа:', 'You have created an ALPARTA account. Click the button, confirm your address and set a password:')) + btn(d.link, t('Подтвердить почту', 'Confirm email'))
        + p(`<span style="color:${C.muted};font-size:13px">${t('Если кнопка не нажимается, откройте ссылку:', 'If the button does not work, open this link:')} <a href="${d.link}" style="color:${C.blue};word-break:break-all">${d.link}</a></span>`)
        + p(`<span style="color:${C.muted};font-size:13px">${t('Вы не регистрировались? Просто удалите это письмо.', 'Did not sign up? Just delete this email.')}</span>`) }),
    welcome: (d, lang, t) => ({ cat: 'account', subject: t('Добро пожаловать в ALPARTA', 'Welcome to ALPARTA'), pre: t('С чего начать за 5 минут', 'How to get started in 5 minutes'),
      title: t('Кабинет готов 🎉', 'Your account is ready 🎉'),
      body: p(t('Почта подтверждена. Вот что можно сделать прямо сейчас:', 'Your email is confirmed. Here is what you can do right now:'))
        + box(`<b>📊 ${t('Проценка', 'Price check')}</b> — ${t('вставьте список номеров или загрузите прайс: цена рынка, аналоги и ваша наценка по каждой позиции. До 1 000 позиций бесплатно.', 'paste part numbers or upload a price list: market price, equivalents and your markup for each item. Up to 1,000 items free.')}<br><br><b>📈 ${t('Мониторинг цен', 'Price monitoring')}</b> — ${t('поставьте позиции на наблюдение, и мы напишем, когда цена на рынке изменится.', 'put items on watch and we will email you when the market price changes.')}<br><br><b>💬 ${t('ИИ-консультант', 'AI consultant')}</b> — ${t('подбирает детали по машине и VIN прямо на вашем сайте, 3 дня бесплатно.', 'finds parts by vehicle and VIN right on your website, 3 days free.')}<br><br><b>🧩 ${t('Расширение для браузера', 'Browser extension')}</b> — ${t('выделите номер детали на любом сайте и сразу увидите аналоги.', 'highlight a part number on any website and instantly see equivalents.')}`)
        + btn(BASE_URL + '/lk', t('Открыть кабинет', 'Open my account'))
        + (lang === 'en' ? '' : p(`Не знаете, с чего начать? <a href="${BASE_URL}/video?utm_source=email&utm_medium=welcome&utm_campaign=video" style="color:${C.link || '#1d4fd8'};font-weight:700">Посмотрите ролик на 2,5 минуты</a>: как всё работает.`))
        + p(`<span style="color:${C.muted};font-size:13px">${t('Вопросы — просто ответьте на это письмо.', 'Questions? Just reply to this email.')}</span>`) }),
    reset: (d, lang, t) => ({ cat: 'account', subject: t('Сброс пароля — ALPARTA', 'Password reset — ALPARTA'), pre: t('Ссылка действует 1 час', 'The link is valid for 1 hour'),
      title: t('Сброс пароля', 'Password reset'),
      body: p(t('Кто-то (надеемся, вы) запросил сброс пароля для кабинета ALPARTA. Ссылка действует 1 час:', 'Someone (hopefully you) requested a password reset for your ALPARTA account. The link is valid for 1 hour:')) + btn(d.link, t('Задать новый пароль', 'Set a new password'))
        + p(`<span style="color:${C.muted};font-size:13px">${t('Если вы не запрашивали сброс, ничего не делайте: пароль останется прежним.', 'If you did not request a reset, do nothing: your password will stay the same.')}</span>`) }),
    passwordChanged: (d, lang, t) => ({ cat: 'account', subject: t('Пароль изменён — ALPARTA', 'Password changed — ALPARTA'), pre: t('Если это были не вы, восстановите доступ', 'If this was not you, recover access'),
      title: t('Пароль изменён', 'Your password was changed'),
      body: p(t(`Пароль от кабинета ALPARTA изменён ${esc(d.when || '')}${d.ip ? ' с адреса ' + esc(d.ip) : ''}.`, `The password for your ALPARTA account was changed ${esc(d.when || '')}${d.ip ? ' from ' + esc(d.ip) : ''}.`))
        + box(`⚠️ ${t('Если это были не вы, сразу восстановите доступ по кнопке ниже и напишите нам на', 'If this was not you, recover access with the button below right away and write to us at')} <a href="mailto:info@alparta.ru" style="color:${C.blue}">info@alparta.ru</a>.`, C.warn)
        + btn(BASE_URL + '/forgot', t('Восстановить доступ', 'Recover access')) }),
    extLinked: (d, lang, t) => ({ cat: 'account', subject: t('Расширение подключено к аккаунту — ALPARTA', 'Extension connected to your account — ALPARTA'), pre: t('Новый вход в ваш аккаунт', 'New sign-in to your account'),
      title: t('Расширение ALPARTA подключено', 'ALPARTA extension connected'),
      body: p(t(`Браузерное расширение ALPARTA вошло в ваш аккаунт ${esc(d.when || '')}. Теперь в нём работают ваш лимит и консультант.`, `The ALPARTA browser extension signed in to your account ${esc(d.when || '')}. Your limit and the consultant now work in it.`))
        + p(`<span style="color:${C.muted};font-size:13px">${t('Если это были не вы, смените пароль в профиле и напишите нам.', 'If this was not you, change your password in the profile and write to us.')}</span>`)
        + btn(BASE_URL + '/lk/profile', t('Открыть профиль', 'Open profile')) }),
    requestCreated: (d, lang, t) => {
      const q = d.kind === 'question', inv = d.kind === 'invoice';
      return { cat: inv ? 'billing' : 'requests', subject: inv ? t(`Запрос счёта №${d.id} принят — ALPARTA`, `Invoice request #${d.id} received — ALPARTA`) : q ? t(`Вопрос №${d.id} получен — ALPARTA`, `Question #${d.id} received — ALPARTA`) : t(`Заявка №${d.id} принята — ALPARTA`, `Request #${d.id} received — ALPARTA`),
        pre: t('Ответим в течение рабочего дня', 'We will reply within one business day'),
        title: inv ? t('Готовим счёт', 'We are preparing your invoice') : q ? t('Вопрос получен', 'We got your question') : t('Заявка принята', 'Request received'),
        body: p(inv ? t(`Мы получили запрос счёта №${d.id}. Выставим его в течение рабочего дня и пришлём на эту почту, он же появится в разделе «Оплата и счета».`, `We received invoice request #${d.id}. We will issue it within one business day and send it to this email; it will also appear under «Payment and invoices».`)
          : q ? t(`Ваш вопрос №${d.id} у нас. Ответим в течение рабочего дня — на почту и в разделе «Мои заявки».`, `Your question #${d.id} is with us. We will reply within one business day — by email and under «My requests».`)
          : t(`Заявка №${d.id} на подключение «${esc(d.product)}»${d.tariff ? ', тариф «' + esc(d.tariff) + '»' : ''} принята. Мы настроим всё под вас и напишем в течение рабочего дня.`, `Request #${d.id} to connect «${esc(d.product)}»${d.tariff ? ', plan «' + esc(d.tariff) + '»' : ''} has been received. We will set everything up for you and get back to you within one business day.`))
          + (d.comment ? box(`<span style="color:${C.muted};font-size:13px">${t('Вы написали:', 'You wrote:')}</span><br><span style="white-space:pre-line">${esc(String(d.comment).slice(0, 600))}</span>`) : '')
          + btn(BASE_URL + (inv ? '/lk/billing' : '/lk/requests'), inv ? t('Оплата и счета', 'Payment and invoices') : t('Мои заявки', 'My requests')) };
    },
    requestUpdate: (d, lang, t) => {
      const st = { new: [t('новая', 'new'), C.blue], work: [t('в работе', 'in progress'), C.warn], done: [t('готово', 'done'), C.ok], rejected: [t('отклонена', 'declined'), '#e0443a'] }[d.status] || [d.status, C.blue];
      return { cat: d.kind === 'invoice' ? 'billing' : 'requests', subject: t(`Заявка №${d.id}: ${st[0]} — ALPARTA`, `Request #${d.id}: ${st[0]} — ALPARTA`), pre: d.note ? String(d.note).slice(0, 90) : t('Статус заявки изменился', 'Request status changed'),
        title: `${esc(d.product)}: <span style="color:${st[1]}">${st[0]}</span>`,
        body: p(t(`По заявке №${d.id} есть новости.`, `There is an update on request #${d.id}.`)) + (d.note ? box(`<span style="white-space:pre-line">${esc(d.note)}</span>`) : '') + btn(BASE_URL + (d.link || '/lk/requests'), t('Открыть в кабинете', 'Open in my account')) };
    },
    procenkaReady: (d, lang, t) => ({ cat: 'procenka', subject: t(`Проценка готова: ${d.n} позиций — ALPARTA`, `Price check ready: ${d.n} items — ALPARTA`), pre: d.mine ? t(`Выше рынка: ${d.above} поз., ниже: ${d.below}`, `Above market: ${d.above}, below: ${d.below}`) : t(`Найдено ${d.found} из ${d.n}`, `Found ${d.found} of ${d.n}`),
      title: t('Проценка готова', 'Your price check is ready'),
      body: stats([[t('Позиций', 'Items'), d.n], [t('Найдено', 'Found'), d.found, C.ok], [t('С ценой рынка', 'With market price'), d.withMarket]].concat(d.mine ? [[t('Выше рынка', 'Above market'), d.above, d.above ? C.warn : null]] : []))
        + (d.top && d.top.length ? p(`<b>${t('Сильнее всего выше рынка:', 'Furthest above the market:')}</b>`) + table([t('Деталь', 'Part'), t('Рынок', 'Market'), t('Ваша', 'Yours')], d.top.map(r => [`<b>${esc(r.brand)} ${esc(r.number)}</b><br><span style="color:${C.muted}">${esc(String(r.name || '').slice(0, 50))}</span>`, money(r.market, lang), `${money(r.my, lang)}<br><span style="color:${C.warn};font-weight:700">+${r.delta}%</span>`])) : '')
        + btn(BASE_URL + '/lk/procenka/r/' + d.id, t('Открыть таблицу', 'Open the table'))
        + p(`<span style="color:${C.muted};font-size:13px">${t('Результат хранится 30 дней, его можно скачать в Excel. Чтобы следить за ценами этих позиций, нажмите на странице результата «Следить за ценами».', 'The result is kept for 30 days and can be downloaded as Excel. To track prices of these items, click «Track prices» on the result page.')}</span>`) }),
    limitLow: (d, lang, t) => ({ cat: 'billing', subject: t(`Осталось ${d.left} позиций проценки — ALPARTA`, `${d.left} price check items left — ALPARTA`), pre: t('Лимит скоро закончится', 'Your limit will run out soon'),
      title: t('Лимит позиций заканчивается', 'Your item limit is running low'),
      body: p(t(`Из ${Number(d.limit).toLocaleString('ru-RU')} позиций проценки осталось <b>${Number(d.left).toLocaleString('ru-RU')}</b>. Когда лимит закончится, проценка остановится до смены тарифа.`, `Of ${Number(d.limit).toLocaleString('en-US')} price check items, <b>${Number(d.left).toLocaleString('en-US')}</b> are left. When the limit runs out, price checks will stop until you change your plan.`))
        + btn(BASE_URL + '/lk/data', t('Выбрать тариф', 'Choose a plan')) }),
    priceAlert: (d, lang, t) => {
      const up = d.changes.filter(c => c.delta > 0).length, down = d.changes.length - up;
      return { cat: 'prices', subject: t(`Цены изменились: ${d.changes.length} поз. — ALPARTA`, `Prices changed: ${d.changes.length} items — ALPARTA`), pre: t(`Подорожало ${up}, подешевело ${down}`, `${up} up, ${down} down`),
        title: t('Цены на рынке изменились', 'Market prices have changed'),
        body: p(t(`За сутки цена изменилась больше чем на ${d.threshold}% у ${d.changes.length} из ${d.total} позиций под наблюдением.`, `In the last day the price changed by more than ${d.threshold}% for ${d.changes.length} of ${d.total} watched items.`))
          + stats([[t('Подорожало', 'Up'), up, up ? '#e0443a' : null], [t('Подешевело', 'Down'), down, down ? C.ok : null], [t('Под наблюдением', 'Watched'), d.total]])
          + table([t('Деталь', 'Part'), t('Было', 'Was'), t('Стало', 'Now')], d.changes.slice(0, 30).map(c => [`<b>${esc(c.brand)} ${esc(c.number)}</b><br><span style="color:${C.muted}">${esc(String(c.name || '').slice(0, 50))}</span>`, money(c.old, lang), `${money(c.now, lang)}<br><span style="color:${c.delta > 0 ? '#e0443a' : C.ok};font-weight:700">${c.delta > 0 ? '▲ +' : '▼ '}${c.delta}%</span>`]))
          + (d.changes.length > 30 ? p(`<span style="color:${C.muted}">${t(`И ещё ${d.changes.length - 30} позиций — в кабинете.`, `And ${d.changes.length - 30} more items in your account.`)}</span>`) : '')
          + btn(BASE_URL + '/lk/prices', t('Открыть мониторинг', 'Open price monitoring')) };
    },
    // 3 days before the end of the trial and on the last day (trials.js)
    trialNotice: (d, lang, t) => ({ cat: 'billing', subject: d.ended ? t(`Пробный период «${d.product}» закончился — ALPARTA`, `Your «${d.product}» trial has ended — ALPARTA`) : t(`Пробный период «${d.product}» заканчивается ${d.until} — ALPARTA`, `Your «${d.product}» trial ends on ${d.until} — ALPARTA`),
      pre: d.ended ? t('Выберите тариф — включим в день оплаты', 'Choose a plan and we will turn it back on the day you pay') : t(`Осталось дней: ${d.left}`, `Days left: ${d.left}`),
      title: d.ended ? t('Пробный период закончился', 'Your trial has ended') : t(`Пробный период заканчивается через ${d.left} дн.`, `Your trial ends in ${d.left} ${d.left === 1 ? 'day' : 'days'}`),
      body: p(d.ended ? t(`Пробный период «${esc(d.product)}» закончился ${esc(d.until)}.`, `Your «${esc(d.product)}» trial ended on ${esc(d.until)}.`) : t(`Пробный период «${esc(d.product)}» закончится <b>${esc(d.until)}</b>.`, `Your «${esc(d.product)}» trial ends on <b>${esc(d.until)}</b>.`))
        + box(d.ended ? (d.cons ? t('Окно консультанта на вашем сайте больше не показывается покупателям. Все настройки, оформление и подключение цен сохранены.', 'The consultant window on your website is no longer shown to customers. All settings, design and price connection are saved.') : t('Доступ к демо базы ALPARTA Data закрыт. Ваши проценки и выгрузки сохранены.', 'Access to the ALPARTA Data demo is closed. Your price checks and exports are saved.'))
          : (d.cons ? t('После этой даты окно консультанта на сайте перестанет отвечать покупателям. Чтобы работало без перерыва, выберите тариф заранее.', 'After this date the consultant window will stop answering customers. Choose a plan in advance to keep it running.') : t('После этой даты доступ к базе закроется. Чтобы работать без перерыва, выберите тариф заранее.', 'After this date access to the database will close. Choose a plan in advance to keep working.')), d.ended ? C.warn : null)
        + (d.usage && d.usage.visitors ? p(t(`За пробный период консультанту на вашем сайте писали покупатели: <b>${d.usage.visitors}</b>, вопросов: <b>${d.usage.questions}</b>.`, `During the trial the consultant on your site answered <b>${d.usage.questions}</b> questions from <b>${d.usage.visitors}</b> customers.`) + (d.usage.examples && d.usage.examples.length ? '<br>' + t('Например: ', 'For example: ') + d.usage.examples.map(x => '«' + esc(x) + '»').join(', ') : '')) : '')   // TRIALSTATS 18.11.2026
        + (d.cons ? p(t(`Если абонплата не подходит, есть тариф «По факту»: платите только за диалоги, <b>${PG().price} ₽</b> за диалог, без ежемесячного платежа. Баланс пополняется от ${PG().min} ₽, подробности <a href="${BASE_URL}/payg" style="color:#0a5bd8">на странице тарифа</a>.`, `If a monthly fee does not suit you, there is the «Pay as you go» plan: you pay only for conversations, <b>${PG().price} ₽</b> each, with no monthly payment. Top up from ${PG().min} ₽, details <a href="${BASE_URL}/payg" style="color:#0a5bd8">on the plan page</a>.`)) : "")   // PAYGLINK 09.12.2026
        + p(t('Оплатить можно картой онлайн или по счёту для юрлиц и ИП, тариф включаем сразу после оплаты. Первым 30 магазинам −30% на год.', 'Pay by card online or by invoice for companies; the plan is turned on right after payment. The first 30 shops get −30% for a year.'))
        + btn(BASE_URL + (d.link || '/lk/billing'), t('Выбрать тариф', 'Choose a plan'))
        + p(`<span style="color:${C.muted};font-size:13px">${t('Нужно ещё несколько дней на пробу? Просто ответьте на это письмо.', 'Need a few more days to try? Just reply to this email.')}</span>`) }),
    // after the trial ends: steps +1, +3, +7 days (trials.js); one e-mail for the consultant and the database together
    trialAfter: (d, lang, t) => {
      const nm = esc(d.product), L = BASE_URL + (d.link || '/lk/billing'), s = d.step;
      const txt = s === 1
        ? p(`Пробный период «${nm}» закончился ${esc(d.until)}. Если что-то не понравилось или не получилось, просто ответьте на это письмо: разберёмся и поправим.`) + p('Нужно ещё время? Ответьте «продлить», и мы продлим пробный на неделю.') + p('Если готовы продолжить, оплата по кнопке ниже.')
        : s === 3
        ? p(`«${nm}» пока выключен, все настройки и подключение цен сохранены, включим в день оплаты.`) + p('Если мешало подключение или что-то не вышло, подключим за вас бесплатно: пришлите доступ к админке ABCP или напишите, где у вас вставляется код.') + p('Продлить пробный на неделю: ответьте «продлить».')
        : p(`Это последнее напоминание про «${nm}», больше писать не будем.`) + p('Настройки сохранены. Если решите вернуться, выберите тариф по кнопке ниже. Нужна ещё неделя пробы? Ответьте «продлить».');
      return { cat: 'billing', subject: d.subject, pre: t('Можно ответить на это письмо', 'You can reply to this email'),
        title: s === 7 ? 'Последнее напоминание' : s === 3 ? 'Настройки сохранены' : 'Что не сложилось?', body: txt + btn(L, 'Выбрать тариф') };
    },
    leadThanks: (d, lang, t) => ({ cat: 'account', subject: t('Заявка получена — ALPARTA', 'Request received — ALPARTA'), pre: t('Свяжемся в течение рабочего дня', 'We will contact you within one business day'),
      title: t(`Спасибо${d.name ? ', ' + esc(d.name) : ''}!`, `Thank you${d.name ? ', ' + esc(d.name) : ''}!`),
      body: p(t('Мы получили вашу заявку и свяжемся с вами в течение рабочего дня.', 'We have received your request and will contact you within one business day.'))
        + p(t('А пока можно создать кабинет и сразу попробовать проценку прайса — до 1 000 позиций бесплатно.', 'Meanwhile you can create an account and try a price list check right away — up to 1,000 items free.')) + btn(BASE_URL + '/register', t('Создать кабинет', 'Create an account')) }),
    news: (d, lang, t) => ({ cat: 'news', subject: d.subject || 'ALPARTA', pre: d.pre || '', title: d.title || 'ALPARTA', body: d.html || '' }),
  };

  // sample data for the admin preview
  const SAMPLE = {
    verify: { link: BASE_URL + '/verify?token=example' }, welcome: {}, reset: { link: BASE_URL + '/reset?token=example' },
    passwordChanged: { when: '14.10.2026 21:40', ip: '203.0.113.10' }, extLinked: { when: '14.10.2026 21:40' },
    requestCreated: { id: 42, product: 'ИИ-консультант', tariff: 'Пробный', kind: 'connect', comment: 'Сайт на ABCP, цены из прайса поставщиков' },
    requestUpdate: { id: 42, product: 'ИИ-консультант', status: 'done', kind: 'connect', note: 'Консультант настроен. Код для сайта — в кабинете, раздел «ИИ-консультант».', link: '/lk/consultant' },
    procenkaReady: { id: 'example', n: 248, found: 231, withMarket: 219, mine: true, above: 37, below: 52, top: [{ brand: 'MANN', number: 'W712/75', name: 'Фильтр масляный', market: 412, my: 540, delta: 31.1 }, { brand: 'TRW', number: 'GDB3480', name: 'Колодки тормозные передние', market: 2602, my: 3290, delta: 26.4 }, { brand: 'BOSCH', number: '0451103316', name: 'Фильтр масляный', market: 365, my: 440, delta: 20.5 }] },
    limitLow: { left: 87, limit: 1000 },
    priceAlert: { threshold: 5, total: 120, changes: [{ brand: 'TRW', number: 'GDB3480', name: 'Колодки тормозные передние', old: 2602, now: 2890, delta: 11.1 }, { brand: 'MANN', number: 'W712/75', name: 'Фильтр масляный', old: 412, now: 379, delta: -8 }, { brand: 'SANGSIN', number: 'SP1188', name: 'Колодки тормозные', old: 1290, now: 1390, delta: 7.8 }] },
    leadThanks: { name: 'Алексей' },
    trialNotice: { product: 'ИИ-консультант для сайта', until: '24.10.2026', left: 3, ended: false, link: '/lk/consultant', cons: true },
    news: { subject: 'Новое в ALPARTA', title: 'Мониторинг цен уже в кабинете', html: '<p style="font:15px/1.6 Arial">Пример рассылки новостей.</p>' },
  };

  function build(kind, data, lang, uid) {
    const t = (r, e) => lang === 'en' ? e : r;
    const m = T[kind](data || {}, lang, t);
    return { cat: m.cat, subject: m.subject, html: shell({ lang, pre: m.pre, title: m.title, body: m.body, cat: m.cat, uid }) };
  }

  // send an e-mail: user is a users row or {email, lang}; respects notification settings
  // Before sending: shared address check module (mailguard: syntax, MX, role addresses, suppression); the e-mail is logged to mail_messages
  // (campaign, Message-ID, delivery status); the HTML gets an open pixel, click tracking and an unsubscribe link (optional categories only; account access e-mails
  // are sent without a counter).
  const MT = mailtrack || { guard: async () => ({ ok: true }), register: () => null, decorate: h => ({ html: h }), sent: () => {} };   // no-op mail tracking stub
  const campaignOfKind = kind => kind === 'winback' ? 'winback' : /^trial/.test(kind) ? 'trial_chain' : kind === 'news' ? 'news' : 'service';
  async function notify(user, kind, data, opts = {}) {
    if (!user || fake(user.email)) return false;
    const lang = opts.lang || user.lang || 'ru';
    const m = build(kind, data, lang, user.id);
    const required = !!CATS[m.cat].required;
    if (user.id && !required && !opts.force && !prefs(user)[m.cat]) return false;
    let mid = null, dec = { html: m.html, headers: user.id && !required ? { 'List-Unsubscribe': `<${unsubUrl(user.id, m.cat)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined };
    try {
      const g = await MT.guard(user.email, { scope: /^trial/.test(kind) ? 'trial' : 'service', userId: user.id });
      if (!g.ok) {
        // account access e-mails are mandatory: skip only clearly dead addresses
        const dead = ['syntax', 'junk', 'role', 'typo', 'disposable', 'nomx', 'nohost'].includes(g.code) || (g.code === 'suppressed' && /^bounce_hard/.test(String(g.reason || '')));
        if (!required || dead) {
          db.prepare('INSERT INTO mail_log (user_id, email, kind, ok, campaign, status, message_id) VALUES (?,?,?,?,?,?,?)').run(user.id || null, user.email, kind, 0, campaignOfKind(kind), 'blocked:' + g.code, String(g.why || '').slice(0, 200));
          console.log('[mail] не отправлено, адрес не прошёл проверку:', kind, g.code, g.why); return false;
        }
      }
      mid = MT.register({ campaign: opts.campaign || campaignOfKind(kind), kind, cat: m.cat, channel: 'relay', to: user.email, subject: m.subject, user_id: user.id, track: !required, ext_ref: opts.extRef || undefined });
      if (!required) dec = MT.decorate(m.html, mid, { headers: dec.headers, unsub: true, mailto: opts.replyTo || 'info@alparta.ru' });
    } catch (e) { console.error('[mail] mailtrack', e.message); }
    const ok = await sendRaw(user.email, m.subject, dec.html, { headers: dec.headers, raw: true, replyTo: opts.replyTo });
    if (mid) { try { MT.sent(mid, { ok, message_id: sendRaw.lastId || null, error: ok ? null : 'relay' }); } catch {} }
    try { db.prepare('INSERT INTO mail_log (user_id, email, kind, ok, campaign, status, message_id) VALUES (?,?,?,?,?,?,?)').run(user.id || null, user.email, kind, ok ? 1 : 0, campaignOfKind(kind), ok ? 'accepted' : 'error', sendRaw.lastId || null); } catch {}
    return ok;
  }

  // ---------- pages: notification settings, unsubscribe, admin preview ----------
  function mount(app, { layout, page, requireUser, requireAdmin }) {
    app.get('/lk/notifications', requireUser, (req, res) => {
      const u = req.user, pr = prefs(u), en = (u.lang || req.lang) === 'en', fk = fake(u.email);
      res.send(layout('Уведомления', (req.query.ok ? '<div class=card><p class=ok style=margin:0>Сохранено.</p></div>' : '') + `<div class=card><h2>Письма на почту</h2>
      <p class=muted>${fk ? 'Вы вошли через Telegram, почты в кабинете нет, поэтому письма не приходят. Уведомления о заявках придут в бота @NewALPARTABot.' : 'Письма приходят на ' + esc(u.email) + '. Выберите, о чём сообщать.'}</p>
      <form method=post action=/lk/notifications><div class=nlist>${Object.entries(CATS).map(([k, c]) => `<label class=nrow style="display:flex;gap:14px;align-items:flex-start;padding:14px 0;border-top:1px solid var(--line);font-weight:500;cursor:${c.required ? 'default' : 'pointer'}"><input type=checkbox name=${k} value=1${pr[k] ? ' checked' : ''}${c.required ? ' disabled' : ''} style="width:20px;height:20px;margin-top:2px;flex:none"><span><b>${c.ru}</b>${c.required ? ' <span class="badge gray">всегда</span>' : ''}<br><span class=muted style=font-size:13.5px>${c.d_ru}</span></span></label>`).join('')}</div>
      <label style=margin-top:8px>Язык писем</label><select name=lang><option value=ru${!en ? ' selected' : ''}>Русский</option><option value=en${en ? ' selected' : ''}>English</option></select>
      <div style=margin-top:16px><button class="btn grad">Сохранить</button></div></form></div>
      <div class=card><h3>Отписка в один клик</h3><p class=muted style=margin:0>В каждом письме внизу есть ссылка «Отписаться от этих писем». Она отключает только эту категорию, остальные настройки не меняются.</p></div>`, u, '/lk/notifications'));
    });
    app.post('/lk/notifications', requireUser, (req, res) => {
      const o = {}; for (const [k, c] of Object.entries(CATS)) if (!c.required) o[k] = req.body[k] ? 1 : 0;
      db.prepare('UPDATE users SET notify=?, lang=? WHERE id=?').run(JSON.stringify(o), req.body.lang === 'en' ? 'en' : 'ru', req.user.id);
      res.redirect('/lk/notifications?ok=1');
    });
    // unsubscribe by link: GET shows a button (mail scanners will not unsubscribe a person), POST unsubscribes (including one-click from the mail client)
    const unsubPage = (req, res, done) => {
      const uid = Number(req.query.u), cat = String(req.query.c || ''), s = String(req.query.s || '');
      if (!checkUnsub(uid, cat, s)) return res.status(400).send(page('Отписка', '<h2>Ссылка не подходит</h2><p class=muted>Возможно, она обрезалась. Настроить письма можно в кабинете: <a href=/lk/notifications>Уведомления</a>.</p>', req.user, { noindex: true }));
      const c = CATS[cat];
      if (done) return res.send(page('Отписка', `<h2>Готово, вы отписались</h2><p class=muted>Письма «${c.ru}» больше не придут. Вернуть их или настроить другие можно в кабинете.</p><p style=margin-top:18px><a class="btn grad" href=/lk/notifications>Настройки уведомлений</a></p>`, req.user, { noindex: true }));
      res.send(page('Отписка', `<h2>Отписаться от писем «${c.ru}»?</h2><p class=muted>${c.d_ru}.</p><form method=post action="/unsub?u=${uid}&c=${cat}&s=${s}" style=margin-top:18px><button class="btn grad">Отписаться</button> <a class="btn ghost" href=/lk/notifications>Настроить всё</a></form>`, req.user, { noindex: true }));
    };
    app.get('/unsub', (req, res) => unsubPage(req, res, false));
    app.post('/unsub', (req, res) => {
      const uid = Number(req.query.u), cat = String(req.query.c || '');
      if (!checkUnsub(uid, cat, String(req.query.s || ''))) return res.status(400).send('bad link');
      const u = db.prepare('SELECT * FROM users WHERE id=?').get(uid); if (!u) return res.status(404).send('no user');
      const o = prefs(u); o[cat] = 0; delete o.account;
      db.prepare('UPDATE users SET notify=? WHERE id=?').run(JSON.stringify(o), uid);
      if (req.body && req.body['List-Unsubscribe'] === 'One-Click') return res.json({ ok: true });   // one-click from the mail client (RFC 8058)
      unsubPage(req, res, true);
    });

    app.get('/admin/mail', requireAdmin, (req, res) => {
      const lang = req.query.l === 'en' ? 'en' : 'ru', names = { verify: 'Подтверждение почты', welcome: 'Приветствие после подтверждения', reset: 'Сброс пароля', passwordChanged: 'Пароль изменён', extLinked: 'Расширение подключено', requestCreated: 'Заявка принята', requestUpdate: 'Ответ по заявке', procenkaReady: 'Проценка готова (от 50 позиций)', limitLow: 'Заканчивается лимит', trialNotice: 'Пробный период: за 3 дня и в день окончания', priceAlert: 'Цены изменились (мониторинг)', leadThanks: 'Спасибо за заявку с сайта', news: 'Рассылка новостей (пример)' };
      const sent = db.prepare('SELECT kind, count(*) n, sum(ok) ok FROM mail_log GROUP BY kind').all(), sn = Object.fromEntries(sent.map(r => [r.kind, r]));
      res.send(layout('Письма', (req.query.ok ? `<div class=card><p class=ok style=margin:0>Тестовое письмо отправлено на ${esc(req.user.email)}.</p></div>` : '') + `<div class=card><h2>Все письма сайта</h2><p class=muted>Так их видят клиенты. Язык: <a href=/admin/mail?l=ru>${lang === 'ru' ? '<b>русский</b>' : 'русский'}</a> · <a href=/admin/mail?l=en>${lang === 'en' ? '<b>английский</b>' : 'английский'}</a>. Отправка: noreply@alparta.ru через Unisender Go, ответы приходят на info@alparta.ru.</p></div>
      ${Object.keys(T).map(k => { const m = build(k, SAMPLE[k], lang, req.user.id); return `<div class=card><div style=display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center><div><h3 style=margin:0>${names[k] || k}</h3><div class=muted style=font-size:13px>Тема: ${esc(m.subject)} · ${CATS[m.cat].ru}${sn[k] ? ` · отправлено ${sn[k].n}, дошло до сервиса ${sn[k].ok}` : ''}</div></div><form method=post action=/admin/mail/test><input type=hidden name=k value=${k}><input type=hidden name=l value=${lang}><button class="btn sm ghost">Прислать себе</button></form></div>
      <iframe srcdoc="${esc(m.html)}" style="width:100%;height:560px;border:1px solid var(--line);border-radius:12px;margin-top:12px;background:#f2f5fb" loading=lazy></iframe></div>`; }).join('')}`, req.user, '/admin/mail'));
    });
    app.post('/admin/mail/test', requireAdmin, async (req, res) => {
      const k = T[req.body.k] ? req.body.k : 'welcome';
      await notify(req.user, k, SAMPLE[k], { lang: req.body.l === 'en' ? 'en' : 'ru', force: true });
      res.redirect('/admin/mail?ok=1&l=' + (req.body.l === 'en' ? 'en' : 'ru'));
    });
  }

  return { notify, build, prefs, unsubUrl, CATS, mount, SAMPLE, T };
};
