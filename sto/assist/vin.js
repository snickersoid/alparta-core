'use strict';
// VIN decoder and parts applicability: reuses the ALPARTA consultant engine (vin.mjs) as a library (dynamic import).
// No engine/error/timeout -> soft refusal, the assistant just asks the master to clarify.
const KS = process.env.VIN_ENGINE_DIR || '';
let mod = null, tried = 0;
async function lib() {
  if (mod) return mod;
  if (Date.now() - tried < 60000) return null; tried = Date.now();
  try { mod = await import(KS + '/vin.mjs'); } catch (e) { console.error('[sto/assist] vin.mjs:', e.message); mod = null; }
  return mod;
}
const norm = s => String(s || '').replace(/[\s-]/g, '').toUpperCase().replace(/[IOQ]/g, c => ({ I: '1', O: '0', Q: '0' }[c]));
function findVin(text) { const m = String(text || '').toUpperCase().replace(/[\s-]/g, '').match(/[A-HJ-NPR-Z0-9]{17}/); return m ? m[0] : null; }
const T = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);

async function decode(vin) {
  vin = norm(vin);
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return { ok: false, error: 'VIN должен содержать 17 символов (латиница и цифры, без I, O, Q)' };
  const m = await lib(); if (!m) return { ok: false, error: 'декодер недоступен, мастер уточнит по VIN сам' };
  try {
    const d = await T(m.decodeVin(vin), 12000);
    if (!d || !d.ok) return { ok: false, error: (d && d.note) || 'VIN не расшифрован, мастер уточнит сам' };
    return { ok: true, vin, make: d.make || null, model: d.model || null, year: d.year || null, engine: d.engine || null, body: d.body || null,
      accuracy: d['точность_модели'] || null, note: d.note || null };
  } catch (e) { return { ok: false, error: 'декодер временно недоступен' }; }
}
// applicability: whether a part category fits the car according to the ALPARTA catalog (soft)
async function parts(vin, part) {
  const m = await lib(); if (!m || !m.partsForVin) return { ok: false, error: 'каталог недоступен' };
  try { const r = await T(m.partsForVin(norm(vin), String(part || '').slice(0, 60), 6), 12000); return r ? { ok: true, data: JSON.parse(JSON.stringify(r)).slice ? r.slice(0, 6) : r } : { ok: false, error: 'каталог не ответил' }; }
  catch { return { ok: false, error: 'каталог недоступен' }; }
}
module.exports = { decode, parts, findVin, norm };
