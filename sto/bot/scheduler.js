'use strict';
// Morning summary to the owner and evening reminders to masters. Once a minute. Only to own staff (linked to the bot).
const U = require('./util');

function startScheduler({ brain, db, tg, log = console }) {
  const tick = async () => {
    const np = U.nowParts();
    const tenants = db.prepare('SELECT DISTINCT tenant_id FROM sto_bot_links').all();
    for (const { tenant_id: t } of tenants) {
      try {
        // morning summary to the owner/admins
        if (brain.getSet(t, 'summary', 'on') === 'on' && np.time >= brain.getSet(t, 'summary_time', '08:30') && brain.getSet(t, 'last_summary', '') !== np.date) {
          brain.setSet(t, 'last_summary', np.date);   // mark first: do not send twice on a send failure
          const text = await brain.summaryText(t, np.date);
          for (const r of db.prepare("SELECT tg_id FROM sto_bot_links WHERE tenant_id=? AND role IN ('owner','admin')").all(t)) await tg.send(r.tg_id, { text }).catch(e => log.error('[sto-bot] summary send', e.message));
        }
        // reminders to masters about tomorrow (off by default)
        if (brain.getSet(t, 'reminders', 'off') === 'on' && np.time >= '18:00' && brain.getSet(t, 'last_reminder', '') !== np.date) {
          brain.setSet(t, 'last_reminder', np.date);
          for (const l of db.prepare("SELECT * FROM sto_bot_links WHERE tenant_id=? AND role='master'").all(t)) {
            const text = await brain.reminderText(l, U.addDays(np.date, 1));
            if (text) await tg.send(l.tg_id, { text }).catch(e => log.error('[sto-bot] reminder send', e.message));
          }
        }
      } catch (e) { log.error('[sto-bot] scheduler', t, e.message); }
    }
  };
  const h = setInterval(() => { tick().catch(() => {}); }, 60000);
  return { stop: () => clearInterval(h), tick };
}
module.exports = { startScheduler };
