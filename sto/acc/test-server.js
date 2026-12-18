// Module test server (stub ctx, own DB, free port). Does not touch the production app.
// node test-server.js [port]  - DB sto/acc/out/test.db
'use strict';
const express = require('express');
const Database = require('better-sqlite3');
const path = require('path'); const fs = require('fs');
const dbFile = path.join(__dirname, 'out', 'test.db');
if (process.env.FRESH && fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
const db = new Database(dbFile);
const app = express();
const ctx = {
  db, base: '/sto',
  requireAdmin: (q, s, n) => n(),
  requireSto: (q, s, n) => { q.sto = { tenantId: 1, userId: 1, role: q.headers['x-role'] || 'owner' }; n(); },
  notify: () => {}
};
const acc = require('./index.js'); acc.mount(app, ctx);
const port = +process.argv[2] || 3987;
app.listen(port, '127.0.0.1', () => console.log('acc test on', port));
