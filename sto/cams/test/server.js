'use strict';
// CAMS test server: stub ctx, in-memory sqlite, own port. Does not touch the production app.  node test/server.js [port]
const express = require('express'), Database = require('better-sqlite3'), cams = require('..');
const port = +process.argv[2] || 3977;
const db = new Database(':memory:');
db.exec("CREATE TABLE sto_crm_posts(id INTEGER PRIMARY KEY, tenant_id INT, name TEXT, sort INT DEFAULT 0, active INT DEFAULT 1); INSERT INTO sto_crm_posts(tenant_id,name) VALUES(1,'Подъёмник 1'),(1,'Подъёмник 2'),(2,'Чужой пост');");
const app = express();
const requireSto = (req, res, next) => { const m = /role=(\w+)/.exec(req.headers.cookie || ''); const t = /ten=(\d+)/.exec(req.headers.cookie || ''); req.sto = { tenantId: t ? +t[1] : 1, userId: 1, role: m ? m[1] : 'owner' }; next(); };
const ctx = { db, requireSto, requireAdmin: (q, s, n) => n(), BASE_URL: 'http://127.0.0.1:' + port, sign: o => 'x', getTenant: id => ({ id, name: 'СТО Демо (тест)' }), shell: (req, o) => '<html>' + o.body, layout: (t, b) => b };
cams.mount(app, ctx);
console.log('seed', JSON.stringify(cams.api.seedDemo(1)));
app.listen(port, '127.0.0.1', () => console.log('cams test on', port));
