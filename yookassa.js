// YooKassa API for ALPARTA. ShopID and secret key are read from the file given by YOOKASSA_SECRETS_FILE
// (keys YOOKASSA_SHOP_ID, YOOKASSA_SECRET); they can also be passed directly via the same environment variables.
// Only API calls live here: create payment, fetch, refund, recurring charge with a saved method, notification IP check.
// Account logic, the webhook and tariff activation are in pay.js.
// Fiscalization is enabled for the shop: a receipt (54-FZ) is mandatory for both payments and refunds.
// Receipt settings come from the site's .env:
//   YK_VAT_CODE          VAT rate in the receipt; 1 = "no VAT"
//   YK_TAX_SYSTEM_CODE   tax system: 1 general, 2 simplified (income), 3 simplified (income-expenses), 5 agricultural, 6 patent; empty = not sent (the cash register default is used)
//   YK_PAYMENT_SUBJECT   payment subject, default service
//   YK_PAYMENT_MODE      payment mode, default full_payment
//   YK_ITEM_NAME         item name in the receipt and payment description for the bank (impersonal), default "Пополнение баланса"; tariff and term are kept only in our DB
//   YK_SAVE_METHOD=1     save the payment method for recurring charges (enable only after YooKassa enables recurring payments for the shop)
const fs = require('fs');

const SECRETS = process.env.YOOKASSA_SECRETS_FILE || '';
const API = 'https://api.yookassa.ru/v3';

function creds() {
  const o = { YOOKASSA_SHOP_ID: process.env.YOOKASSA_SHOP_ID, YOOKASSA_SECRET: process.env.YOOKASSA_SECRET };
  if (SECRETS && fs.existsSync(SECRETS)) for (const l of fs.readFileSync(SECRETS, 'utf8').split('\n')) { const i = l.indexOf('='); if (i > 0) o[l.slice(0, i).trim()] = l.slice(i + 1).trim().replace(/^["']|["']$/g, ''); }
  if (!o.YOOKASSA_SHOP_ID || !o.YOOKASSA_SECRET) throw new Error('ЮKassa: нет ShopID или ключа (YOOKASSA_SHOP_ID / YOOKASSA_SECRET)');
  return { shop: o.YOOKASSA_SHOP_ID, key: o.YOOKASSA_SECRET };
}

const cfg = () => ({
  vat_code: Number(process.env.YK_VAT_CODE || 1),
  tax_system_code: process.env.YK_TAX_SYSTEM_CODE ? Number(process.env.YK_TAX_SYSTEM_CODE) : null,
  payment_subject: process.env.YK_PAYMENT_SUBJECT || 'service',
  payment_mode: process.env.YK_PAYMENT_MODE || 'full_payment',
  save_method: process.env.YK_SAVE_METHOD === '1',
});

const itemName = () => String(process.env.YK_ITEM_NAME || "Пополнение баланса").trim().slice(0, 128);
const val = x => (Math.round(Number(x) * 100) / 100).toFixed(2);

async function call(method, path, body, idem) {
  const { shop, key } = creds();
  const headers = { authorization: 'Basic ' + Buffer.from(shop + ':' + key).toString('base64'), 'content-type': 'application/json' };
  if (idem) headers['Idempotence-Key'] = String(idem).slice(0, 64);
  const r = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(`ЮKassa ${r.status}: ${d.code || ''}${d.description ? ' — ' + d.description : ''}${d.parameter ? ' (параметр ' + d.parameter + ')' : ''}`);
    e.status = r.status; e.data = d; throw e;
  }
  return d;
}

// 54-FZ receipt: customer is an e-mail (or phone 7XXXXXXXXXX), items - [{ description, amount (unit price), quantity }]
function receipt({ email, phone, items }) {
  const c = cfg();
  const customer = email ? { email } : { phone: String(phone || '').replace(/\D/g, '') };
  const r = {
    customer,
    items: items.map(it => ({
      description: itemName(),
      quantity: Number(it.quantity || 1).toFixed(2),
      amount: { value: val(it.amount), currency: 'RUB' },
      vat_code: c.vat_code,
      payment_mode: c.payment_mode,
      payment_subject: c.payment_subject,
    })),
  };
  if (c.tax_system_code) r.tax_system_code = c.tax_system_code;
  return r;
}

// payment with redirect to the YooKassa page (card, SBP, SberPay, T-Pay; the customer picks the method there)
async function createPayment({ amount, description, return_url, metadata, email, phone, items, save, idem }) {
  const body = {
    amount: { value: val(amount), currency: 'RUB' },
    capture: true,
    confirmation: { type: 'redirect', return_url },
    description: String(description || '').slice(0, 128),
    metadata: metadata || {},
    receipt: receipt({ email, phone, items: items || [{ description, amount, quantity: 1 }] }),
  };
  if (save && cfg().save_method) body.save_payment_method = true;
  return call('POST', '/payments', body, idem);
}

// recurring charge with a saved method (no customer involved). Works only if YooKassa enabled recurring payments for the shop.
async function chargeSaved({ method_id, amount, description, metadata, email, phone, items, idem }) {
  if (!cfg().save_method) throw new Error('Автоплатежи выключены (YK_SAVE_METHOD≠1)');
  return call('POST', '/payments', {
    amount: { value: val(amount), currency: 'RUB' }, capture: true, payment_method_id: method_id,
    description: String(description || '').slice(0, 128), metadata: metadata || {},
    receipt: receipt({ email, phone, items: items || [{ description, amount, quantity: 1 }] }),
  }, idem);
}

const getPayment = id => call('GET', '/payments/' + encodeURIComponent(id));
const getRefund = id => call('GET', '/refunds/' + encodeURIComponent(id));
const me = () => call('GET', '/me');

// refund; with fiscalization a refund receipt is required
async function createRefund({ payment_id, amount, description, email, phone, items, idem }) {
  return call('POST', '/refunds', {
    payment_id, amount: { value: val(amount), currency: 'RUB' },
    description: String(description || '').slice(0, 250) || undefined,
    receipt: receipt({ email, phone, items: items || [{ description: description || 'Возврат оплаты', amount, quantity: 1 }] }),
  }, idem);
}

// IPs YooKassa sends notifications from (see the incoming-notifications docs, IP check section)
const NETS = ['185.71.76.0/27', '185.71.77.0/27', '77.75.153.0/25', '77.75.156.11/32', '77.75.156.35/32', '77.75.154.128/25'];
const v4 = ip => { const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip); return m ? ((+m[1] << 24) >>> 0) + (+m[2] << 16) + (+m[3] << 8) + +m[4] : null; };
function ipAllowed(ip) {
  ip = String(ip || '').trim().replace(/^::ffff:/, '');
  if (/^2a02:5180:/i.test(ip)) return true;   // 2a02:5180::/32
  const n = v4(ip); if (n == null) return false;
  return NETS.some(c => { const [b, m] = c.split('/'); const mask = Number(m) === 0 ? 0 : (0xFFFFFFFF << (32 - Number(m))) >>> 0; return ((n & mask) >>> 0) === ((v4(b) & mask) >>> 0); });
}

// human-readable payment method title
function methodTitle(pm) {
  if (!pm) return '';
  const T = { bank_card: 'Карта', sbp: 'СБП', sberbank: 'SberPay', tinkoff_bank: 'T-Pay', yoo_money: 'ЮMoney' };
  let t = T[pm.type] || pm.type;
  if (pm.type === 'bank_card' && pm.card) t += ` ${pm.card.card_type || ''} •• ${pm.card.last4 || ''}`.replace(/\s+/g, ' ');
  return t.trim();
}

module.exports = { itemName, createPayment, chargeSaved, getPayment, createRefund, getRefund, me, receipt, ipAllowed, methodTitle, cfg, val };
