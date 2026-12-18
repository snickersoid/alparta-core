'use strict';
// ALPARTA STO - shared bits for public client pages (cameras, approval, assistant):
// brand of a specific shop from sto_book_settings (brand_name, brand_color, brand_color2, logo_data) and an SVG icon set (stroke 1.75, round).
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICONS = {
  video: '<path d="M22 8.5l-5 3.5 5 3.5v-7z"/><rect x="2" y="5.5" width="15" height="13" rx="3"/>',
  expand: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M16 21h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>',
  shrink: '<path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M16 21v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/>',
  refresh: '<path d="M21 4v5h-5M3 20v-5h5"/><path d="M4.6 9A8 8 0 0 1 19 7.5L21 9M3 15l2 1.5A8 8 0 0 0 19.4 15"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="3"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  shield: '<path d="M12 21s7-3.5 7-9.5V6l-7-3-7 3v5.5C5 17.5 12 21 12 21z"/><path d="M9 12l2 2 4-4"/>',
  send: '<path d="M21 3L10 14"/><path d="M21 3l-6.5 18-3.5-8-8-3.5L21 3z"/>',
  clip: '<path d="M20.5 11l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/>',
  chat: '<path d="M20 12a8 8 0 0 1-11.7 7.1L4 20l1-4.1A8 8 0 1 1 20 12z"/><path d="M9 11.5h.01M12 11.5h.01M15 11.5h.01"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="3"/><path d="M5 15a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4.5M12 16h.01"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9l-3.8 3.8z"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  car: '<path d="M5 11l1.6-4.6A2 2 0 0 1 8.5 5h7a2 2 0 0 1 1.9 1.4L19 11"/><rect x="3" y="11" width="18" height="6" rx="2"/><path d="M7 14h.01M17 14h.01M6 17v2M18 17v2"/>',
  pen: '<path d="M4 20l4-1L19.5 7.5a2.1 2.1 0 0 0-3-3L5 16l-1 4z"/><path d="M14 6.5l3 3"/>',
  undo: '<path d="M4 9h11a5 5 0 0 1 0 10H9"/><path d="M8 5L4 9l4 4"/>',
  box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3.3 7.8L12 13l8.7-5.2M12 13v8.5"/>',
  volume: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5"/>',
  wifi: '<path d="M2.5 9a15 15 0 0 1 19 0M5.5 12.5a10.5 10.5 0 0 1 13 0M8.8 16a5.5 5.5 0 0 1 6.4 0"/><path d="M12 19.5h.01"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.7a3.5 3.5 0 0 1 0 6.6M18 14a6.5 6.5 0 0 1 3.5 6"/>',
  phone: '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/><path d="M19 16l.7 1.8L21.5 18.5l-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7L19 16z"/>',
};
const icon = (n, cls) => `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;

const hex = (v, d) => /^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : d;
function lum(h) { const n = parseInt(h.slice(1), 16), c = [n >> 16 & 255, n >> 8 & 255, n & 255].map(x => { x /= 255; return x <= .03928 ? x / 12.92 : Math.pow((x + .055) / 1.055, 2.4); }); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; }

// shop brand by tenant_id; db - better-sqlite3
function brandOf(db, tenantId) {
  const o = {};
  try { for (const r of db.prepare('SELECT key,value FROM sto_book_settings WHERE tenant_id=?').all(+tenantId)) o[r.key] = r.value; } catch { }
  let name = o.brand_name; if (!name) { try { const r = db.prepare('SELECT name FROM sto_core_tenants WHERE id=?').get(+tenantId); name = r && r.name || ''; } catch { } name = String(name || 'Автосервис').replace(/\s*\(демо\)/i, '').replace(/,.*$/, ''); }
  const color = hex(o.brand_color, '#1f4e8c'), color2 = hex(o.brand_color2, '#18b0f5');
  const logo = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(o.logo_data || '') ? o.logo_data : '';
  return { name, color, color2, logo, on: lum(color) > .5 ? '#10192b' : '#ffffff', phone: o.phone || '', address: o.address || '' };
}
const vars = b => `--brand:${b.color};--brand2:${b.color2};--on-brand:${b.on}`;
const initials = n => (String(n).replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('') || 'A').toUpperCase();
// shop logo or monogram
const mark = (b, cls) => b.logo ? `<span class="bmark ${cls || ''}"><img src="${esc(b.logo)}" alt=""></span>` : `<span class="bmark mono ${cls || ''}">${esc(initials(b.name))}</span>`;

module.exports = { ICONS, icon, brandOf, vars, mark, esc, initials };
