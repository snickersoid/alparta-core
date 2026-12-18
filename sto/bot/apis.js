'use strict';
// Access to the api of other modules (crm/parts/acc/core) per the SPEC.md contract.
// Lookup order: ctx.api[name] -> ctx.modules[name].api -> require('../<name>').api.
// If the module is absent: with STO_BOT_STUBS=1 (tests) - a demo stub; otherwise "module not connected" (the bot says so honestly).
// TODO(core): expecting core.api.redeemBotCode(code, tgId, {name}) -> {tenantId,userId,role,postId,name}|null - login by a cabinet code (not in SPEC, to be agreed with CORE).
// TODO(parts): optional parts.api.lowStock(t) -> [{article,brand,name,qty,min}] for the morning summary.
const { addDays } = require('./util');

const NAMES = ['crm', 'parts', 'acc', 'core'];

function resolve(ctx, name) {
  try { if (ctx && ctx.api && ctx.api[name]) return ctx.api[name]; } catch {}
  try { if (ctx && ctx.modules && ctx.modules[name] && ctx.modules[name].api) return ctx.modules[name].api; } catch {}
  try { const m = require('../' + name); if (m && m.api) return m.api; } catch {}
  return null;
}

function unavailable(name) {
  return new Proxy({}, { get: (_, fn) => fn === '__missing' ? true : async () => { const e = new Error('module ' + name + ' not connected'); e.code = 'NO_MODULE'; throw e; } });
}

function getApis(ctx, { stubs } = {}) {
  const useStubs = stubs || process.env.STO_BOT_STUBS === '1';
  const out = {};
  for (const n of NAMES) out[n] = useStubs ? makeStub(n) : (resolve(ctx, n) || unavailable(n));
  return out;
}

// ---------- demo stubs (fictional data, demo) ----------
const DEMO = { tenants: {}, };
function demoState(t) {
  if (DEMO.tenants[t]) return DEMO.tenants[t];
  const s = DEMO.tenants[t] = {
    posts: [{ id: 'p1', name: 'Пост 1' }, { id: 'p2', name: 'Пост 2 (подъёмник)' }, { id: 'p3', name: 'Пост 3 (диагностика)' }],
    bookings: [], seq: 100, ops: [],
    stock: [
      { article: 'W 712/75', brand: 'MANN-FILTER', name: 'Фильтр масляный (demo)', qty: 4, price: 520 },
      { article: 'HU 719/7 x', brand: 'MANN-FILTER', name: 'Фильтр масляный (demo)', qty: 0, price: 780 },
      { article: 'OC 90', brand: 'KNECHT', name: 'Фильтр масляный (demo)', qty: 7, price: 480 },
      { article: 'SCT SM 111', brand: 'SCT', name: 'Фильтр масляный (demo)', qty: 2, price: 450 },
      { article: 'GDB1330', brand: 'TRW', name: 'Колодки передние (demo)', qty: 1, price: 2900 },
    ],
    catalog: { 'W 712/75': [{ brand: 'KNECHT', article: 'OC 90', name: 'Фильтр масляный' }, { brand: 'SCT', article: 'SM 111', name: 'Фильтр масляный' }, { brand: 'BOSCH', article: 'F 026 407 022', name: 'Фильтр масляный' }] },
    settle: { receivable: [{ counterparty: 'ИП Петров (demo)', amount: 12400, since: '2026-11-30' }, { counterparty: 'Иван Смирнов (demo)', amount: 3500, since: '2026-12-02' }], payable: [{ counterparty: 'Поставщик АвтоЛидер (demo)', amount: 18900 }] },
  };
  // starting bookings (demo): tomorrow post 1 is busy
  const d = addDays(require('./util').nowParts().date, 1);
  s.bookings.push({ id: 1, date: d, time: '10:00', durationMin: 120, postId: 'p1', car: 'Kia Rio (demo)', service: 'Замена ГРМ', client: 'Сергей', phone: '+79780000001' });
  s.bookings.push({ id: 2, date: d, time: '09:00', durationMin: 60, postId: 'p2', car: 'Lada Vesta (demo)', service: 'ТО', client: 'Анна', phone: '+79780000002' });
  return s;
}
function makeStub(name) {
  const norm = x => String(x || '').toLowerCase().replace(/[^a-zа-я0-9]/g, '');
  if (name === 'crm') return {
    async listPosts(t) { return demoState(t).posts; },
    async listBookings(t, { date, postId } = {}) { return demoState(t).bookings.filter(b => (!date || b.date === date) && (!postId || b.postId === postId)); },
    async freeSlots(t, { date, durationMin }) {
      const s = demoState(t), out = [];
      for (const p of s.posts) for (let m = 9 * 60; m + durationMin <= 18 * 60; m += 30) {
        const busy = s.bookings.some(b => b.date === date && b.postId === p.id && (() => { const bf = +b.time.slice(0, 2) * 60 + +b.time.slice(3, 5); return m < bf + b.durationMin && bf < m + durationMin; })());
        if (!busy) out.push({ postId: p.id, postName: p.name, time: String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') });
      }
      return out;
    },
    async createBooking(t, b) { const s = demoState(t); const row = { id: ++s.seq, ...b }; s.bookings.push(row); return row; },
  };
  if (name === 'parts') return {
    async searchStock(t, q) { const n = norm(q); return demoState(t).stock.filter(x => norm(x.article).includes(n) || norm(x.brand + x.article).includes(n) || norm(x.name).includes(n)); },
    async searchCatalog(q) { const s = demoState('demo'); const n = norm(q); const k = Object.keys(s.catalog).find(a => norm(a) === n || n.includes(norm(a))); return k ? s.catalog[k] : []; },
    async addIncome(t, { supplier, items }) { const s = demoState(t); for (const it of items) { const ex = s.stock.find(x => norm(x.article) === norm(it.article) && (!it.brand || norm(x.brand) === norm(it.brand))); if (ex) { ex.qty += it.qty; if (it.price) ex.price = it.price; } else s.stock.push({ ...it }); } return { ok: true, count: items.length, supplier }; },
    async lowStock(t) { return demoState(t).stock.filter(x => x.qty <= 1).map(x => ({ ...x, min: 2 })); },
    async createSupplierOrder() { return { ok: true }; },
  };
  if (name === 'acc') return {
    async addOperation(t, op) { const s = demoState(t); s.ops.push(op); return { id: s.ops.length, ...op }; },
    async balance(t) { const s = demoState(t); const inc = s.ops.filter(o => o.type === 'income').reduce((a, o) => a + o.amount, 0), exp = s.ops.filter(o => o.type === 'expense').reduce((a, o) => a + o.amount, 0); return { income: inc, expense: exp, balance: inc - exp }; },
    async settlements(t) { return demoState(t).settle; },
    async createAct() { return { url: 'https://example.invalid/act.pdf' }; },
  };
  if (name === 'core') return {
    async getTenant(t) { return { id: t, name: 'СТО Демо (demo)' }; },
    async listStaff() { return []; },
    async findTenantByTelegram(tg) { return STUB_LINKS[String(tg)] || null; },
    async redeemBotCode(code, tg, { name } = {}) {
      const m = { '111111': { tenantId: 'demo', userId: 'u1', role: 'owner', name: 'Владелец (демо)' }, '222222': { tenantId: 'demo', userId: 'u2', role: 'master', postId: 'p2', name: 'Мастер Сергей' } }[String(code)];
      if (m) STUB_LINKS[String(tg)] = m; return m || null;
    },
  };
  return unavailable(name);
}
const STUB_LINKS = {};

module.exports = { getApis, demoState };
