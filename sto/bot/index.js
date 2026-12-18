'use strict';
// BOT module (ALPARTA for auto shops): shop management Telegram bot with voice input.
// Contract SPEC.md: module.exports = { name, mount(app, ctx), api }.
// Bot start: env STO_BOT_TOKEN (without a token the module mounts, but Telegram is not polled).
const migrate = require('./schema');
const { getApis } = require('./apis');
const { createBrain } = require('./brain');
const { createTg } = require('./tg');
const { startScheduler } = require('./scheduler');

let live = { tg: null, brain: null, sched: null };

function mount(app, ctx) {
  migrate(ctx.db);
  const apis = getApis(ctx);
  const brain = createBrain({ db: ctx.db, apis });
  live.brain = brain;
  const token = process.env.STO_BOT_TOKEN;
  if (token && !live.tg) {
    live.tg = createTg({ token, brain, db: ctx.db });
    live.sched = startScheduler({ brain, db: ctx.db, tg: live.tg });
    live.tg.start();
  } else if (!token) console.log('[sto-bot] STO_BOT_TOKEN не задан — бот не запущен (модуль смонтирован)');
  // status for admins (no secrets)
  if (app && ctx.requireAdmin) app.get('/sto/api/bot/status', ctx.requireAdmin, (req, res) => {
    const n = ctx.db.prepare('SELECT COUNT(*) c FROM sto_bot_links').get().c;
    res.json({ running: !!live.tg, tokenSet: !!token, linkedUsers: n });
  });
}

// api for other modules: send a message to the tenant's staff via the bot (text)
const api = {
  async notifyTenant(tenantId, text, roles = ['owner', 'admin']) {
    if (!live.tg || !live.brain) return 0;
    const rows = live.brain.db.prepare('SELECT tg_id,role FROM sto_bot_links WHERE tenant_id=?').all(String(tenantId)).filter(r => roles.includes(r.role));
    for (const r of rows) await live.tg.send(r.tg_id, { text: String(text) }).catch(() => {});
    return rows.length;
  },
};

module.exports = { name: 'bot', mount, api };
