const fs = require('fs'), path = require('path'), crypto = require('crypto');
const norm = s => String(s || '').toUpperCase().replace(/[АВЕКМНОРСТУХ]/g, c => ({ А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', У: 'Y', Х: 'X' }[c])).replace(/[^A-Z0-9А-ЯЁ]/g, '');
const num = v => { if (v == null || v === '') return 0; const n = Number(String(v).replace(/\s/g, '').replace(',', '.').replace(/[^\d.\-]/g, '')); return Number.isFinite(n) ? n : 0; };
const looksLikeNumber = q => { const t = String(q || '').trim(); return t.length >= 3 && !/\s{2,}/.test(t) && /\d/.test(t) && t.split(/\s+/).length <= 3 && !/[а-яё]{4,}/i.test(t); };

// ALPARTA .env (KB_PARTS_URL/TOKEN) - read if not present in the environment
let envCache;
function env(k) {
  if (process.env[k]) return process.env[k];
  if (!envCache) {
    envCache = {};
    for (const f of [path.join(__dirname, '../.env')]) {
      try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { const i = l.indexOf('='); if (i > 0 && !l.trim().startsWith('#')) envCache[l.slice(0, i).trim()] = l.slice(i + 1).trim(); } } catch {}
    }
  }
  return envCache[k] || '';
}

// encryption of supplier logins/passwords: AES-256-GCM, key in sto/parts/.key (created on first run, mode 600)
let KEY;
function key() {
  if (KEY) return KEY;
  const f = path.join(__dirname, '../.key');
  try { KEY = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex'); } catch { KEY = crypto.randomBytes(32); try { fs.writeFileSync(f, KEY.toString('hex'), { mode: 0o600 }); } catch {} }
  return KEY;
}
const enc = s => { if (!s) return ''; const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv); const b = Buffer.concat([c.update(String(s), 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64'); };
const dec = s => { if (!s) return ''; try { const b = Buffer.from(s, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); } catch { return ''; } };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
module.exports = { norm, num, looksLikeNumber, env, enc, dec, esc };
