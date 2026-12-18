#!/usr/bin/env node
// Service commands for ALPARTA online payments (YooKassa), run on the application server:
//   node yk_cli.js test [amount] [admin-email]   - test payment (default 10 RUB, default e-mail owner@example.com), prints the payment link
//   node yk_cli.js refund <YooKassa id or payment no.> [amount]   - refund (full if no amount)
//   node yk_cli.js sync <YooKassa id or no.>   - re-request the status and show the record
// Talks to the running site (127.0.0.1:PORT, /api/yookassa/internal); does not read the YooKassa key itself.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const SECRET = fs.readFileSync(path.join(__dirname, 'data', 'secret.key'), 'utf8');
const [cmd, a1, a2] = process.argv.slice(2);
const body = cmd === 'test' ? { action: 'test', amount: Number(a1) || 10, email: a2 || 'owner@example.com' }
  : cmd === 'refund' ? { action: 'refund', id: a1, amount: a2 ? Number(a2) : undefined }
  : cmd === 'sync' ? { action: 'sync', id: a1 } : null;
if (!body || (cmd !== 'test' && !a1)) { console.log('node yk_cli.js test [сумма] [почта] | refund <id> [сумма] | sync <id>'); process.exit(1); }
fetch('http://127.0.0.1:' + (process.env.PORT || 3255) + '/api/yookassa/internal', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-yk-internal': crypto.createHmac('sha256', SECRET).update('yk-internal').digest('hex') }, body: JSON.stringify(body),
}).then(r => r.json()).then(d => { console.log(JSON.stringify(d, null, 2)); process.exit(d.error ? 2 : 0); }).catch(e => { console.error(e.message); process.exit(3); });
