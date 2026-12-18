// Client for a supplier shop HTTP API (brand search, article search, instant orders); egress goes only through a configured local proxy gateway (STO_PARTS_EGRESS).
// Egress only through the configured local proxy gateway; no other proxy pool is ever used.
const { env } = require('./util');
let undici; try { undici = require('undici'); } catch {}
const EGRESS = () => env('STO_PARTS_EGRESS') || env('ABCP_EGRESS') || '';
const ALLOWED_EGRESS = new RegExp(env('STO_PARTS_ALLOWED_EGRESS_RE') || '^http://127\\.0\\.0\\.1:\\d+$');
function hostUrl(h) { h = String(h || '').trim().replace(/\/$/, ''); if (!h) throw new Error('не указан хост ABCP'); if (!/^https?:/.test(h)) h = 'https://' + h; return h; }
async function call(method, host, path, params, body) {
  const eg = EGRESS();
  if (!eg || (!ALLOWED_EGRESS.test(eg) && process.env.STO_PARTS_ALLOW_ANY_EGRESS !== '1')) throw new Error('выход к поставщикам разрешён только через настроенный локальный шлюз (STO_PARTS_EGRESS)');
  if (!undici) throw new Error('нет модуля undici');
  const u = new URL(hostUrl(host) + '/' + path.replace(/^\//, ''));
  if (params) for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, v);
  const opts = { method, signal: AbortSignal.timeout(25000), dispatcher: new undici.ProxyAgent({ uri: eg, headersTimeout: 25000, bodyTimeout: 25000 }), headers: {} };
  if (body) { opts.body = new URLSearchParams(body).toString(); opts.headers['content-type'] = 'application/x-www-form-urlencoded'; }
  const r = await undici.fetch(u, opts);
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { throw new Error('ABCP ответил не JSON (' + r.status + ')'); }
  if (j && j.errorCode) throw new Error('ABCP: ' + (j.errorMessage || j.errorCode));
  return j;
}
const arr = j => Array.isArray(j) ? j : j && typeof j === 'object' ? Object.values(j) : [];

// offers by part number: brands first, then prices per brand (up to 3 brands - to protect API rate limits)
async function search(s, number, brand) {
  const cred = { userlogin: s.login, userpsw: s.psw };
  let brands = brand ? [{ brand }] : arr(await call('GET', s.host, 'search/brands', { ...cred, number })).filter(b => b && b.brand);
  brands = brands.slice(0, 3);
  const rows = [];
  for (const b of brands) {
    const list = arr(await call('GET', s.host, 'search/articles', { ...cred, number: b.number || number, brand: b.brand, useOnlineStocks: 1 }));
    for (const r of list) {
      if (!r || r.price == null) continue;
      const hrs = Number(r.deliveryPeriod || r.deliveryPeriodMax || 0);
      rows.push({ brand: r.brand, article: r.numberFix || r.number, name: r.description || '', price: Number(r.price), qty: Number(String(r.availability).replace(/\D/g, '')) || 0, days: hrs ? Math.max(0, Math.ceil(hrs / 24)) : 0, itemKey: r.itemKey || '', supplierCode: r.supplierCode || '', distributorId: r.distributorId || '' });
    }
  }
  return rows;
}
// supplier order (ENABLED only with STO_PARTS_REAL_ORDERS=1 + supplier flag; not called by default)
async function order(s, items, comment) {
  const body = { userlogin: s.login, userpsw: s.psw };
  items.forEach((it, i) => { body[`positions[${i}][brand]`] = it.brand; body[`positions[${i}][number]`] = it.article; body[`positions[${i}][quantity]`] = it.qty; body[`positions[${i}][itemKey]`] = it.item_key || ''; body[`positions[${i}][supplierCode]`] = it.supplier_code || ''; body[`positions[${i}][comment]`] = comment || ''; });
  const j = await call('POST', s.host, 'orders/instant', null, body);
  return { externalId: String(j.orderId || j.number || (arr(j.orders)[0] || {}).number || ''), raw: j };
}
async function test(s) { const j = await call('GET', s.host, 'search/brands', { userlogin: s.login, userpsw: s.psw, number: '0000' }); return { ok: true, brands: arr(j).length }; }
module.exports = { search, order, test };
