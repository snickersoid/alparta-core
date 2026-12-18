// Test server for the parts module: express + stub ctx (DB /tmp/sto_parts_test.db). Does not touch the production app.
const express = require('express'), Database = require('better-sqlite3');
const mod = require('../index.js');
const db = new Database(process.env.TEST_DB || '/tmp/sto_parts_test.db');
const app = express();
const sto = (req, res, next) => { req.sto = { tenantId: 1, userId: 7, role: req.query.role || (req.headers.cookie || '').includes('role=master') ? 'master' : 'owner' }; next(); };
const notes = [];
mod.mount(app, { db, base: '/sto', requireAdmin: (q, r, n) => n(), requireSto: sto, notify: (t, text) => { notes.push(text); console.log('[notify]', t, text); }, getTenant: async () => ({ name: 'Демо-СТО (демо)' }) });
app.get('/_notes', (q, r) => r.json(notes));
app.get('/_seed', async (q, r) => r.json(await mod.api.seedDemo(1, { force: true })));
app.listen(+process.env.PORT || 3571, '127.0.0.1', () => console.log('parts test on', process.env.PORT || 3571));
