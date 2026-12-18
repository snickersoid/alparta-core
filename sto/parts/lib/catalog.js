// ALPARTA catalog: search, crosses, applicability. Same /parts/* API as the ALPARTA price comparison (procenka.js).
// Our own server, not an external site, no proxy. Results are cached in memory.
const { env, looksLikeNumber } = require('./util');
const cache = new Map();
const TTL = 10 * 60 * 1000;
async function get(path, params, ms = 6000) {
  const url = env('KB_PARTS_URL');
  if (!url) throw new Error('каталог ALPARTA не настроен (KB_PARTS_URL)');
  const qs = new URLSearchParams({ ...params, token: env('KB_PARTS_TOKEN') }).toString();
  const ck = path + '?' + qs;
  const c = cache.get(ck); if (c && Date.now() - c.t < TTL) return c.v;
  const r = await fetch(url + path + '?' + qs, { signal: AbortSignal.timeout(ms) });
  const v = await r.json();
  if (cache.size > 800) cache.clear();
  cache.set(ck, { t: Date.now(), v });
  return v;
}
const POP = ['LADA', 'ВАЗ', 'RENAULT', 'KIA', 'HYUNDAI', 'TOYOTA', 'VOLKSWAGEN', 'SKODA', 'FORD', 'CHEVROLET', 'OPEL', 'NISSAN', 'MAZDA', 'MITSUBISHI', 'HONDA', 'SUBARU', 'SUZUKI', 'DAEWOO', 'PEUGEOT', 'CITROEN', 'AUDI', 'SEAT', 'BMW', 'MERCEDES', 'VOLVO', 'LEXUS', 'FIAT', 'UAZ', 'GAZ', 'ГАЗ', 'УАЗ'];
const rank = m => { const u = String(m || '').toUpperCase(); const i = POP.findIndex(p => u.startsWith(p)); return i < 0 ? 99 : i; };
const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
const badName = s => /[¤ј«√‘¬]/.test(s || '');

// searchCatalog(q, {brand}) -> { q, mode, cards[], analogs[], applicability[] }
async function searchCatalog(q, { brand = '', analogsLimit = 60, applLimit = 60 } = {}) {
  q = clean(q); if (!q) return { q, mode: 'empty', cards: [], analogs: [], applicability: [] };
  const out = { q, mode: 'name', cards: [], analogs: [], applicability: [] };
  if (looksLikeNumber(q)) {
    try {
      const l = await get('/parts/lookup', { q, ...(brand ? { brand } : {}) });
      if (l && l.ok && l.items && l.items.length) {
        out.mode = 'number';
        out.cards = l.items.slice(0, 6).map(i => ({ brand: i.brand, number: i.number_fix || i.number, name: badName(i.name) ? '' : clean(i.name), country: i.country || '', attributes: i.attributes || {}, appl: i.appl || 0, crosses: i.crosses || 0, minPrice: i.market ? i.market.min : null, offers: i.market ? i.market.offers : null }));
        const main = out.cards[0];
        const [a, ap] = await Promise.all([
          get('/parts/analogs', { q: main.number, brand: main.brand, limit: analogsLimit }).catch(() => null),
          get('/parts/applicability', { q: main.number, brand: main.brand, limit: Math.max(applLimit, 500) }).catch(() => null)]);
        if (a && a.rows) out.analogs = a.rows.slice(0, analogsLimit).map(r => ({ brand: r.brand, number: r.number, name: badName(r.name) ? '' : clean(r.name).slice(0, 140), minPrice: r.min_price != null ? Number(r.min_price) : null, offers: r.offers != null ? Number(r.offers) : null }));
        if (ap && ap.rows) { const seen = new Set(); out.applicability = ap.rows.filter(r => { const k = r.make + '|' + r.model + '|' + r.engine; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => rank(a.make) - rank(b.make)).slice(0, applLimit).map(r => ({ make: r.make, model: r.model, engine: r.engine, years: r.years })); }
        return out;
      }
    } catch (e) { out.error = e.message; }
  }
  try {
    const s = await get('/parts/search', { q, limit: 30 });
    if (s && s.rows) out.cards = s.rows.slice(0, 30).map(r => ({ brand: r.brand, number: r.number_fix || r.number, name: badName(r.name) ? '' : clean(r.name).slice(0, 160), minPrice: r.min_price != null ? Number(r.min_price) : null }));
  } catch (e) { out.error = e.message; }
  return out;
}
// all analog numbers (normalized) for matching against the warehouse
async function analogNumbers(q, brand) {
  const r = await searchCatalog(q, { brand, analogsLimit: 200, applLimit: 1 });
  return { cards: r.cards, analogs: r.analogs, mode: r.mode };
}
module.exports = { searchCatalog, analogNumbers, get };
