// Single source of ALPARTA contacts and the call link.
// Configured via .env: TELEMOST_URL, CONTACT_TG, CONTACT_EMAIL. Only fallback values live here.
const fs = require('fs'), path = require('path');
let E = {};
try { E = Object.fromEntries(fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n').filter(l => l.includes('=') && !/^\s*#/.test(l)).map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])); } catch {}
const TELEMOST = E.TELEMOST_URL || '';
const TG = E.CONTACT_TG || '';
const EMAIL = E.CONTACT_EMAIL || 'info@alparta.ru';
// e-mail signature block (3 lines), links without tracking
const BLOCK = `Созвон в Яндекс Телемосте: ${TELEMOST}\nTelegram: ${TG}\nПочта: ${EMAIL}`;
// short variant for messengers
const SHORT = `Созвон: ${TELEMOST} · Telegram ${TG} · ${EMAIL}`;
module.exports = { TELEMOST, TG, EMAIL, BLOCK, SHORT };
