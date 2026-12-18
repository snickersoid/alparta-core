// Intake of investor requests from the private "ALPARTA Diagnostics" landing page.
// A request is stored in the database (diag_invest_leads) and sent ONLY to the operator in Telegram by the ALPARTA bot.
const express = require('express');
module.exports = (app, { db, tooMany, clientIp }) => {
  db.exec(`CREATE TABLE IF NOT EXISTS diag_invest_leads(id INTEGER PRIMARY KEY, ts TEXT DEFAULT CURRENT_TIMESTAMP, name TEXT, contact TEXT, amount TEXT, comment TEXT, ip TEXT, ua TEXT, tg_ok INTEGER DEFAULT 0)`);
  const ins = db.prepare('INSERT INTO diag_invest_leads(name,contact,amount,comment,ip,ua) VALUES(?,?,?,?,?,?)');
  const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  async function tg(text) {
    const tok = process.env.TG_BOT_TOKEN, chat = process.env.DIAG_INVEST_TG || '0';
    if (!tok) return false;
    try {
      const r = await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }), signal: AbortSignal.timeout(10000) });
      const j = await r.json().catch(() => ({})); return !!j.ok;
    } catch (e) { console.error('[diag-invest tg]', e.message); return false; }
  }
  app.post('/api/diag-invest', express.json({ limit: '20kb' }), async (req, res) => {
    const b = req.body || {};
    if (b.website) return res.json({ ok: true });
    const name = clip(b.name, 120), contact = clip(b.contact, 160);
    if (name.length < 2 || contact.length < 4) return res.status(422).json({ ok: false, error: 'fields' });
    if (tooMany('diaginv:' + clientIp(req), 5, 3600e3)) return res.status(429).json({ ok: false, error: 'rate' });
    const amount = clip(b.amount, 60), comment = clip(b.comment, 3000);
    const id = Number(ins.run(name, contact, amount, comment, clientIp(req), clip(req.headers['user-agent'], 200)).lastInsertRowid);
    const text = `💼 <b>ALPARTA Диагностика</b> · заявка инвестора №${id}\n\n<b>Имя:</b> ${esc(name)}\n<b>Контакт:</b> ${esc(contact)}\n<b>Сумма интереса:</b> ${esc(amount || 'не указана')}\n` + (comment ? `\n<b>Комментарий</b>\n${esc(comment)}\n` : '') + `\nСтраница: alparta.ru/p/73b3544e14e7/`;
    const ok = await tg(text);
    if (ok) db.prepare('UPDATE diag_invest_leads SET tg_ok=1 WHERE id=?').run(id);
    res.json({ ok: true });
  });
};
