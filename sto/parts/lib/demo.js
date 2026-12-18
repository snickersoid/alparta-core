// Demo data: fictitious stock/supplier prices. Marked demo=1.
const crypto = require('crypto');
const h = s => crypto.createHash('md5').update(String(s)).digest().readUInt32BE(0);
// synthetic offers of a "demo supplier" by part number (deterministic): base price from the catalog, if given
function offers(s, number, basePrice) {
  const n = String(number).toUpperCase();
  const base = basePrice || 300 + (h(n) % 3000);
  const mk = (br, dk, mul, qtyMax) => { const k = h(s.id + '|' + n + '|' + br); return { brand: br, article: n, name: 'Демо-предложение · ' + br + ' ' + n, price: Math.round(base * mul * (0.92 + (k % 17) / 100)), qty: (k % qtyMax), days: dk + (k % 2), itemKey: 'demo-' + (k % 99999), supplierCode: 'DEMO' }; };
  return [mk('MANN-FILTER', 1, 1.0, 14), mk('BOSCH', 2, 1.12, 9), mk('FILTRON', 2, 0.86, 22), mk('SAKURA', 3, 0.78, 30)].filter(o => o.qty > 0);
}
module.exports = { offers };
