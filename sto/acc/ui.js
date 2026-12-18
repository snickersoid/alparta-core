'use strict';
const fs = require('fs'); const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let CSS = '', JS = '';
const load = () => { if (!CSS || process.env.ACC_DEV) { CSS = read('style.css'); JS = read('client.js'); } };

let CTX = null;
const setCtx = c => { CTX = c; };
// wrapper for admin mode /admin/sto/acc (no cabinet): design system + module css
function shell(title, body, extraHead) {
  load();
  const ds = CTX && CTX.DS_HEAD ? CTX.DS_HEAD() : '';
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} — ALPARTA</title><link rel="icon" href="/favicon.png">${ds}<style>${CSS}</style>${extraHead || ''}</head><body>${body}</body></html>`;
}
// STO cabinet: the page is served via ctx.shell (header, menu, icons, dark theme); the app draws sections inside
function parts({ base, tenantId, role }) {
  load();
  return {
    head: `<style>${CSS}</style>`,
    body: `<div id="app" class="acc" data-base="${esc(base)}" data-tenant="${esc(tenantId)}" data-role="${esc(role)}"><div class="sk h"></div><div class="sk b" style="margin-top:14px"></div></div><div id="modal" class="modal-bg"></div><script>${JS}</script>`
  };
}
function admin({ base, rows }) {
  const tr = rows.map(r => `<tr><td>${esc(r.t)}</td><td>${esc(r.name || '—')}</td><td>${r.n}</td><td>${r.acts}</td><td>${r.last || ''}</td><td class="num">${r.balance.toLocaleString('ru-RU')} ₽</td></tr>`).join('') || '<tr><td colspan=6 class="muted">Пока нет данных. Загрузите демо ниже.</td></tr>';
  return shell('Бухгалтерия — админка', `<div class="adm"><div class="adm-h"><img src="/sto/design/img/dash.webp" alt=""><div><h1>Простая бухгалтерия СТО</h1><p>Отдельно продаваемый модуль: кабинет <b>${base}/acc/</b>, API <b>${base}/api/acc/</b>. Включается без остальных модулей СТО.</p></div></div>
  <div class="card"><h2>Кабинеты с данными</h2><div class="tw"><table class="tbl"><tr><th>Кабинет (tenant)</th><th>Название</th><th>Операций</th><th>Актов/счетов</th><th>Последняя</th><th>Остаток денег</th></tr>${tr}</table></div></div>
  <div class="card"><h2>Демо-данные «СТО Демо»</h2><p class="muted">Вымышленные клиенты, поставщики, акты, операции. Можно перезалить в любой кабинет, помечены demo, удаляются кнопкой в самом кабинете (Настройки).</p><form method="post" action="/admin${base}/acc/seed-demo" class="row"><input name="tenant" type="number" value="1" min="1" style="width:110px;margin-right:8px"><button class="btn">Загрузить демо в кабинет №</button></form></div>
  <p><a href="${base}/acc/" class="btn ghost">Открыть кабинет бухгалтерии</a></p></div>`);
}
module.exports = { parts, admin, setCtx };
