'use strict';
// Invoice lifecycle tests: pure modules and in-memory fakes only, no gateway calls and no real money.
const test = require('node:test'), assert = require('node:assert');
const provider = require('../pay_provider'), WH = require('../pay_webhook'), PST = require('../pay_status');
const GUARD = require('../pay_guard'), RCP = require('../pay_receipt');

const fakeDb = (rows, onSql) => ({ prepare: sql => ({ get: (...a) => { if (onSql) onSql(sql, a); return rows(sql, a); } }) });

test('provider registry returns a complete adapter and rejects broken ones', () => {
  const yk = provider.get('yookassa');
  for (const k of provider.REQUIRED) assert.equal(typeof yk[k], 'function', k);
  assert.throws(() => provider.get('nope'), /unknown payment provider/);
  provider.register('broken', () => ({ createPayment() {} }));
  assert.throws(() => provider.get('broken'), /lacks/);
});

test('webhook check: source IP and shape of the notification', () => {
  const body = { event: 'payment.succeeded', object: { id: '2f1a7b3c-000f-5000-9000-1abc2d3e4f50' } };
  const allow = ip => ip === '185.71.76.1';
  assert.equal(WH.check({ body, ip: '1.2.3.4', local: false, ipCheck: true, ipAllowed: allow }).status, 403);
  assert.equal(WH.check({ body, ip: '185.71.76.1', local: false, ipCheck: true, ipAllowed: allow }).ok, true);
  assert.equal(WH.check({ body, ip: '1.2.3.4', local: true, ipCheck: true, ipAllowed: allow }).ok, true);
  assert.equal(WH.check({ body, ip: '1.2.3.4', local: false, ipCheck: false, ipAllowed: allow }).ok, true);
  assert.equal(WH.check({ body: { event: 'payment.succeeded', object: { id: 'x' } }, ip: '', local: true, ipCheck: true, ipAllowed: allow }).status, 400);
  assert.equal(WH.check({ body: { event: 'other.event', object: { id: body.object.id } }, ip: '', local: true, ipCheck: true, ipAllowed: allow }).status, 400);
  assert.equal(WH.check({ body: null, ip: '', local: true, ipCheck: true, ipAllowed: allow }).status, 400);
});

test('webhook replay filter is off by default and only skips settled events', () => {
  let seen = null;
  const db = fakeDb(() => ({ 1: 1 }), (sql, a) => { seen = a; });
  assert.equal(WH.isReplay(db, 'payment.succeeded', 'abc12345', {}), false);
  assert.equal(seen, null);
  assert.equal(WH.isReplay(db, 'payment.succeeded', 'abc12345', { YK_WEBHOOK_DEDUP: '1', YK_WEBHOOK_DEDUP_SEC: '120' }), true);
  assert.deepEqual(seen.slice(0, 2), ['payment.succeeded', 'abc12345']);
  assert.equal(seen[seen.length - 1], '-120 seconds');
  assert.equal(WH.isReplay(fakeDb(() => undefined), 'refund.succeeded', 'abc12345', { YK_WEBHOOK_DEDUP: '1' }), false);
  assert.equal(WH.isReplay({ prepare() { throw new Error('db down'); } }, 'a.b', 'abc12345', { YK_WEBHOOK_DEDUP: '1' }), false);
});

test('unified statuses cover payments and invoices', () => {
  assert.equal(PST.unify('succeeded'), 'paid');
  assert.equal(PST.unify('waiting_for_capture'), 'pending');
  assert.equal(PST.unify('error'), 'failed');
  assert.equal(PST.unify('issued', 'invoices'), 'pending');
  assert.equal(PST.unify('cancelled', 'invoices'), 'canceled');
  assert.equal(PST.unify('weird'), null);
  assert.equal(PST.unify('constructor'), null);
  assert.equal(PST.isFinal('succeeded'), true);
  assert.equal(PST.isFinal('error'), false);
  assert.equal(PST.isFinal('pending'), false);
});

test('invoice lifecycle: allowed and forbidden moves', () => {
  const path = ['created', 'pending', 'paid', 'refunded'];
  for (let i = 0; i + 1 < path.length; i++) assert.equal(PST.canMove(path[i], path[i + 1]), true, path[i]);
  assert.equal(PST.canMove('refunded', 'paid'), false);
  assert.equal(PST.canMove('canceled', 'paid'), false);
  assert.equal(PST.canMove('pending', 'refunded'), false);
  assert.equal(PST.canMove('paid', 'paid'), true);
  assert.equal(PST.canMove('nope', 'paid'), false);
});

test('credit guard: no second ledger row on retry', () => {
  const ledger = [];
  const partners = { recordPayment: (args) => { const r = { id: ledger.length + 1, ...args }; ledger.push(r); return r; } };
  const db = fakeDb((sql, a) => ledger.find(r => r.user_id === a[0] && String(r.note).includes(a[1].replace(/%/g, ''))));
  const row = { user_id: 7, yk_id: '2f1a7b3c-000f-5000-9000-1abc2d3e4f50' };
  const args = { user_id: 7, amount: 100, note: 'gateway ' + row.yk_id };
  const run = enabled => GUARD.recordOnce({ db, partners, row, args, by: 'test', enabled });
  assert.equal(run(true).dup, undefined);
  assert.deepEqual(run(true), { id: 1, dup: true });
  assert.equal(ledger.length, 1);
  run(false);   // flag off: legacy behaviour, a plain pass-through
  assert.equal(ledger.length, 2);
  assert.equal(GUARD.findRecorded(db, { user_id: 7 }), null);
});

test('receipt view masks the contact and reads stored items', () => {
  assert.equal(RCP.maskContact('client@example.com'), 'c***@example.com');
  assert.equal(RCP.maskContact('+7 (900) 123-45-67'), '***4567');
  assert.equal(RCP.maskContact(''), '');
  const row = { id: 5, uid: 'u-1', amount: 990, refunded: 0, status: 'succeeded', user_id: 3, paid_at: '2026-12-01 10:00:00', method_title: 'SBP',
    receipt_json: JSON.stringify({ customer: { email: 'client@example.com' }, items: [{ description: 'Service', quantity: '1.00', amount: { value: '990.00', currency: 'RUB' } }] }) };
  const v = RCP.view(row);
  assert.equal(v.customer, 'c***@example.com');
  assert.deepEqual(v.items, [{ name: 'Service', qty: 1, sum: 990 }]);
  assert.equal(RCP.view({ id: 1, amount: 1, receipt_json: '{bad' }).items.length, 0);
  assert.equal(RCP.canView(row, { id: 3 }, false), true);
  assert.equal(RCP.canView(row, { id: 4 }, false), false);
  assert.equal(RCP.canView(row, { id: 4 }, true), true);
  assert.equal(RCP.canView({ ...row, status: 'pending' }, { id: 3 }, false), false);
});
