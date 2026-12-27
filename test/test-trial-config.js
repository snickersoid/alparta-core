// Trial length rules: node --test test/test-trial-config.js   (run from the project root)
// Covers: unified length, grandfathering of older trials, the rollback switch, reminder lead time, expiry and extension.
const test = require('node:test'), assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const CFG = require('../trial_config');
const DAY = 864e5;

test('new trials use the unified length', () => {
  for (const p of ['consultant', 'data', 'catalog']) assert.equal(CFG.daysFor(p), 3);
  assert.equal(CFG.daysFor('consultant', CFG.FROM + 1), 3);
});

test('trials started before the cut-off keep their legacy length', () => {
  assert.equal(CFG.daysFor('consultant', CFG.FROM - 1), 3);
  assert.equal(CFG.daysFor('data', CFG.FROM - 1), 3);
  assert.equal(CFG.daysFor('catalog', CFG.FROM - 1), 7);
});

test('TRIAL_UNIFIED=0 restores legacy lengths and TRIAL_DAYS overrides the length', () => {
  const run = env => spawnSync(process.execPath, ['-e', "const c=require('./trial_config');console.log(c.daysFor('consultant'),c.daysFor('catalog'))"],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, ...env }, encoding: 'utf8' }).stdout.trim();
  assert.equal(run({ TRIAL_UNIFIED: '0' }), '3 7');
  assert.equal(run({ TRIAL_DAYS: '21' }), '21 21');
});

test('reminder lead is one day for every trial', () => {
  assert.equal(CFG.soonLeadDays(new Date(CFG.FROM + 3 * DAY).toISOString()), 1);
  assert.equal(CFG.soonLeadDays('garbage'), 1);
});

test('a 3-day trial is reminded on its last day only', () => {
  const start = CFG.FROM + 1000, until = new Date(start + 3 * DAY).toISOString();
  const lead = CFG.soonLeadDays(until), left = d => Math.ceil((start + 3 * DAY - (start + d * DAY)) / DAY);
  const days = [];
  for (let d = 0; d < 3; d++) if (left(d) > 0 && left(d) <= lead) days.push(d);
  assert.deepEqual(days, [2]);
});

test('expiry is based on the end date only', () => {
  const now = Date.now();
  assert.equal(CFG.isExpired(new Date(now - 1).toISOString(), now), true);
  assert.equal(CFG.isExpired(new Date(now + DAY).toISOString(), now), false);
});

test('extension counts from the later of today and the current end and never shortens', () => {
  const now = Date.parse('2027-01-10T12:00:00Z');
  const future = '2027-01-15T12:00:00Z', past = '2027-01-01T12:00:00Z';
  assert.equal(CFG.extendedUntil(future, 7, now), '2027-01-22T12:00:00.000Z');
  assert.equal(CFG.extendedUntil(past, 7, now), '2027-01-17T12:00:00.000Z');
  assert.equal(CFG.extendedUntil(null, 14, now), '2027-01-24T12:00:00.000Z');
  assert.ok(new Date(CFG.extendedUntil(future, 1, now)) > new Date(future));
});
