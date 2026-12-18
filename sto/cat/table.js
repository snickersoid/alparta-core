'use strict';
// Reading/writing CSV and XLSX tables for the "Goods", "Works", "Articles" sections. No new dependencies (exceljs is already there).
const ExcelJS = require('exceljs');

function parseCsv(text) {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const d = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === d) { row.push(cur); cur = ''; } else if (c === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; } else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim()));
}
async function readTable(buf, filename) {
  if (/\.xlsx$/i.test(filename || '') || (buf[0] === 0x50 && buf[1] === 0x4b)) {
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); const ws = wb.worksheets[0]; const rows = [];
    if (!ws) return rows;
    ws.eachRow(r => rows.push(r.values.slice(1).map(v => v == null ? '' : typeof v === 'object' ? (v.text || v.result || (v.richText ? v.richText.map(x => x.text).join('') : '')) : v)));
    return rows;
  }
  let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('windows-1251').decode(buf); }
  return parseCsv(text.replace(/^﻿/, ''));
}
const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
const toCsv = (head, rows) => '﻿' + [head, ...rows].map(r => r.map(q).join(';')).join('\r\n') + '\r\n';
async function toXlsx(name, head, rows, widths) {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(String(name).slice(0, 30));
  ws.columns = head.map((h, i) => ({ header: h, key: 'c' + i, width: (widths && widths[i]) || 18 }));
  ws.getRow(1).eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A5BD8' } }; });
  ws.views = [{ state: 'frozen', ySplit: 1 }]; rows.forEach(r => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
module.exports = { parseCsv, readTable, toCsv, toXlsx };
