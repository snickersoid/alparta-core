// Waits for a YooKassa test payment (payments.test=1), checks the records, makes a refund, checks refund.succeeded and reports the result to admins via the Telegram bot.
// Run: nohup node yk_testwatch.js > testwatch.log 2>&1 &   (runs up to 48 hours)
const Database = require('better-sqlite3'), { execFileSync } = require('child_process'), fs = require('fs');
const D = process.env.APP_DIR || __dirname;
const env = Object.fromEntries(fs.readFileSync(D + '/.env', 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const db = new Database(D + '/data/alparta.db', { readonly: true, timeout: 20000 });
const cli = (...a) => { try { return JSON.parse(execFileSync('node', [D + '/yk_cli.js', ...a], { encoding: 'utf8' })); } catch (e) { try { return JSON.parse(e.stdout); } catch { return { error: e.message }; } } };
const tg = async text => { for (const c of String(env.OWNER_TG_ID || '').split(',').map(x => x.trim()).filter(Boolean)) await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: c, text: '[Alparta] ' + text }) }).catch(() => {}); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);
(async () => {
  const end = Date.now() + 48 * 3600e3, done = new Set();
  while (Date.now() < end) {
    for (const p of db.prepare("SELECT id, yk_id FROM payments WHERE test=1 AND status IN ('pending','waiting_for_capture') AND created_at > datetime('now','-2 days')").all()) cli('sync', String(p.id));
    const row = db.prepare("SELECT * FROM payments WHERE test=1 AND status='succeeded' AND refunded=0").all().find(r => !done.has(r.id));
    if (row) {
      done.add(row.id);
      const cp = row.client_payment_id ? db.prepare('SELECT * FROM client_payments WHERE id=?').get(row.client_payment_id) : null;
      const ev = db.prepare("SELECT count(*) n FROM yk_events WHERE obj_id=? AND event='payment.succeeded' AND ok=1 AND ip<>'127.0.0.1'").get(row.yk_id).n;
      const check = `Тест ЮKassa №${row.id}: оплата ${row.amount} ₽ прошла (${row.method_title || row.method}), чек: ${row.receipt_status || '—'}, запись оплаты в учёте: ${cp ? 'есть' : 'НЕТ'}, вебхук payment.succeeded от ЮKassa: ${ev ? 'пришёл' : 'не приходил (статус взят сверкой)'}.`;
      log(check);
      const rf = cli('refund', String(row.id));
      log('refund', JSON.stringify(rf));
      let fin = null;
      for (let i = 0; i < 60 && !fin; i++) { await sleep(10000); fin = db.prepare("SELECT * FROM payment_refunds WHERE payment_id=? AND status='succeeded'").get(row.id); }
      const p2 = db.prepare('SELECT * FROM payments WHERE id=?').get(row.id), cp2 = cp ? db.prepare('SELECT status FROM client_payments WHERE id=?').get(cp.id) : null;
      const rev = db.prepare("SELECT count(*) n FROM yk_events WHERE event='refund.succeeded' AND ok=1 AND ip<>'127.0.0.1'").get().n;
      const msg = check + `\nВозврат: ${rf.error ? 'ОШИБКА ' + rf.error : (fin ? 'выполнен' : 'в обработке')}, статус платежа ${p2.status}, чек возврата: ${fin && fin.receipt_status || '—'}, учёт: ${cp2 ? cp2.status : '—'}, вебхук refund.succeeded: ${rev ? 'пришёл' : 'не приходил'}.`;
      log(msg); await tg(msg);
      return process.exit(0);
    }
    await sleep(30000);
  }
  log('48 часов прошло, оплаты теста не было');
})();
