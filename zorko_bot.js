// Zorko Telegram bot: links the Zorko browser extension to a Telegram chat and greets the user.
// Linking: the extension obtains a one-time code (/api/cs/v1/tg/code), opens t.me/<bot>?start=<code>, and the bot binds
// the install id to the chat. Notifications themselves are sent by the site (cenoskop_api.js) on the extension's request. Shared DB: data/cenoskop.db.
const fs = require('fs'), path = require('path');
const Database = require('better-sqlite3');
const env = Object.fromEntries(fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
const TOKEN = env.ZORKO_BOT_TOKEN; if (!TOKEN) { console.error('нет ZORKO_BOT_TOKEN в .env'); process.exit(1); }
const API = 'https://api.telegram.org/bot' + TOKEN + '/';
const db = new Database(path.join(__dirname, 'data', 'cenoskop.db'));
db.pragma('journal_mode = WAL');
db.exec(`CREATE TABLE IF NOT EXISTS tg_links (install TEXT PRIMARY KEY, chat_id INTEGER, name TEXT, linked_at TEXT DEFAULT (datetime('now')), sent INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS tg_codes (code TEXT PRIMARY KEY, install TEXT, exp INTEGER);
  CREATE TABLE IF NOT EXISTS tg_users (chat_id INTEGER PRIMARY KEY, name TEXT, username TEXT, first_at TEXT DEFAULT (datetime('now')), last_at TEXT);`);

const call = async (m, body) => { const r = await fetch(API + m, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(65000) }); return r.json(); };
const say = (chat_id, text, extra) => call('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true, ...(extra || {}) }).catch(() => {});

const HELLO = `<b>Zorko — зоркий помощник покупателя и продавца</b>

Я присылаю уведомления из браузерного расширения Zorko:
• цена на товар, за которым вы следите, снизилась;
• подешевело после того, как вы купили, — можно вернуть и купить дешевле;
• появился нужный размер;
• конкурент изменил цену или у него кончился товар.

<b>Как подключить:</b> в окне расширения Zorko откройте «Настройки» → «Подключить Telegram». Откроется этот чат — нажмите «Start», и браузер будет привязан.

/status — что подключено
/stop — отключить уведомления`;

async function onMessage(m) {
  const chat = m.chat && m.chat.id; if (!chat || m.chat.type !== 'private') return;
  const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(' ').slice(0, 80);
  db.prepare("INSERT INTO tg_users (chat_id, name, username, last_at) VALUES (?,?,?,datetime('now')) ON CONFLICT(chat_id) DO UPDATE SET name=excluded.name, username=excluded.username, last_at=excluded.last_at").run(chat, name, m.from.username || null);
  const t = String(m.text || '').trim();
  const start = t.match(/^\/start(?:\s+([A-Za-z0-9_-]{8,64}))?$/);
  if (start && start[1]) {
    const c = db.prepare('SELECT * FROM tg_codes WHERE code=?').get(start[1]);
    if (!c || c.exp < Date.now()) return say(chat, 'Ссылка устарела. Откройте в расширении Zorko «Настройки» → «Подключить Telegram» ещё раз.');
    db.prepare('DELETE FROM tg_codes WHERE code=?').run(c.code);
    db.prepare("INSERT INTO tg_links (install, chat_id, name) VALUES (?,?,?) ON CONFLICT(install) DO UPDATE SET chat_id=excluded.chat_id, name=excluded.name, linked_at=datetime('now')").run(c.install, chat, name || m.from.username || '');
    return say(chat, '✅ <b>Готово, браузер подключён.</b>\n\nТеперь уведомления Zorko будут приходить сюда. В окне расширения можно нажать «Прислать проверку».\n\n/stop — отключить');
  }
  if (start || t === '/help') return say(chat, HELLO);
  if (t === '/status') {
    const n = db.prepare('SELECT count(*) n, sum(sent) s FROM tg_links WHERE chat_id=?').get(chat);
    return say(chat, n.n ? `Подключено браузеров: <b>${n.n}</b>. Уведомлений отправлено: ${n.s || 0}.` : 'Пока ни один браузер не подключён. В расширении Zorko: «Настройки» → «Подключить Telegram».');
  }
  if (t === '/stop') {
    const r = db.prepare('DELETE FROM tg_links WHERE chat_id=?').run(chat);
    return say(chat, r.changes ? 'Уведомления отключены. Подключить снова можно в настройках расширения.' : 'Подключённых браузеров нет.');
  }
  return say(chat, 'Я только присылаю уведомления из расширения Zorko. Команды: /status, /stop, /help.');
}

async function setup() {
  await call('setMyCommands', { commands: [{ command: 'start', description: 'Что умеет бот' }, { command: 'status', description: 'Что подключено' }, { command: 'stop', description: 'Отключить уведомления' }] }).catch(() => {});
  await call('setMyShortDescription', { short_description: 'Уведомления из расширения Zorko: снижение цены, нужный размер, изменения у конкурентов.' }).catch(() => {});
  await call('setMyDescription', { description: 'Zorko — браузерное расширение для покупателей и продавцов маркетплейсов: история цены и честная скидка, где тот же товар дешевле, разбор отзывов, аналитика для продавцов. Этот бот присылает его уведомления.' }).catch(() => {});
}

(async () => {
  await setup(); let off = 0;
  console.log('zorko-bot запущен');
  for (;;) {
    try {
      const r = await call('getUpdates', { offset: off, timeout: 50, allowed_updates: ['message'] });
      for (const u of r.result || []) { off = u.update_id + 1; if (u.message) await onMessage(u.message).catch(e => console.error('сообщение', e.message)); }
      db.prepare('DELETE FROM tg_codes WHERE exp < ?').run(Date.now() - 3600e3);
      // privacy policy: data of installs silent for 12 months is deleted (once a day)
      if (Date.now() - (globalThis.__clean || 0) > 864e5) { globalThis.__clean = Date.now();
        const old = db.prepare("SELECT id FROM installs WHERE coalesce(last_at, created_at) < datetime('now', '-365 days')").all();
        for (const o of old) { db.prepare('DELETE FROM events WHERE install=?').run(o.id); db.prepare('DELETE FROM tg_links WHERE install=?').run(o.id); db.prepare('DELETE FROM installs WHERE id=?').run(o.id); }
        if (old.length) console.log('удалены молчащие установки:', old.length); }
    } catch (e) { console.error('getUpdates', e.message); await new Promise(z => setTimeout(z, 5000)); }
  }
})();
