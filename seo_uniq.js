// Uniqueness check for SEO texts of the /zapchasti catalog.
// 5-word shingles over the visible text (no HTML, numbers or product lists). Share = how many shingles of the new text
// already occur in ONE other page (worst pair). Threshold 15%: above it the text is rewritten.
// CLI: node seo_uniq.js - report over all cards and sections.
const path = require('path');

const SH = 5, LIMIT = 0.15;
const words = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim().split(' ').filter(w => w.length > 1 && !/^\d+$/.test(w));
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function shingles(text) { const w = words(text), out = new Set(); for (let i = 0; i + SH <= w.length; i++) out.add(hash(w.slice(i, i + SH).join(' '))); return out; }
// visible text of a card or section from its JSON
const txtOf = t => { t = typeof t === 'string' ? JSON.parse(t || '{}') : (t || {}); return [t.intro, t.usage, t.tips, t.body, ...(t.faq || []).map(f => f.q + ' ' + f.a)].filter(Boolean).join(' \n '); };

// Index: key -> set of shingles; inverted: shingle -> list of keys
class Index {
  constructor() { this.sets = new Map(); this.inv = new Map(); }
  add(key, text) { const s = shingles(text); this.del(key); this.sets.set(key, s); for (const h of s) { let l = this.inv.get(h); if (!l) this.inv.set(h, l = []); l.push(key); } return s; }
  del(key) { const s = this.sets.get(key); if (!s) return; for (const h of s) { const l = this.inv.get(h); if (l) { const i = l.indexOf(key); if (i >= 0) l.splice(i, 1); } } this.sets.delete(key); }
  // worst pair: { key, share }
  worst(text, self) {
    const s = shingles(text); if (!s.size) return { key: null, share: 0, n: 0 };
    const cnt = new Map();
    for (const h of s) for (const k of this.inv.get(h) || []) if (k !== self) cnt.set(k, (cnt.get(k) || 0) + 1);
    let key = null, best = 0; for (const [k, c] of cnt) if (c > best) { best = c; key = k; }
    return { key, share: best / s.size, n: s.size };
  }
}

function loadIndex(db) {
  const ix = new Index();
  for (const r of db.prepare(`SELECT slug, txt FROM seo_parts WHERE status IN ('published','pending')`).all()) ix.add('p:' + r.slug, txtOf(r.txt));
  try { for (const r of db.prepare(`SELECT kind, slug, txt FROM seo_hubs WHERE status='published'`).all()) ix.add('h:' + r.kind + ':' + r.slug, txtOf(r.txt)); } catch {}
  return ix;
}

module.exports = { shingles, txtOf, Index, loadIndex, LIMIT };

if (require.main === module) {
  const Database = require('better-sqlite3');
  const db = new Database(path.join(__dirname, 'data', 'alparta.db'), { readonly: true });
  const ix = loadIndex(db);
  const rows = [];
  for (const [k] of ix.sets) { const [kind, ...rest] = k.split(':'); const slug = rest.join(':');
    const txt = kind === 'p' ? db.prepare('SELECT txt FROM seo_parts WHERE slug=?').get(slug).txt : db.prepare('SELECT txt FROM seo_hubs WHERE kind=? AND slug=?').get(rest[0], rest.slice(1).join(':')).txt;
    const w = ix.worst(txtOf(txt), k); rows.push([k, w.share, w.key]); }
  rows.sort((a, b) => b[1] - a[1]);
  console.log('страниц:', rows.length, '| выше порога', LIMIT * 100 + '%:', rows.filter(r => r[1] > LIMIT).length);
  for (const r of rows.slice(0, 15)) console.log((r[1] * 100).toFixed(1) + '%', r[0], '~', r[2]);
  const dup = db.prepare(`SELECT json_extract(txt,'$.meta') m, count(*) n FROM seo_parts WHERE status!='draft' GROUP BY 1 HAVING n>1`).all();
  console.log('одинаковых описаний (meta):', dup.length);
}
