// Module loader for ALPARTA STO. A failure in one module does not bring down the app.
// Hook-up: a single line in server.js before the 404 handler. Disable a module: file sto/disabled.json {"crm":true}
// or the env variable STO_DISABLE=crm,bot. To roll back everything, remove the line from server.js and restart the app.
const fs = require('fs'), path = require('path');
const ORDER = ['core', 'crm', 'parts', 'acc', 'wo', 'cat', 'book', 'bot', 'assist', 'team', 'cams', 'landing', 'beta'];
module.exports = function stoLoader(app, host) {
  const dir = __dirname;
  if (!process.listenerCount('unhandledRejection')) process.on('unhandledRejection', e => console.error('[sto] unhandledRejection', e && e.stack || e));
  let disabled = {};
  try { disabled = JSON.parse(fs.readFileSync(path.join(dir, 'disabled.json'), 'utf8')); } catch { }
  String(process.env.STO_DISABLE || '').split(',').filter(Boolean).forEach(m => disabled[m.trim()] = true);
  const core = require('./core');
  const ctx = core.buildCtx(host);
  ctx.modules = {}; ctx.state.status = {};
  const rec = (m, ok, err) => { const o = { ok, error: err ? String(err.stack || err).split('\n')[0] : null }; ctx.state.status[m] = o; ctx.modules[m] = Object.assign(ctx.modules[m] || {}, o); (ok ? console.log : console.error)('[sto]', m, ok ? 'подключён' : 'НЕ подключён: ' + o.error); };
  // ---- module links: parts receipt -> supplier debt in acc; acc act -> stock write-off in parts ----
  const A = n => (ctx.api && ctx.api[n]) || null;
  const log = (...a) => console.error('[sto-link]', ...a);
  const hookJson = (req, res, fn) => { const j = res.json.bind(res); res.json = body => { try { if (res.statusCode < 400 && body && !body.error && body.ok !== false) fn(body); } catch (e) { log(e.message); } return j(body); }; };
  const writeOffParts = (t, parts, num) => { const p = A('parts'); if (!p || !p.writeOff) return; for (const x of parts || []) { if (!x || !(x.article || x.itemId) || !(+x.qty > 0)) continue; Promise.resolve().then(() => p.writeOff(t, { article: x.article, itemId: x.itemId, qty: +x.qty, refType: 'act', refId: String(num || '') })).catch(e => log('writeOff', x.article, e.message)); } };
  app.post('/sto/api/parts/income', (req, res, next) => { hookJson(req, res, () => { const a = A('acc'), t = req.sto && req.sto.tenantId, b = req.body || {}; if (a && a.onPartsIncome && t && Array.isArray(b.items)) a.onPartsIncome(t, { supplier: b.supplier, number: b.number, date: b.date, items: b.items, paid: b.paid }); }); next(); });
  // audit fix: receiving a supplier order into stock also creates a receipt and supplier debt in accounting (previously no posting was made, so stock and accounts 41/60 diverged)
  app.post('/sto/api/parts/orders/:id/receive', (req, res, next) => {
    let snap = null;
    try { const od = ctx.db.prepare('SELECT * FROM sto_parts_orders WHERE id=?').get(+req.params.id); if (od) snap = { t: od.tenant_id, order: od, items: ctx.db.prepare('SELECT * FROM sto_parts_order_items WHERE order_id=? AND received<qty').all(od.id) }; } catch (e) { log(e.message); }
    if (snap) hookJson(req, res, () => { const a = A('acc'); if (a && a.onPartsIncome && snap.items.length) a.onPartsIncome(snap.t, { supplier: snap.order.supplier_name || 'Поставщик', number: 'Заказ №' + snap.order.id, date: new Date().toISOString().slice(0, 10), items: snap.items.map(i => ({ article: i.article, brand: i.brand, name: i.name, qty: i.qty - i.received, price: i.price })), paid: 0 }); });
    next();
  });
  app.post('/sto/api/acc/acts', (req, res, next) => { hookJson(req, res, r => { const b = req.body || {}, t = req.sto && req.sto.tenantId; if (t && (b.kind || 'act') === 'act' && b.writeOff !== false && !b.partsWrittenOff) writeOffParts(t, b.parts, r.number); }); next(); });
  // CAMS link: on work-order status change — snapshots from the post cameras; on issue/cancel — revoke client links
  app.post('/sto/api/wo/orders/:id/status', (req, res, next) => { hookJson(req, res, () => { const c = A('cams'), w = A('wo'), t = req.sto && req.sto.tenantId; if (!c || !w || !t || !c.onStatusChange) return; const o = w.getOrder(t, +req.params.id); const ord = o && (o.order || o); if (!ord) return; Promise.resolve(c.onStatusChange(t, { workorderId: String(ord.number || ord.id), status: (req.body || {}).status || ord.status, postId: ord.postId || ord.post_id })).catch(e => log('cams', e.message)); }); next(); });
  for (const m of ORDER) {
    const file = path.join(dir, m, 'index.js');
    if (!fs.existsSync(file)) { if (m !== 'core') continue; }
    if (disabled[m]) { rec(m, false, 'отключён в disabled.json'); continue; }
    try {
      const mod = m === 'core' ? core : require(file);
      if (!mod || typeof mod.mount !== 'function') throw new Error('нет mount()');
      ctx.api = ctx.api || {}; ctx.api[m] = mod.api || {};
      ctx.modules[m] = { ok: false, api: mod.api || {} };
      mod.mount(app, ctx);
      ctx.api[m] = mod.api || ctx.api[m] || {};
      rec(m, true); ctx.modules[m].api = ctx.api[m];
    } catch (e) { rec(m, false, e); }
  }
  try {   // links for calls via api (bot etc.)
    const parts = A('parts'), acc = A('acc');
    if (parts && acc && parts.addIncome && acc.onPartsIncome && !parts.__linked) {
      const o = parts.addIncome; parts.__linked = true;
      parts.addIncome = async function (t, b) { const r = await o.apply(this, arguments); if (!/acc[\/]service/.test(new Error().stack)) { try { acc.onPartsIncome(t, { supplier: b.supplier, number: b.number, date: b.date, items: b.items, paid: b.paid }); } catch (e) { log(e.message); } } return r; };
    }
    if (acc && acc.createAct && !acc.__linked) { const o = acc.createAct; acc.__linked = true; acc.createAct = function (t, b) { const r = o.apply(this, arguments); if ((b.kind || 'act') === 'act' && b.writeOff !== false && !b.partsWrittenOff) writeOffParts(t, b.parts, r && r.number); return r; }; }
    if (parts && !parts.lowStock) parts.lowStock = t => ctx.db.prepare('SELECT article,brand,name,qty,min_qty AS min FROM sto_parts_items WHERE tenant_id=? AND archived=0 AND qty<=MAX(min_qty,0) AND min_qty>0 ORDER BY qty LIMIT 30').all(+t);
  } catch (e) { console.error('[sto] link', e.message); }
  try { ctx.afterMount(); } catch (e) { console.error('[sto] afterMount', e.message); }
  try { ctx.registerAdminFallbacks(); } catch (e) { console.error('[sto] fallbacks', e.message); }
  return ctx;
};
