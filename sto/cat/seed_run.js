// Running demo seeding for a tenant: node sto/cat/seed_run.js [tenantId]  (mounts modules on the working DB as at startup; safe to repeat)
'use strict';
const express = require('express');
const Database = require('better-sqlite3');
const db = new Database(process.env.STO_DB || './data/alparta.db'); db.pragma('busy_timeout = 15000');
const app = express(); const ctx = { db, base: '/sto', api: {}, modules: {}, notify: () => {}, requireAdmin: (q, s, n) => n(), requireSto: (q, s, n) => n(), shell: () => '' };
for (const m of ['crm', 'parts', 'acc', 'wo', 'cat']) { const mod = require('../' + m + '/index.js'); ctx.api[m] = mod.api || {}; mod.mount(app, ctx); ctx.api[m] = mod.api || ctx.api[m]; }
require('./demo').seed(ctx, +process.argv[2] || 1).then(r => { console.log(JSON.stringify(r)); process.exit(0); }).catch(e => { console.error(e); process.exit(1); });
