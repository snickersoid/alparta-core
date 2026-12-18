'use strict';
// Telegram and MAX API mock: transport check without real tokens. node test/mock.js
const http = require('http'), fs = require('fs');
process.env.STO_TG_API = 'http://127.0.0.1:18931'; process.env.STO_MAX_API = 'http://127.0.0.1:18931/max'; process.env.STO_SECRETS_DIR = '/tmp/stomock-sec';
fs.mkdirSync('/tmp/stomock-sec', { recursive: true }); fs.writeFileSync('/tmp/stomock-sec/sto-assist-tg-1.token', 'MOCKTOKEN:aaaaaaaaaaaaaaaaaaaaaaaa'); fs.writeFileSync('/tmp/stomock-sec/sto-assist-max-1.token', 'mockmaxtokenaaaaaaaaaaaaaaaa');
const out = []; let tgq = [{ update_id: 1, message: { message_id: 1, chat: { id: 555, type: 'private' }, from: { id: 555, first_name: 'Пётр' }, text: 'Сколько стоит сход-развал?' } }], mxq = [{ update_type: 'message_created', message: { sender: { user_id: 777, name: 'Анна' }, body: { text: 'Здравствуйте, нужна диагностика ходовой' } } }];
http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => {
  const u = req.url; res.setHeader('content-type', 'application/json');
  if (u.includes('/getMe')) return res.end(JSON.stringify({ ok: true, result: { username: 'mock_bot' } }));
  if (u.includes('/getUpdates')) { const x = tgq; tgq = []; return setTimeout(() => res.end(JSON.stringify({ ok: true, result: x })), x.length ? 0 : 3000); }
  if (u.includes('/sendMessage')) { out.push(['tg', JSON.parse(b).text]); return res.end(JSON.stringify({ ok: true, result: {} })); }
  if (u.includes('/deleteWebhook') || u.includes('/sendChatAction')) return res.end('{"ok":true,"result":true}');
  if (u === "/max/me") return res.end(JSON.stringify({ name: 'mockmax' }));
  if (u.startsWith('/max/updates')) { const x = mxq; mxq = []; return setTimeout(() => res.end(JSON.stringify({ updates: x, marker: 5 })), x.length ? 0 : 3000); }
  if (u.startsWith('/max/messages')) { out.push(['max', JSON.parse(b).text]); return res.end('{}'); }
  res.end('{}'); }); }).listen(18931, async () => {
  const Database = require('better-sqlite3'); const db = new Database(':memory:');
  db.exec(`CREATE TABLE sto_core_tenants (id INTEGER PRIMARY KEY, name TEXT, city TEXT, phone TEXT, is_demo INTEGER DEFAULT 1, active INTEGER DEFAULT 1); INSERT INTO sto_core_tenants VALUES (1,'СТО Демо','Город (демо)','+7 978 000-00-00',1,1);`);
  const crm = require('../../crm'); crm.api.init(db); crm.api.seedDemo(1, {}); require('../schema')(db);
  const store = require('../store')(db); const crm2 = Object.assign({}, crm.api, { settings: t => { const o = {}; for (const r of db.prepare('SELECT key,value FROM sto_crm_settings WHERE tenant_id=?').all(t)) o[r.key] = r.value; return o; } });
  const engine = require('../engine')({ db, store, crm: crm2, ctx: { api: { crm: crm.api }, notify: async () => { } } });
  const ch = require('../channels').createChannels({ db, store, engine, dataDir: '/tmp/stomock-files', tenantName: () => 'СТО Демо' });
  ch.startAll([1]); await new Promise(r => setTimeout(r, 40000));
  console.log(JSON.stringify(out, null, 1)); console.log(JSON.stringify(store.listLeads(1).map(l => [l.id, l.source, l.name, l.problem, l.status]))); process.exit(0); });
