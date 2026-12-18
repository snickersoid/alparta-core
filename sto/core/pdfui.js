'use strict';
// Shared layout of shop PDF documents (work order, act, invoice, reconciliation act, payroll sheet): header with logo,
// party cards, striped tables, totals block, signatures, footer with page numbers. Layout only - amounts and texts come from outside.
const PDFDocument = require('pdfkit');
const F = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', FB = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const INK = '#0f1b33', MUT = '#5d6b85', HAIR = '#dfe5ef', ZEBRA = '#f6f8fb', CARD = '#f4f6fa';
const MX = 40;

function hex(c, d) { return /^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : d; }
function mix(c, t) { const n = parseInt(c.slice(1), 16), a = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => Math.round(v + (255 - v) * t)); return '#' + a.map(v => v.toString(16).padStart(2, '0')).join(''); }
function lum(c) { const n = parseInt(c.slice(1), 16), a = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]; }
// tenant brand (color and logo from the service book settings); db - better-sqlite3
function brandFor(db, t) {
  const o = {}; try { for (const r of db.prepare('SELECT key,value FROM sto_book_settings WHERE tenant_id=?').all(t)) o[r.key] = r.value; } catch { }
  return { brand_color: o.brand_color || '', logo_data: o.logo_data || '', brand_name: o.brand_name || '' };
}

function mk(title, s) {
  const doc = new PDFDocument({ size: 'A4', margin: MX, bufferPages: true, info: { Title: title, Producer: 'ALPARTA СТО' } });
  doc.registerFont('r', F); doc.registerFont('b', FB); doc.font('r').fontSize(9).fillColor(INK);
  const bufs = []; doc.on('data', b => bufs.push(b));
  const brand = hex(s && s.brand_color, '#0a5bd8');
  doc._ui = { brand, tint: mix(brand, 0.9), soft: mix(brand, 0.75), onBrand: lum(brand) > 0.55 ? INK : '#ffffff', s: s || {} };
  return { doc, done: new Promise(res => doc.on('end', () => res(Buffer.concat(bufs)))) };
}
const U = doc => doc._ui;
const CW = doc => doc.page.width - MX * 2;
const bottom = doc => doc.page.height - 56;   // lower content boundary (below it - the footer)

// header: logo + contractor name and details; right - document type, number, date
function header(doc, o) {
  const u = U(doc), s = u.s, W = CW(doc), y0 = 22;
  doc.rect(0, 0, doc.page.width, 5).fill(u.brand);
  let lx = MX, drew = false;
  const m = String(s.logo_data || '').match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/);
  if (m) { try { doc.image(Buffer.from(m[2], 'base64'), MX, y0, { fit: [52, 46], valign: 'center' }); drew = true; } catch (e) { /* broken logo - monogram */ } }
  const nm = [s.form, s.name].filter(Boolean).join(' ') || s.brand_name || 'ALPARTA СТО';
  if (!drew) {
    doc.roundedRect(MX, y0, 46, 46, 9).fill(u.brand);
    doc.font('b').fontSize(22).fillColor(u.onBrand).text(String(s.name || s.brand_name || 'С').trim().charAt(0).toUpperCase(), MX, y0 + 11, { width: 46, align: 'center', lineBreak: false });
    lx = MX; }
  const tx = MX + (drew ? 62 : 58), tw = W - (tx - MX) - 190;
  doc.font('b').fontSize(11.5).fillColor(INK).text(nm, tx, y0 + 2, { width: tw });
  const sub = [s.inn && 'ИНН ' + s.inn + (s.kpp ? ' / КПП ' + s.kpp : ''), s.phone, s.address].filter(Boolean).join('  ·  ');
  if (sub) doc.font('r').fontSize(7.8).fillColor(MUT).text(sub, tx, doc.y + 2, { width: tw });
  // right block
  const rx = MX + W - 180;
  const lab = o.label.toUpperCase(); doc.font('b').fontSize(8); const lw = doc.widthOfString(lab) + 16; doc.roundedRect(rx + 180 - lw, y0, lw, 17, 8.5).fill(u.tint);
  doc.font('b').fontSize(8).fillColor(u.brand).text(lab, rx, y0 + 4.5, { width: 180 - 8, align: 'right', lineBreak: false });
  doc.font('b').fontSize(14).fillColor(INK).text('№ ' + o.number, rx, y0 + 24, { width: 180, align: 'right', lineBreak: false });
  if (o.date) doc.font('r').fontSize(8.5).fillColor(MUT).text(o.date, rx, y0 + 42, { width: 180, align: 'right', lineBreak: false });
  const yl = y0 + 62; doc.moveTo(MX, yl).lineTo(MX + W, yl).lineWidth(0.6).strokeColor(HAIR).stroke();
  doc.x = MX; doc.y = yl + 12; doc.fillColor(INK).font('r').fontSize(9);
}
function title(doc, t, sub) {
  doc.font('b').fontSize(15).fillColor(INK).text(t, MX, doc.y, { width: CW(doc) });
  if (sub) doc.font('r').fontSize(8.8).fillColor(MUT).text(sub, MX, doc.y + 2, { width: CW(doc) });
  doc.fillColor(INK).font('r').fontSize(9); doc.x = MX; doc.y += 10;
}
function section(doc, t) {
  if (doc.y > bottom(doc) - 70) doc.addPage();
  const u = U(doc), y = doc.y + 4; doc.rect(MX, y + 1, 3, 11).fill(u.brand);
  doc.font('b').fontSize(10).fillColor(INK).text(t, MX + 9, y, { width: CW(doc) - 9 }); doc.x = MX; doc.y = y + 18; doc.font('r').fontSize(9);
}
// card: items [{ l: label, v: value, col: 1|2 (half width) }]
function card(doc, items) {
  const W = CW(doc), pad = 9, gap = 12, half = (W - pad * 2 - gap) / 2; let i = 0, y = doc.y;
  const rows = []; while (i < items.length) { const a = items[i]; if (a.half && items[i + 1] && items[i + 1].half) { rows.push([a, items[i + 1]]); i += 2; } else { rows.push([a]); i++; } }
  const hOf = (it, w) => { doc.font('r').fontSize(8.8); return 11 + doc.heightOfString(String(it.v || '—'), { width: w }) + 3; };
  const hs = rows.map(r => Math.max(...r.map(it => hOf(it, r.length === 2 ? half : W - pad * 2)))), total = hs.reduce((a, b) => a + b, 0) + pad * 2 - 3;
  if (y + total > bottom(doc)) { doc.addPage(); y = doc.y; }
  doc.roundedRect(MX, y, W, total, 6).fill(CARD);
  let yy = y + pad;
  rows.forEach((r, ri) => { r.forEach((it, ci) => { const x = MX + pad + ci * (half + gap), w = r.length === 2 ? half : W - pad * 2;
    doc.font('r').fontSize(7.3).fillColor(MUT).text(it.l, x, yy, { width: w, lineBreak: false });
    doc.font(it.bold ? 'b' : 'r').fontSize(8.8).fillColor(INK).text(String(it.v || '—'), x, yy + 10, { width: w }); }); yy += hs[ri]; });
  doc.x = MX; doc.y = y + total + 10; doc.fillColor(INK).font('r').fontSize(9);
}
// table: cols [{h,w,align}], rows: array of cells or { cells, bold, fill }
function table(doc, cols, rows, opt) {
  opt = opt || {};
  const u = U(doc), x0 = MX, W = CW(doc), tw = cols.reduce((s, c) => s + c.w, 0), ws = cols.map(c => c.w * W / tw), px = opt.px || 6, py = 4.5, fs = opt.size || 8.6; let y = doc.y, zi = 0;
  const hOf = (cells, bold, size) => { doc.font(bold ? 'b' : 'r').fontSize(size); return Math.max(...cells.map((c, i) => doc.heightOfString(String(c == null ? '' : c), { width: ws[i] - px * 2 }))) + py * 2; };
  const head = () => { const hs = Math.min(8, fs), h = hOf(cols.map(c => c.h), true, hs); doc.rect(x0, y, W, h).fill(u.brand); doc.fillColor(u.onBrand).font('b').fontSize(hs); let x = x0;
    cols.forEach((c, i) => { doc.text(c.h, x + px, y + py, { width: ws[i] - px * 2, align: c.align || 'left' }); x += ws[i]; }); y += h; };
  head();
  for (const r of rows) {
    const isA = Array.isArray(r), cells = isA ? r : r.cells, bold = !isA && !!r.bold, fillC = isA ? null : r.fill, h = hOf(cells, bold, fs);
    if (y + h > bottom(doc)) { doc.addPage(); y = doc.page.margins.top; head(); }
    if (bold || fillC) { doc.rect(x0, y, W, h).fill(fillC || u.tint); doc.moveTo(x0, y).lineTo(x0 + W, y).lineWidth(0.8).strokeColor(u.brand).stroke(); }
    else { if (zi++ % 2 === 1) doc.rect(x0, y, W, h).fill(ZEBRA); doc.moveTo(x0, y + h).lineTo(x0 + W, y + h).lineWidth(0.4).strokeColor(HAIR).stroke(); }
    doc.fillColor(INK).font(bold ? 'b' : 'r').fontSize(fs); let x = x0;
    cells.forEach((c, i) => { doc.text(String(c == null ? '' : c), x + px, y + py, { width: ws[i] - px * 2, align: cols[i].align || 'left' }); x += ws[i]; });
    y += h;
  }
  doc.moveTo(x0, y).lineTo(x0 + W, y).lineWidth(0.6).strokeColor(HAIR).stroke();
  doc.x = x0; doc.y = y + 12; doc.fillColor(INK).font('r').fontSize(9);
}
// totals block on the right: lines [{ l, v, bold, big, muted }]; big - the line highlighted with the brand
function totals(doc, lines) {
  const u = U(doc), W = CW(doc), bw = 270, x = MX + W - bw; let y = doc.y;
  const need = lines.reduce((a, l) => a + (l.big ? 26 : 16), 0) + 6; if (y + need > bottom(doc)) { doc.addPage(); y = doc.y; }
  for (const l of lines) {
    if (l.big) { doc.roundedRect(x, y, bw, 22, 5).fill(u.brand); doc.font('b').fontSize(10).fillColor(u.onBrand).text(l.l, x + 10, y + 6, { width: 160, lineBreak: false }).text(l.v, x + 150, y + 6, { width: bw - 160, align: 'right', lineBreak: false }); y += 28; }
    else { doc.font(l.bold ? 'b' : 'r').fontSize(9).fillColor(l.muted ? MUT : INK).text(l.l, x + 10, y, { width: 160, lineBreak: false }).text(l.v, x + 150, y, { width: bw - 160, align: 'right', lineBreak: false }); y += 16; }
  }
  doc.x = MX; doc.y = y + 6; doc.fillColor(INK).font('r').fontSize(9);
}
function note(doc, t, o) { o = o || {}; doc.font('r').fontSize(o.size || 8).fillColor(MUT).text(t, MX, doc.y, { width: CW(doc), align: o.align || 'left' }); doc.fillColor(INK).font('r').fontSize(9); doc.x = MX; doc.y += o.gap == null ? 8 : o.gap; }
// signatures in two columns: [{ title, who, note, sig:{png,at,name} }]; a single entry - on the left
function signs(doc, items) {
  const W = CW(doc), cw = (W - 30) / 2;
  for (let i = 0; i < items.length; i += 2) {
    if (doc.y > bottom(doc) - 95) doc.addPage();
    const y = doc.y + 4;
    items.slice(i, i + 2).forEach((it, k) => {
      const x = MX + k * (cw + 30);
      doc.font('b').fontSize(8.8).fillColor(INK).text(it.title, x, y, { width: cw });
      const ty = y + 14 + (doc.heightOfString(it.title, { width: cw }) > 12 ? 11 : 0), ly = ty + 34;
      if (it.sig && it.sig.png) { try { doc.image(Buffer.from(it.sig.png.split(',')[1], 'base64'), x + 4, ty - 2, { fit: [150, 34] }); } catch (e) { /* skip */ } }
      doc.moveTo(x, ly).lineTo(x + cw - 40, ly).lineWidth(0.6).strokeColor(MUT).stroke();
      doc.font('r').fontSize(7.3).fillColor(MUT).text(it.sig && it.sig.png ? 'подписано на экране' + (it.sig.at ? ' ' + String(it.sig.at).slice(0, 10).split('-').reverse().join('.') : '') + (it.sig.name ? ', ' + it.sig.name : '') : (it.note || 'подпись / расшифровка'), x, ly + 3, { width: cw - 40 });
      if (it.who) doc.font('r').fontSize(8).fillColor(MUT).text(it.who, x, ly + 14, { width: cw - 40 });
      doc.roundedRect(x + cw - 34, ly - 30, 34, 34, 17).dash(2, { space: 2 }).lineWidth(0.5).strokeColor(HAIR).stroke().undash();
      doc.font('r').fontSize(6.5).fillColor(HAIR).text('М.П.', x + cw - 34, ly - 16, { width: 34, align: 'center', lineBreak: false });
    });
    doc.x = MX; doc.y = y + 86; doc.fillColor(INK).font('r').fontSize(9);
  }
}
// footer on every page; call before doc.end()
function finish(doc) {
  const u = U(doc), r = doc.bufferedPageRange(), W = CW(doc);
  for (let i = r.start; i < r.start + r.count; i++) {
    doc.switchToPage(i); const pm = doc.page.margins.bottom; doc.page.margins.bottom = 0; const y = doc.page.height - 34;
    doc.moveTo(MX, y - 6).lineTo(MX + W, y - 6).lineWidth(0.4).strokeColor(HAIR).stroke();
    doc.font('r').fontSize(7.3).fillColor(MUT).text('Документ сформирован в ALPARTA СТО', MX, y, { width: W / 2, lineBreak: false });
    doc.text('Стр. ' + (i + 1) + ' из ' + r.count, MX + W / 2, y, { width: W / 2, align: 'right', lineBreak: false });
    doc.page.margins.bottom = pm;
  }
  doc.end();
}
module.exports = { mk, header, title, section, card, table, totals, note, signs, finish, brandFor, INK, MUT, HAIR, CARD };
