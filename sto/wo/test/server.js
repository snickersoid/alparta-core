'use strict';
// wo test server: stub ctx, DB is a copy of the schema in memory/file, real crm+acc+wo modules. Does not touch production.
// node test/server.js [port]   WO_TEST_DB=file (memory by default). Role: cookie worole=owner|master:<userId>
const NM = process.env.ALPARTA_NM || require('path').join(__dirname, '../../node_modules');
const express = require(NM + '/express'), Database = require(NM + '/better-sqlite3');
const wo = require('..'), crm = require('../../crm'), acc = require('../../acc'), parts = require('../../parts');
const port = +process.argv[2] || 3961;
const db = new Database(process.env.WO_TEST_DB || ':memory:');
const app = express();
const requireSto = (req, res, next) => {
  const c = /worole=([^;]+)/.exec(req.headers.cookie || ''); const role = c ? decodeURIComponent(c[1]) : 'owner';
  req.sto = role.startsWith('master') ? { tenantId: 1, userId: +role.split(':')[1] || 501, role: 'master', name: 'Механик' } : { tenantId: 1, userId: 1, role, name: 'Владелец' }; next();
};
const ctx = { db, base: '/sto', requireSto, requireAdmin: (q, s, n) => n(), notify() { }, api: {}, modules: {} };
crm.mount(app, ctx); ctx.api.crm = crm.api;
acc.mount(app, ctx); ctx.api.acc = acc.api;
parts.mount(app, ctx); ctx.api.parts = parts.api;
try { console.log('parts demo', JSON.stringify(parts.api.seedDemo(1)).slice(0, 100)); } catch (e) { console.log('parts demo err', e.message); }
wo.mount(app, ctx); ctx.api.wo = wo.api;
if (!process.env.NO_DEMO) {
  console.log('crm demo', JSON.stringify(crm.api.seedDemo(1, { masterUserIds: [null, 501, null, null, null] })).slice(0, 120));
  console.log('wo demo', JSON.stringify(wo.api.seedDemo(1)).slice(0, 200));
}
app.listen(port, '127.0.0.1', () => console.log('wo test on', port));
module.exports = { app, db, ctx };
