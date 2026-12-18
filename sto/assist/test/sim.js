'use strict';
// Assistant run without a server: temporary in-memory DB, demo shop from CRM, real LLMs. node sto/assist/test/sim.js "message1" "message2" ...
const path = require('path');
const Database = require('better-sqlite3');
const db = new Database(':memory:');
db.exec(`CREATE TABLE sto_core_tenants (id INTEGER PRIMARY KEY, name TEXT, city TEXT, phone TEXT, is_demo INTEGER DEFAULT 1, active INTEGER DEFAULT 1);
INSERT INTO sto_core_tenants VALUES (1,'СТО Демо','Город (демо)','+7 978 000-00-00',1,1);`);
const crm = require('../../crm'); crm.api.init(db); crm.api.seedDemo(1, {});
const migrate = require('../schema'); migrate(db);
const store = require('../store')(db);
const sent = [];
const ctx = { api: { crm: crm.api }, notify: async (t, m) => { sent.push(m); console.log('   [уведомление владельцу]', m); } };
const crm2 = Object.assign({}, crm.api, { settings: t => { const o = {}; for (const r of db.prepare('SELECT key,value FROM sto_crm_settings WHERE tenant_id=?').all(t)) o[r.key] = r.value; return o; } });
const engine = require('../engine')({ db, store, crm: crm2, ctx });
(async () => {
  const msgs = process.argv.slice(2); const ch = process.env.CH || 'widget'; const ext = process.env.EXT || 'simtest123456789012';
  for (const m of msgs) {
    const contact = m.startsWith('CONTACT:') ? { phone: m.slice(8), verified: true } : null;
    console.log('КЛИЕНТ:', m);
    const r = await engine.handle(1, { channel: ch, ext, display: 'Тест', text: contact ? '' : m, contact });
    console.log('АССИСТЕНТ:', r.replies.join(' | '), r.failed ? '[LLM FAIL]' : '', r.askContact ? '[просит контакт]' : '');
  }
  console.log('\nЗАЯВКИ:', JSON.stringify(store.listLeads(1).map(l => ({ id: l.id, src: l.source, st: l.status, name: l.name, phone: l.phone, car: l.car, vin: l.vin, problem: l.problem, esc: l.escalated, booking: l.booking_id })), null, 1));
  process.exit(0);
})();
