'use strict';
// Test server: stub ctx, separate in-memory/file sqlite, free port. Does not touch the production app.
// node test/server.js [port]   ?as=owner|master via query parameter (stub requireSto)
const path = require('path');
const express = require(process.env.ALPARTA_NM ? path.join(process.env.ALPARTA_NM, 'express') : 'express');
const Database = require(process.env.ALPARTA_NM ? path.join(process.env.ALPARTA_NM, 'better-sqlite3') : 'better-sqlite3');
const crm = require('..');
const port = +process.argv[2] || 3951;
const db = new Database(process.env.CRM_TEST_DB || ':memory:');
const app = express();
// stub: the role is taken from the crmrole cookie (owner|master:<userId>), account #1
const requireSto = (req, res, next) => {
  const c = /crmrole=([^;]+)/.exec(req.headers.cookie || ''); const role = c ? decodeURIComponent(c[1]) : 'owner';
  req.sto = role.startsWith('master') ? { tenantId: 1, userId: +role.split(':')[1] || 501, role: 'master' } : { tenantId: 1, userId: 1, role };
  next();
};
const ctx = { db, base: '/sto', requireSto, requireAdmin: (q, s, n) => n(), notify() {} };
crm.mount(app, ctx);
console.log('seed', JSON.stringify(crm.api.seedDemo(1, { masterUserIds: [null, 501, null, null, null] })));
app.listen(port, '127.0.0.1', () => console.log('crm test on', port));
