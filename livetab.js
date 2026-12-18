// LIVETAB: a separate cabinet tab "Live dialogs" (/lk/live): dialog list with search and dates, operator takeover,
// outcome of each dialog (Buy click / lead / likely sale / confirmed order) and a request to correct the part selection
// on every consultant answer (goes to the shared "Wrong match" review and the fix queue; status is visible to the store).
// Data comes from the consultant service internal API (live-list, live-dialog, reports/create, takeover/release/takeovers).
const fs = require('fs');

const KS = (process.env.CONSULTANT_INTERNAL_URL || '') + '/api/chat/internal/';
const SHOPS = process.env.WIDGET_SHOPS_FILE || '';
const TOKEN = () => { try { return process.env.CONSULTANT_INTERNAL_TOKEN || (process.env.CONSULTANT_INTERNAL_TOKEN_FILE ? fs.readFileSync(process.env.CONSULTANT_INTERNAL_TOKEN_FILE, 'utf8').trim() : ''); } catch { return ''; } };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
async function ks(p, body) {
  try {
    const r = await fetch(KS + p, { method: body ? 'POST' : 'GET', headers: Object.assign({ 'x-internal-token': TOKEN() }, body ? { 'content-type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(40000) });
    return await r.json();
  } catch (e) { return { ok: false, error: 'Консультант не ответил, попробуйте ещё раз' }; }
}
const shopName = s => String((s && s.name) || '').replace(/\s*\((сам, )?пробный[^)]*\)\s*$/i, '').trim() || 'магазин';
const tmL = d => { try { return new Date(d).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const tmF = d => { try { return new Date(d).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const rub = v => Math.round(Number(v) || 0).toLocaleString('ru-RU') + ' ₽';
const n0 = v => Number(v || 0).toLocaleString('ru-RU');
const pct = (a, b) => b ? (Math.round(a / b * 1000) / 10).toString().replace('.', ',') + '%' : '—';
const nQ = n => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? 'вопрос' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'вопроса' : 'вопросов');
const ymd = t => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);
const KIND = { car: 'не подходит к машине', gen: 'другое поколение или кузов', missing: 'нет нужной детали', price: 'неверная цена или срок', other: 'другое' };
const RST = { new: ['Принят', 'o'], work: ['В работе', 'b'], human: ['Проверяет эксперт', 'b'], fixed: ['Исправлено', 'g'] };
const PERIODS = [['1', 'Сегодня'], ['2', '2 дня'], ['7', '7 дней'], ['30', '30 дней'], ['90', '90 дней']];
const FLT = [['', 'Все'], ['now', 'Идёт сейчас'], ['op', 'Отвечает менеджер'], ['sold', 'Продано'], ['order', 'С заказом'], ['likely', 'Вероятная продажа'], ['lead', 'С заявкой'], ['click', 'С кликом по товару'], ['report', 'С запросом на корректировку']];

module.exports = function mount(app, { db, layout, requireUser, isAdmin, esc }) {
  // the user's stores (widget keys from their consultant requests); admin sees all except test ones
  const shopsOf = u => {
    const all = readJson(SHOPS, {});
    if (isAdmin(u)) return Object.entries(all).filter(([k]) => !/^(test|tst)_/.test(k)).map(([k, s]) => ({ key: k, k12: k.slice(0, 12), name: shopName(s), site: s.site || '' }));
    const keys = db.prepare("SELECT DISTINCT widget_key FROM requests WHERE user_id=? AND product='consultant' AND widget_key IS NOT NULL ORDER BY id DESC").all(u.id).map(r => r.widget_key);
    return keys.filter(k => all[k]).map(k => ({ key: k, k12: k.slice(0, 12), name: shopName(all[k]), site: all[k].site || '' }));
  };
  const pickShop = (u, want) => { const list = shopsOf(u); want = String(want || ''); return { list, shop: list.find(s => s.k12 === want.slice(0, 12) && want) || (isAdmin(u) ? list.find(s => s.k12 === (process.env.LIVE_DEFAULT_SHOP || '')) || list[0] : list[0]) || null }; };
  // All http/https links are clickable, open in a new tab, with a readable label like "BRAND NUMBER".
  // Order: first esc() the whole text, then look for links in the already escaped text (http/https only, so javascript: is impossible).
  const unesc = h => h.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  const lkLabel = raw => { try {
    const x = new URL(raw), host = x.hostname.replace(/^www\./, ''), dec = v => { try { return decodeURIComponent(v); } catch { return v; } };
    const m = x.pathname.match(/^\/(?:parts|search)\/([^\/]+)\/([^\/]+)/i);
    if (m) return dec(m[1]) + ' ' + dec(m[2]);
    if (/^\/catalog/i.test(x.pathname)) return host + ' · каталог' + (x.searchParams.get('vin') ? ' по VIN' : '');
    const segs = x.pathname.split('/').filter(Boolean);
    return host + (segs.length ? '/' + dec(segs[0]).slice(0, 24) + (segs.length > 1 || dec(segs[0]).length > 24 ? '…' : '') : '');
  } catch { return null; } };
  const URL_RE = /https?:\/\/(?:[^\s<>&"'\u0001\u0002]|&amp;)+/g;
  const lnk = (txt, md) => {   // md: consultant/manager answer (**bold** and [text](link)); otherwise links only
    let h = esc(String(txt == null ? '' : txt)); const lk = [], put = a => { lk.push(a); return '\u0001' + (lk.length - 1) + '\u0002'; };
    const a = (href, inner, full) => '<a class=lk href="' + href + '" target="_blank" rel="noopener noreferrer" title="' + full + '">' + inner + '</a>';
    if (md) h = h.replace(/\[([^\]\n]+)\]\((https?:\/\/(?:[^\s()<>&"']|&amp;)+)\)/g, (m, t, u) => { const lb = lkLabel(unesc(u)); return put(a(u, t + (lb && !unesc(t).includes(lb) ? ' <span class=lkt>' + esc(lb) + ' ↗</span>' : ' ↗'), u)); });
    h = h.replace(URL_RE, m => { let u = m, tail = ''; const t = u.match(/(?:[.,;:!?»)\]]|&amp;)+$/); if (t && !(t[0] === ')' && u.includes('('))) { tail = t[0]; u = u.slice(0, -tail.length); }
      const lb = lkLabel(unesc(u)); return lb ? put(a(u, '<span class=lkt>' + esc(lb) + ' ↗</span>', u)) + tail : m; });
    if (md) h = h.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    return h.replace(/\u0001(\d+)\u0002/g, (m, i) => lk[+i]);
  };
  const mdr = txt => lnk(txt, true);
  const STYLE = `<style>
  .lt-sum{display:grid;grid-template-columns:repeat(6,1fr);gap:12px;margin-bottom:16px}.lt-sum .tile{padding:14px 16px}.lt-sum .v{font-size:24px}.lt-sum .s{font-size:12.5px;color:var(--muted);margin-top:2px}
  .lt-sum .tile.g{border-color:#bfe6cf;background:#f3fbf6}.lt-sum .tile.g .v{color:#0c7a45}
  @media(max-width:1250px){.lt-sum{grid-template-columns:repeat(3,1fr)}}@media(max-width:620px){.lt-sum{grid-template-columns:1fr 1fr}.lt-sum .v{font-size:21px}}
  .lt-flt{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}.lt-flt>div{min-width:0}.lt-flt label{display:block;font-size:12.5px;color:var(--muted);margin:0 0 4px}.lt-flt input,.lt-flt select{min-width:0;width:100%}
  .lt-flt .q{flex:1 1 240px}.lt-flt .d{flex:0 1 150px}@media(max-width:620px){.lt-flt .q{flex-basis:100%}.lt-flt .d{flex:1 1 40%}}.lt-chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:12px}.lt-chips a{padding:6px 11px;border-radius:999px;background:#eef2f8;color:#26324a;font-size:13px;font-weight:600;text-decoration:none;white-space:nowrap}.lt-chips a.on{background:#0a5bd8;color:#fff}.lt-chips a i{font-style:normal;opacity:.7;margin-left:4px}
  .lvs{display:grid;gap:10px}.lv{border:1px solid #e3e8f2;border-radius:14px;padding:12px 14px;background:#fff;color:#0f1b33}.lv.hl{border-color:#0a5bd8;box-shadow:0 0 0 2px rgba(10,91,216,.15)}
  .lv-h{display:flex;gap:8px 10px;align-items:center;flex-wrap:wrap;font-size:13px}.lv-b{display:inline-block;padding:2px 9px;border-radius:999px;background:#eef1f6;color:#5d6b85;font-weight:600;font-size:12px}.lv-b.on{background:#e6f6ec;color:#1d7a46}.lv-b.op{background:#fff3df;color:#8a5a00}
  .lv-q{margin:8px 0 6px;font-size:15px;line-height:1.4;overflow-wrap:anywhere}.lv-a{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}.lv-a form{margin:0}
  .oc{display:flex;gap:6px;flex-wrap:wrap}.oc span{display:inline-flex;gap:4px;align-items:center;padding:3px 9px;border-radius:8px;font-size:12.5px;font-weight:600;background:#f1f4f9;color:#3a4766}
  .oc .ord{background:#e3f6ec;color:#0c7a45}.oc .lik{background:#eef6e9;color:#4b7a1a;border:1px dashed #b9d9a3}.oc .lead{background:#e6efff;color:#1d5fb4}.oc .clk{background:#fff2df;color:#8a5a00}.oc .rep{background:#fde9e7;color:#b3261e}.oc .rep.g{background:#e3f6ec;color:#0c7a45}
  .lt-leg{font-size:12.5px;color:var(--muted);line-height:1.6;margin:10px 0 0}.lt-leg b{color:#26324a}
  .dl{display:grid;gap:10px;max-width:860px}.msg{padding:10px 14px;border-radius:14px;font-size:14.5px;line-height:1.55;white-space:pre-wrap;word-break:break-word}
  .msg.q{background:#2a78d6;color:#fff;justify-self:end;border-bottom-right-radius:4px;max-width:80%}.msg.a{background:#f1f4f9;color:#0f1b33;border-bottom-left-radius:4px;max-width:94%}.msg small{display:block;opacity:.7;font-size:11.5px;margin-top:4px}.msg.a.op{border-left:3px solid #1d9a55}
  a.lk{color:#0a5bd8;text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere}a.lk:hover{color:#0848ad}.lkt{display:inline-block;padding:0 6px;border-radius:6px;background:#e6efff;color:#0a4bb4;font-size:.9em;font-weight:600;text-decoration:none;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom}.msg.q a.lk{color:#fff}.msg.q .lkt{background:rgba(255,255,255,.22);color:#fff}
  .fx{margin-top:8px;white-space:normal}.fx>summary{cursor:pointer;display:inline-flex;gap:6px;align-items:center;font-size:13px;font-weight:700;color:#b3261e;list-style:none;padding:5px 10px;border:1px solid #f0c9c4;border-radius:999px;background:#fff}.fx>summary::-webkit-details-marker{display:none}.fx[open]>summary{background:#fde9e7}
  .fx form{margin-top:10px;padding:12px;border:1px dashed #cfd8e8;border-radius:12px;background:#fff;display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(160px,1fr))}.fx form label{font-size:12.5px;color:#5d6b85;display:block;margin:0 0 3px}.fx form input,.fx form select,.fx form textarea{width:100%}.fx form .w{grid-column:1/-1}
  .rs{display:inline-flex;gap:6px;align-items:center;margin-top:8px;font-size:12.5px;white-space:normal}.rs .badge{white-space:nowrap;flex:none}
  .og{display:grid;gap:8px}.og>div{display:grid;grid-template-columns:150px 1fr;gap:4px 12px;font-size:14px;align-items:baseline}.og>div>span:first-child{color:#5d6b85}
  @media(max-width:560px){.og>div{grid-template-columns:1fr}.lv-q{font-size:14.5px}.msg.q{max-width:92%}}
  .lt-tw{overflow:visible}table.lt{width:100%;border-collapse:collapse}table.lt th{text-align:left;font-size:12.5px;color:#5d6b85;font-weight:700;padding:8px 10px;border-bottom:1px solid #e3e8f2;white-space:nowrap}
  table.lt td{padding:10px;border-bottom:1px solid #eef1f6;vertical-align:top;font-size:14px;color:#0f1b33}table.lt tr.hl td{background:#f2f7ff}table.lt td.t{white-space:nowrap;font-size:13px}table.lt td.t .lv-b{margin-top:4px}
  table.lt td.fq{max-width:420px;overflow-wrap:anywhere}table.lt td.fq .oc{margin-top:6px}table.lt td.n{white-space:nowrap}table.lt td.ac{white-space:nowrap;text-align:right}
  .ra{display:inline-flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;align-items:flex-start}.ra form{margin:0}.ra .btn.sm{padding:6px 11px}
  .pop{position:relative;display:inline-block;text-align:left}.pop>summary{list-style:none;cursor:pointer}.pop>summary::-webkit-details-marker{display:none}
  .pop>div{position:absolute;right:0;top:calc(100% + 6px);z-index:40;width:320px;background:#fff;border:1px solid #d6deeb;border-radius:14px;box-shadow:0 12px 32px rgba(15,27,51,.18);padding:14px;white-space:normal;color:#0f1b33;font-size:13.5px}
  .pop>div form,.lt-fm form{display:grid;gap:8px;margin:8px 0 0}.pop>div label,.lt-fm label{font-size:12px;color:#5d6b85;display:block;margin:0 0 2px}.pop>div input,.pop>div textarea,.lt-fm input{width:100%;padding:8px 10px;min-height:0}.two{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .btn.sold{background:#0c7a45;border-color:#0c7a45;color:#fff}.btn.lead{background:#1d5fb4;border-color:#1d5fb4;color:#fff}.pop .x{font-size:12px;color:#5d6b85}
  .lt-tot{margin:2px 0 14px;padding:10px 14px;border-radius:12px;background:#f3fbf6;border:1px solid #bfe6cf;font-size:14px;color:#0f1b33}
  @media(max-width:860px){table.lt thead{display:none}table.lt,table.lt tbody,table.lt tr,table.lt td{display:block;width:auto}table.lt tr{border:1px solid #e3e8f2;border-radius:14px;padding:6px 4px;margin-bottom:10px;background:#fff}
    table.lt td{border:0;padding:5px 10px}table.lt td.ac{text-align:left;white-space:normal}.ra{justify-content:flex-start}table.lt td.fq{max-width:none}table.lt td.n:before{content:'Сообщений: ';color:#5d6b85}
    table.lt td.t{display:flex;gap:8px;align-items:center;flex-wrap:wrap}table.lt td.t .lv-b{margin:0}.pop{position:static}.pop>div{position:static;width:auto;margin-top:8px;box-shadow:none}}
  </style>`;

  // dialog outcomes -> badges
  const chips = d => {
    const out = [];
    const mk = d.mark || {};
    if (mk.sold) out.push(`<span class=ord title="Отметил менеджер магазина${mk.by_who ? ': ' + esc(mk.by_who) : ''}">✓ Продано${mk.verified ? ' · ' + rub(mk.osum) + ' (сверено с ABCP)' : mk.s ? ' · ' + rub(mk.s) : ''}${mk.order_id ? ' · заказ №' + esc(mk.order_id) : ''}</span>`);
    for (const o of (d.orders || []).filter(o => !mk.sold || o.order_id !== mk.order_id)) out.push(`<span class=ord title="Заказ привязан к этому покупателю (тот же браузер или контакт)">✓ Заказ №${esc(o.order_id)} · ${rub(o.s)}</span>`);
    if (!(d.orders || []).length && !mk.sold) for (const o of d.likely || []) out.push(`<span class=lik title="Заказ без привязки к покупателю, но с артикулом из ответа консультанта, через ${o.hours} ч">≈ Вероятно заказ №${esc(o.order_id)} · ${rub(o.s)}</span>`);
    if (d.lead) out.push(`<span class=lead>📇 ${mk.lead_id && mk.lead_id == d.lead.id && /менеджер/.test(d.lead.status || '') ? 'Заявка менеджера' : 'Оставил ' + (d.lead.phone ? 'телефон' : d.lead.email ? 'почту' : 'контакт')} №${d.lead.id}</span>`);
    if ((d.buys || []).length) out.push(`<span class=clk>🛒 «Купить» ×${d.buys.length}</span>`);
    else if (d.clicks) out.push(`<span class=clk>👆 Клик по товару ×${d.clicks}</span>`);
    for (const r of d.reports || []) { const [t, c] = RST[r.status] || [r.status, 'o']; out.push(`<span class="rep${c === 'g' ? ' g' : ''}">⚠ Корректировка №${r.id}: ${t}</span>`); }
    return out.length ? `<div class=oc>${out.join('')}</div>` : '';
  };
  const actions = (s, x, tk, full) => (tk ? `<a class="btn sm" href="${esc(tk.url)}" target=_blank rel=noopener>Открыть переписку</a><form method=post action=/lk/live/release><input type=hidden name=shop value="${esc(s.k12)}"><input type=hidden name=v value="${esc(x.visitor)}"><button class="btn ghost sm">Вернуть автопилоту</button></form>`
    : x.real === false ? '' : `<form method=post action=/lk/live/take target=_blank><input type=hidden name=shop value="${esc(s.k12)}"><input type=hidden name=v value="${esc(x.visitor)}"><button class="btn sm">Вмешаться</button></form>`)
    + (full ? `<a class="btn ghost sm" href="/lk/live/dialog?shop=${encodeURIComponent(s.k12)}&v=${encodeURIComponent(x.visitor)}">Весь диалог · неверный подбор</a>` : '');
  const hid = (s, x, back) => `<input type=hidden name=shop value="${esc(s.k12)}"><input type=hidden name=v value="${esc(x.visitor)}"><input type=hidden name=back value="${esc(back)}">`;
  const leadForm = (s, x, back) => { const L = x.lead, mk = x.mark || {};
    return (L ? `<b>📇 Заявка №${L.id}</b> · ${esc(tmL(L.at))}<div class=x>${L.phone ? 'есть телефон' : ''}${L.phone && L.email ? ', ' : ''}${L.email ? 'есть почта' : ''}${!L.phone && !L.email ? 'контакт не оставлен' : ''}${L.status ? ' · ' + esc(L.status) : ''} · <a href=/lk/leads>все заявки</a></div>`
      : `<b>Создать заявку из диалога</b><div class=x>Попадёт в «Заявки покупателей». Товары из ответов консультанта подставим сами.</div>`)
      + `<form method=post action=/lk/live/lead>${hid(s, x, back)}${L ? '' : `<div class=two><div><label>Имя</label><input name=name maxlength=60></div><div><label>Телефон</label><input name=phone maxlength=40 inputmode=tel placeholder="+7…"></div></div><div><label>Почта</label><input name=email maxlength=120 inputmode=email></div><div><label>Что нужно</label><input name=wanted maxlength=300 placeholder="${esc(String(x.first_q || '').slice(0, 80))}"></div>`}
      <div class=two><div><label>Заказ № (ABCP/ваш)</label><input name=order_id maxlength=40 value="${esc(mk.order_id || '')}"></div><div><label>Сумма, ₽</label><input name=sum inputmode=decimal maxlength=12 value="${mk.s ? esc(String(mk.s)) : ''}"></div></div>
      <button class="btn sm lead">${L ? 'Привязать к заказу' : 'Создать заявку'}</button></form>`; };
  const soldForm = (s, x, back) => { const mk = x.mark || {};
    return (mk.sold ? `<b>✓ Продано</b>${mk.verified ? ` · ${rub(mk.osum)} по ABCP` : mk.s ? ' · ' + rub(mk.s) : ''}<div class=x>${mk.by_who ? 'отметил ' + esc(mk.by_who) + ' · ' : ''}${esc(tmL(mk.sold_at))}${mk.order_id && !mk.verified ? ' · заказ №' + esc(mk.order_id) + ' в ABCP пока не найден' : ''}</div>` : `<b>Отметить продажу</b><div class=x>Покупатель купил после разговора с консультантом. Номер заказа — если знаете: сверим сумму с ABCP.</div>`)
      + `<form method=post action=/lk/live/mark>${hid(s, x, back)}<input type=hidden name=sold value=1><div class=two><div><label>Сумма, ₽</label><input name=sum inputmode=decimal maxlength=12 value="${mk.s ? esc(String(mk.s)) : ''}"></div><div><label>Заказ №</label><input name=order_id maxlength=40 value="${esc(mk.order_id || '')}"></div></div><div><label>Комментарий</label><input name=note maxlength=300 value="${esc(mk.note || '')}" placeholder="например: забрал в магазине"></div>
      <button class="btn sm sold">${mk.sold ? 'Сохранить' : '✓ Продано'}</button></form>${mk.sold ? `<form method=post action=/lk/live/mark>${hid(s, x, back)}<input type=hidden name=sold value=0><button class="btn ghost sm">Снять отметку</button></form>` : ''}`; };
  const shopSelect = (list, shop, extra) => list.length > 1 ? `<div><label>Магазин</label><select name=shop onchange=this.form.submit()>${list.map(s => `<option value="${esc(s.k12)}"${s.k12 === shop.k12 ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>` : `<input type=hidden name=shop value="${esc(shop.k12)}">`;

  // ---------- list ----------
  app.get('/lk/live', requireUser, async (req, res, next) => { try {
    const u = req.user, { list, shop } = pickShop(u, req.query.shop);
    if (!shop) return res.send(layout('Живые диалоги', `<div class=card><div class=empty><div class=ei>💬</div><h2>Диалоги появятся после подключения консультанта</h2><p class=muted>Здесь видно, с кем консультант разговаривает на вашем сайте, что из разговора вышло (клики, заявки, заказы), и можно вмешаться в любой диалог.</p><p><a class="btn grad" href=/lk/consultant>Подключить консультанта</a></p></div></div>`, u, '/lk/live'));
    const per = PERIODS.some(p => p[0] === req.query.p) ? req.query.p : (req.query.from || req.query.to) ? 'c' : '7';
    const today = ymd(Date.now());
    const okD = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : '';
    let to = per === 'c' ? okD(req.query.to) || today : today, from = per === 'c' ? okD(req.query.from) || ymd(Date.now() - 6 * 864e5) : ymd(Date.now() - (Number(per) - 1) * 864e5);
    if (from > to) [from, to] = [to, from];
    const sq = String(req.query.q || '').trim().slice(0, 80), f = FLT.some(x => x[0] === req.query.f) ? req.query.f : '', off = Math.max(0, Number(req.query.o) || 0), hl = String(req.query.v || '');
    const [d, t] = await Promise.all([ks('live-list?' + new URLSearchParams({ shop: shop.k12, from, to, q: sq })), ks('takeovers?shop=' + encodeURIComponent(shop.k12))]);
    const taken = new Map(((t && t.rows) || []).map(x => [x.visitor, x])), now = Date.now();
    let rows = (d && d.rows) || [];
    for (const x of taken.values()) if (!rows.some(r => r.visitor === x.visitor)) rows.unshift({ visitor: x.visitor, real: true, last_at: x.last_client_at || x.at, n: 0, last_q: 'диалог у менеджера', orders: [], likely: [], reports: [], buys: [] });
    const isNow = x => now - new Date(x.last_at) < 15 * 60e3;
    const test = { '': () => true, now: x => isNow(x) && !taken.has(x.visitor), op: x => taken.has(x.visitor), sold: x => x.mark && x.mark.sold, order: x => (x.orders || []).length, likely: x => !(x.orders || []).length && (x.likely || []).length, lead: x => !!x.lead, click: x => x.clicks || (x.buys || []).length, report: x => (x.reports || []).length };
    for (const k of ['sold', 'order', 'likely', 'lead', 'click']) { const f0 = test[k]; test[k] = x => !x.staff && f0(x); }   // store staff only appear under "All", same as in the summary
    const cnt = Object.fromEntries(FLT.map(([k]) => [k, rows.filter(test[k]).length]));
    const shown = rows.filter(test[f]), page = shown.slice(off, off + 40);
    const sm = (d && d.summary) || {}, D = sm.dialogs || 0;
    const q = o => '/lk/live?' + new URLSearchParams(Object.assign({ shop: shop.k12 }, per === 'c' ? { from, to } : { p: per }, sq ? { q: sq } : {}, f ? { f } : {}, o)).toString();
    const sum = `<div class=lt-sum>
      <div class=tile><div class=k>Диалогов</div><div class=v>${n0(D)}</div><div class=s>${per === 'c' ? esc(from.split('-').reverse().join('.')) + ' — ' + esc(to.split('-').reverse().join('.')) : 'за ' + PERIODS.find(p => p[0] === per)[1].toLowerCase()}</div></div>
      <div class=tile><div class=k>Клик по товару / «Купить»</div><div class=v>${n0(sm.clicks)}</div><div class=s>${pct(sm.clicks, D)} диалогов</div></div>
      <div class=tile><div class=k>Заявки</div><div class=v>${n0(sm.leads)}</div><div class=s>${pct(sm.leads, D)}${sm.leadsMgr ? ' · из них менеджером ' + n0(sm.leadsMgr) : ' · контакт в чате'}</div></div>
      <div class="tile g"><div class=k>Продано (отметил менеджер)</div><div class=v>${n0(sm.marked)}</div><div class=s>${rub(sm.markedSum)}</div></div>
      <div class="tile g"><div class=k>Заказы${sm.orderTrack === 'abcp' ? ' в ABCP' : ''}</div><div class=v>${n0(sm.orders)}</div><div class=s>${rub(sm.ordersSum)} · тот же покупатель</div></div>
      <div class=tile><div class=k>Вероятные продажи</div><div class=v>${n0(sm.likely)}</div><div class=s>≈ ${rub(sm.likelySum)}</div></div></div>
      <div class=lt-tot>Итого продаж из диалогов: <b>${n0(sm.sales)}</b> на <b>${rub(sm.salesSum)}</b> <span class=muted>(отмечено менеджером + подтверждённые заказы, без двойного счёта; вероятные — отдельно${sm.staff ? '; диалоги сотрудников магазина (' + n0(sm.staff) + ') в сводку не входят' : ''})</span></div>`;
    const legend = `<p class=lt-leg>Уровни уверенности: <b>👆 клик</b> — покупатель нажал на товар в окне; <b>📇 заявка</b> — оставил телефон или почту в чате; <b>≈ вероятно</b> — в ${sm.orderTrack === 'abcp' ? 'ABCP' : 'магазине'} есть заказ с тем же редким артикулом, что назвал консультант, в течение 48 ч, но покупатель не опознан; <b>✓ продано</b> — отметил менеджер кнопкой «Продано» или в заявке (если указан номер заказа — сумма сверяется с ABCP); <b>✓ заказ</b> — заказ оформлен тем же покупателем (тот же браузер или его почта/телефон в ABCP), засчитывается один раз.${sm.orderTrack === 'abcp' ? '' : ' Заказы считаются, если подключён учёт заказов (ABCP или код на странице «спасибо за заказ») — <a href="/lk/consultant#orders">настроить</a>.'}</p>`;
    const filters = `<form method=get action=/lk/live class=lt-flt>${shopSelect(list, shop)}
      <div class=q><label>Поиск по вопросам, ответам, артикулам</label><input name=q value="${esc(sq)}" placeholder="Например: колодки, Солярис, 2630035505, VIN"></div>
      <div class=d><label>Период</label><select name=p onchange="this.form.from.value='';this.form.to.value='';this.form.submit()">${PERIODS.map(([k, t]) => `<option value=${k}${k === per ? ' selected' : ''}>${t}</option>`).join('')}<option value=""${per === 'c' ? ' selected' : ''}>Свои даты</option></select></div>
      <div class=d><label>С</label><input type=date name=from value="${esc(from)}" max="${today}" onchange="this.form.p.value=''"></div><div class=d><label>По</label><input type=date name=to value="${esc(to)}" max="${today}" onchange="this.form.p.value=''"></div>
      ${f ? `<input type=hidden name=f value="${esc(f)}">` : ''}<div><button class=btn>Показать</button></div></form>
      <div class=lt-chips>${FLT.map(([k, t]) => `<a class="${k === f ? 'on' : ''}" href="${q({ f: k, o: '' })}">${t}<i>${n0(cnt[k])}</i></a>`).join('')}</div>`;
    const back = q({ o: off || '' }) + '&v=';
    const item = x => { const tk = taken.get(x.visitor), mk = x.mark || {}, bk = back + encodeURIComponent(x.visitor);
      const st = tk ? '<span class="lv-b op">Отвечает менеджер</span>' : isNow(x) ? '<span class="lv-b on">Идёт сейчас</span>' : '<span class=lv-b>Завершён</span>';
      const who = (x.client ? '<b>' + esc(x.client) + '</b>' : String(x.visitor).startsWith('tg') ? 'Telegram' : '<span class=muted>гость</span>') + (x.staff ? '<br><span class="lv-b" title="Почта на домене вашего сайта: в сводку не входит">сотрудник</span>' : '');
      const open = `<a class="btn ghost sm" href="/lk/live/dialog?shop=${encodeURIComponent(shop.k12)}&v=${encodeURIComponent(x.visitor)}">Открыть</a>`;
      const take = tk ? `<a class="btn sm" href="${esc(tk.url)}" target=_blank rel=noopener>Переписка</a><form method=post action=/lk/live/release><input type=hidden name=shop value="${esc(shop.k12)}"><input type=hidden name=v value="${esc(x.visitor)}"><button class="btn ghost sm" title="Вернуть автопилоту">Вернуть ИИ</button></form>`
        : x.real === false ? '' : `<form method=post action=/lk/live/take target=_blank><input type=hidden name=shop value="${esc(shop.k12)}"><input type=hidden name=v value="${esc(x.visitor)}"><button class="btn sm">Вмешаться</button></form>`;
      const pops = x.real === false ? '' : `<details class=pop><summary class="btn sm ${x.lead ? 'lead' : 'ghost'}">${x.lead ? '📇 Заявка' : 'Заявка'}</summary><div>${leadForm(shop, x, bk)}</div></details><details class=pop><summary class="btn sm ${mk.sold ? 'sold' : 'ghost'}">${mk.sold ? '✓ Продано' : 'Продано'}</summary><div>${soldForm(shop, x, bk)}</div></details>`;
      return `<tr${x.visitor === hl ? ' class=hl' : ''}><td class=t>${esc(tmL(x.last_at))}<br>${st}</td><td>${who}</td><td class=fq>${lnk(String(x.first_q || x.last_q || '').slice(0, 160))}${x.n > 1 && x.last_q && x.first_q !== x.last_q ? `<div class=muted style=font-size:12.5px;margin-top:3px>последний: «${lnk(String(x.last_q).slice(0, 110))}»</div>` : ''}${chips(x)}</td><td class=n>${x.n}${x.cards ? ` <span class=muted style=font-size:12px>· ${x.cards} тов.</span>` : ''}</td><td class=ac><div class=ra>${open}${take}${pops}</div></td></tr>`; };
    const err = !d || !d.ok;
    const listHtml = page.length ? `<div class=lt-tw><table class=lt><thead><tr><th>Когда</th><th>Посетитель</th><th>Первый вопрос</th><th>Сообщений</th><th style=text-align:right>Действия</th></tr></thead><tbody>${page.map(item).join('')}</tbody></table></div><p style=margin-top:12px;display:flex;gap:8px;flex-wrap:wrap>${off ? `<a class="btn sm ghost" href="${q({ o: Math.max(0, off - 40) })}">← Новее</a>` : ''}${shown.length > off + 40 ? `<a class="btn sm ghost" href="${q({ o: off + 40 })}">Старее →</a>` : ''}<span class=muted style=align-self:center;font-size:13px>${shown.length ? `${off + 1}–${Math.min(off + 40, shown.length)} из ${n0(shown.length)}` : ''}</span></p>`
      : `<div class=empty><div class=ei>💬</div><p>${err ? 'Диалоги сейчас не загрузились, обновите страницу через минуту.' : sq || f ? 'По этим условиям диалогов нет.' : 'За этот период диалогов не было.'}</p><p class=muted>Как только покупатель напишет в окно консультанта на сайте, разговор появится здесь.</p></div>`;
    const flash = req.query.saved ? `<div class=card><p class=ok style=margin:0>✓ ${req.query.saved === 'lead' ? 'Заявка сохранена: она в разделе <a href=/lk/leads>«Заявки покупателей»</a>.' : req.query.saved === 'unsold' ? 'Отметка «Продано» снята.' : 'Продажа отмечена, она уже в сводке.'}</p></div>` : req.query.released ? '<div class=card><p class=ok style=margin:0>✓ Диалог возвращён автопилоту: покупателю снова отвечает ИИ-консультант.</p></div>' : req.query.err ? `<div class=card><p class=err style=margin:0>${esc(req.query.err)}</p></div>` : '';
    const live = !sq && !off && (per === '1' || per === '2' || per === '7');
    res.send(layout('Живые диалоги', STYLE + flash + `<div class=card><h2 style=margin-top:0>Диалоги покупателей с консультантом</h2><p class=muted style=margin-top:0>Свежие сверху. «Вмешаться» — ИИ замолчит для этого покупателя и откроется страница переписки: пишете там, ответ приходит покупателю в окно на сайте. «Вернуть ИИ» — снова отвечает консультант. «Заявка» — создать заявку из диалога или привязать её к заказу, «Продано» — отметить продажу. В «Открыть» у каждого ответа есть «Неверный подбор»: укажите верный артикул, и мы поправим консультанта.${live ? ' Страница обновляется сама раз в 30 секунд.' : ''}</p>${sum}${filters}${legend}</div>
      <div class=card>${listHtml}</div><script>document.addEventListener('toggle',function(e){var d=e.target;if(d.classList&&d.classList.contains('pop')&&d.open)document.querySelectorAll('details.pop[open]').forEach(function(o){if(o!==d)o.open=false})},true)</script>${live ? `<script>setInterval(function(){var a=document.activeElement;if(document.hidden||(a&&/INPUT|SELECT|TEXTAREA/.test(a.tagName))||document.querySelector('details[open]'))return;location.reload()},30000)</script>` : ''}`, u, '/lk/live'));
  } catch (e) { next(e); } });

  // ---------- single dialog ----------
  app.get('/lk/live/dialog', requireUser, async (req, res, next) => { try {
    const u = req.user, { shop } = pickShop(u, req.query.shop), v = String(req.query.v || '').replace(/[^a-z0-9]/gi, '').slice(0, 40);
    if (!shop || !v || (req.query.shop && shop.k12 !== String(req.query.shop).slice(0, 12))) return res.redirect('/lk/live');
    const [d, t] = await Promise.all([ks('live-dialog?' + new URLSearchParams({ shop: shop.k12, visitor: v })), ks('takeovers?shop=' + encodeURIComponent(shop.k12))]);
    if (!d || !d.ok) return res.send(layout('Диалог', `<div class=card><p style=margin-top:0><a href="/lk/live?shop=${encodeURIComponent(shop.k12)}">← Живые диалоги</a></p><p class=err style=margin:0>Диалог сейчас не загрузился. Обновите страницу через несколько секунд.</p></div><script>setTimeout(function(){location.reload()},5000)</script>`, u, '/lk/live'));
    const rows = (d && d.rows) || [], x = (d && d.dialog) || { visitor: v, real: !/^id\d+$/.test(v), orders: [], likely: [], reports: [], buys: [] };
    const tk = ((t && t.rows) || []).find(r => r.visitor === v), bk = '/lk/live/dialog?shop=' + encodeURIComponent(shop.k12) + '&v=' + encodeURIComponent(v);
    const who = (rows.find(r => r.client) || {}).client || (v.startsWith('tg') ? 'Telegram' : 'Гость сайта');
    const repBy = new Map(); for (const r of x.reports || []) { if (r.dialog_id) repBy.set(String(r.dialog_id), (repBy.get(String(r.dialog_id)) || []).concat(r)); }
    const kinds = (d && d.kinds) || KIND;
    const fixForm = r => `<details class=fx${String(req.query.fix) === String(r.id) ? ' open' : ''}><summary>⚠ Неверный подбор / уточнить подбор</summary><form method=post action=/lk/live/report>
      <input type=hidden name=shop value="${esc(shop.k12)}"><input type=hidden name=v value="${esc(v)}"><input type=hidden name=dialog_id value="${r.id}">
      <div><label>Что не так</label><select name=kind>${Object.entries(kinds).filter(([k]) => k !== 'price').concat([['price', kinds.price || KIND.price]]).map(([k, t]) => `<option value=${k}>${esc(t)}</option>`).join('')}</select></div>
      <div><label>Верный бренд</label><input name=brand maxlength=60 placeholder="Например: PATRON"></div><div><label>Верный артикул</label><input name=number maxlength=60 placeholder="Например: PF1161"></div>
      <div class=w><label>Комментарий (что должен был ответить консультант)</label><textarea name=comment rows=2 maxlength=900 placeholder="Например: на 2.0 TDI CFHC другой фильтр, PF1161 только до 2010 года"></textarea></div>
      <div class=w><button class="btn sm">Отправить на исправление</button> <span class=muted style=font-size:12.5px>Проверим по каталогам и обучим консультанта: правка действует во всех окнах.</span></div></form></details>`;
    const repLine = r => (repBy.get(String(r.id)) || []).map(p => { const [tt, c] = RST[p.status] || [p.status, 'o']; return `<div class=rs><span class="badge ${c}">${tt}</span><span class=muted>запрос на корректировку №${p.id}${p.right_number ? ' · верный: ' + esc(p.right_number) : ''}</span></div>`; }).join('');
    // Takeover lines (buyer / "**Manager:** ...") from the log: empty bubbles are not drawn, and there is no "Wrong match" under a manager reply
    const msgs = rows.map(r => { const op = /^\*\*Менеджер:\*\*/.test(r.a || ''); return `${r.q ? `<div class="msg q">${lnk(r.q)}<small>${tmF(r.at)}${r.page ? ' · ' + lnk(r.page) : ''}</small></div>` : ''}${r.a ? `<div class="msg a${op ? ' op' : ''}" id=m${r.id}>${mdr(r.a)}<small>${op ? 'ответ менеджера' + (r.q ? '' : ' · ' + tmF(r.at)) : `${r.cards ? r.cards + ' товаров показано · ' : ''}${r.ms ? (r.ms / 1000).toFixed(1) + ' с' : ''}${r.limit_hit ? ' · упёрся в лимит' : ''}`}</small>${op ? '' : repLine(r) + fixForm(r)}</div>` : ''}`; }).join('');
    const mk = x.mark || {};
    const markRow = mk.sold ? `<div><span>✓ Продано</span><span><b>${mk.verified ? rub(mk.osum) : mk.s ? rub(mk.s) : 'сумма не указана'}</b>${mk.order_id ? ' · заказ №' + esc(mk.order_id) : ''}${mk.verified && mk.oitems ? ' · ' + esc(mk.oitems) : ''} <span class=muted>(отметил менеджер${mk.by_who ? ' ' + esc(mk.by_who) : ''}, ${esc(tmF(mk.sold_at))}${mk.verified ? '; сумма сверена с ABCP' : ''})</span></span></div>` : '';
    const orders = markRow + (x.orders || []).filter(o => !mk.sold || o.order_id !== mk.order_id).map(o => `<div><span>✓ Заказ №${esc(o.order_id)}</span><span><b>${rub(o.s)}</b> · ${esc(tmF(o.order_at))}${o.items ? ' · ' + esc(o.items) : ''} <span class=muted>(подтверждён: заказ оформил тот же покупатель${o.via === 'abcp' ? ', данные ABCP' : ', страница «спасибо за заказ»'})</span></span></div>`).join('');
    const likely = (x.orders || []).length || mk.sold ? '' : (x.likely || []).map(o => `<div><span>≈ Вероятно, заказ №${esc(o.order_id)}</span><span><b>${rub(o.s)}</b> · ${esc(tmF(o.order_at))} · ${esc(o.items || '')} <span class=muted>(артикул ${esc(o.match)} из ответа консультанта, заказ через ${String(o.hours).replace('.', ',')} ч; покупатель не опознан — это вероятность, не факт)</span></span></div>`).join('');
    const buys = (x.buys || []).length ? `<div><span>🛒 Нажал «Купить»</span><span>${x.buys.map(b => esc([b.brand, b.num].filter(Boolean).join(' ') || b.title || 'товар') + (b.price ? ' · ' + esc(b.price) + (/\d$/.test(String(b.price)) ? ' ₽' : '') : '')).join('; ')}</span></div>` : '';
    const outcome = `<div class=og>${orders}${likely}${x.lead ? `<div><span>📇 Заявка</span><span>оставил ${x.lead.phone ? 'телефон' : ''}${x.lead.phone && x.lead.email ? ' и ' : ''}${x.lead.email ? 'почту' : ''}${!x.lead.phone && !x.lead.email ? 'контакт' : ''} · ${esc(tmF(x.lead.at))} · <a href=/lk/leads>в заявках покупателей</a></span></div>` : ''}${buys}${x.clicks && !(x.buys || []).length ? `<div><span>👆 Клики по товарам</span><span>${x.clicks} — переходил к товару из окна</span></div>` : ''}${!orders && !likely && !x.lead && !buys && !x.clicks ? '<div><span>Итог</span><span class=muted>Пока без кликов, заявки и заказа.</span></div>' : ''}</div>`;
    const st = tk ? '<span class="lv-b op">Отвечает менеджер</span>' : rows.length && Date.now() - new Date(rows[rows.length - 1].at) < 15 * 60e3 ? '<span class="lv-b on">Идёт сейчас</span>' : '<span class=lv-b>Завершён</span>';
    const flash = req.query.saved ? `<div class=card><p class=ok style=margin:0>✓ ${req.query.saved === 'lead' ? 'Заявка сохранена: она в разделе <a href=/lk/leads>«Заявки покупателей»</a>.' : req.query.saved === 'unsold' ? 'Отметка «Продано» снята.' : 'Продажа отмечена.'}</p></div>` : req.query.rep ? `<div class=card><p class=ok style=margin:0>✓ Запрос на корректировку №${esc(req.query.rep)} принят. Проверим подбор по каталогам и исправим консультанта; статус виден здесь и в разделе <a href=/lk/match-reports>«Неверный подбор»</a>.</p></div>` : req.query.err ? `<div class=card><p class=err style=margin:0>${esc(req.query.err)}</p></div>` : '';
    res.send(layout('Диалог', STYLE + flash + `<div class=card><p style=margin-top:0><a href="/lk/live?shop=${encodeURIComponent(shop.k12)}&v=${encodeURIComponent(v)}">← Живые диалоги</a></p><div class=lv-h style=font-size:14px>${st}<span class=muted>${rows.length} сообщ.${rows.length ? ' · ' + tmF(rows[0].at) + ' — ' + tmF(rows[rows.length - 1].at) : ''}</span></div><h2 style=margin:8px 0 4px>${esc(who)}</h2>${rows[0] && rows[0].page ? `<p class=muted style=margin:0;overflow-wrap:anywhere>Страница: ${lnk(rows[0].page)}</p>` : ''}<div class=lv-a>${actions(shop, x, tk, false)}</div></div>
      <div class=card><h3 style=margin-top:0>Что вышло из диалога</h3>${outcome}${x.real === false ? '' : `<div class="grid g2" style=margin-top:14px><div class="tile lt-fm" id=lead style=font-size:13.5px>${leadForm(shop, x, bk)}</div><div class="tile lt-fm" id=sold style=font-size:13.5px>${soldForm(shop, x, bk)}</div></div>`}</div>
      <div class=card><h3 style=margin-top:0>Переписка</h3><p class=muted style=margin-top:0>Если консультант подобрал не то — нажмите «Неверный подбор» под его ответом и укажите верный артикул.</p><div class=dl>${msgs || '<p class=muted>Диалог не найден.</p>'}</div></div>`, u, '/lk/live'));
  } catch (e) { next(e); } });

  // ---------- actions ----------
  const own = (req, res, back) => { const { shop } = pickShop(req.user, req.body && req.body.shop); if (!shop || shop.k12 !== String((req.body && req.body.shop) || '').slice(0, 12)) { res.redirect(back); return null; } return shop; };
  app.post('/lk/live/report', requireUser, async (req, res) => {
    const shop = own(req, res, '/lk/live'); if (!shop) return;
    const b = req.body || {}, v = String(b.v || '').replace(/[^a-z0-9]/gi, '').slice(0, 40), back = '/lk/live/dialog?shop=' + encodeURIComponent(shop.k12) + '&v=' + encodeURIComponent(v);
    const j = await ks('reports/create', { shop: shop.k12, dialog_id: Number(b.dialog_id) || 0, kind: String(b.kind || ''), brand: String(b.brand || ''), number: String(b.number || ''), comment: String(b.comment || ''),
      by: (req.user.company || req.user.name || req.user.email || '') + (isAdmin(req.user) ? ' (админ ALPARTA)' : '') });
    if (!j || !j.ok) return res.redirect(back + '&fix=' + (Number(b.dialog_id) || 0) + '&err=' + encodeURIComponent((j && j.error) || 'Не получилось отправить') + '#m' + (Number(b.dialog_id) || 0));
    console.log('[livetab] корректировка подбора №' + j.id, shop.k12, req.user.email);
    res.redirect(back + '&rep=' + j.id + '#m' + (Number(b.dialog_id) || 0));
  });
  const backTo = (b, s, ok) => { let u = String((b && b.back) || ''); if (!/^\/lk\/live(\/dialog)?\?/.test(u)) u = '/lk/live?shop=' + encodeURIComponent(s.k12); return u + (u.includes('?') ? '&' : '?') + ok; };
  const byWho = u => (u.name || u.company || u.email || '') + (isAdmin(u) ? ' (админ ALPARTA)' : '');
  app.post('/lk/live/mark', requireUser, async (req, res) => {
    const shop = own(req, res, '/lk/live'); if (!shop) return;
    const b = req.body || {}, sold = String(b.sold) !== '0';
    const j = await ks('live-mark', { shop: shop.k12, visitor: String(b.v || ''), sold, sum: String(b.sum || ''), order_id: String(b.order_id || ''), note: String(b.note || ''), by: byWho(req.user) });
    console.log('[livetab] продано', sold ? 'да' : 'снято', shop.k12, req.user.email, j && j.ok ? '' : 'ОШИБКА');
    res.redirect(backTo(b, shop, j && j.ok ? 'saved=' + (sold ? 'sold' : 'unsold') : 'err=' + encodeURIComponent((j && j.error) || 'Не получилось сохранить')));
  });
  app.post('/lk/live/lead', requireUser, async (req, res) => {
    const shop = own(req, res, '/lk/live'); if (!shop) return;
    const b = req.body || {};
    const j = await ks('live-lead', { shop: shop.k12, visitor: String(b.v || ''), name: String(b.name || ''), phone: String(b.phone || ''), email: String(b.email || ''), wanted: String(b.wanted || ''), order_id: String(b.order_id || ''), sum: String(b.sum || ''), by: byWho(req.user) });
    console.log('[livetab] заявка из диалога', shop.k12, req.user.email, j && j.ok ? '№' + j.id : 'ОШИБКА');
    res.redirect(backTo(b, shop, j && j.ok ? 'saved=lead' : 'err=' + encodeURIComponent((j && j.error) || 'Не получилось сохранить заявку')));
  });
  app.post('/lk/live/take', requireUser, async (req, res) => {
    const shop = own(req, res, '/lk/live'); if (!shop) return;
    const v = String((req.body && req.body.v) || ''); if (!/^[a-z0-9]{4,40}$/i.test(v)) return res.redirect('/lk/live');
    const j = await ks('takeover', { key: shop.key, visitor: v, by: req.user.name || req.user.email });
    if (!j || !j.ok || !j.url) return res.redirect('/lk/live?shop=' + encodeURIComponent(shop.k12) + '&err=' + encodeURIComponent((j && j.error) || 'Не получилось подключиться'));
    console.log('[live] вмешался', req.user.email, shop.k12, v.slice(0, 8));
    res.redirect(j.url);
  });
  app.post('/lk/live/release', requireUser, async (req, res) => {
    const shop = own(req, res, '/lk/live'); if (!shop) return;
    const v = String((req.body && req.body.v) || '');
    if (/^[a-z0-9]{4,40}$/i.test(v)) await ks('release', { key: shop.key, visitor: v });
    res.redirect('/lk/live?shop=' + encodeURIComponent(shop.k12) + '&released=1');
  });
  // summary for the statistics page (aggregates only)
  async function summary(k12, days) { const j = await ks('live-list?' + new URLSearchParams({ shop: k12, from: ymd(Date.now() - (days - 1) * 864e5), to: ymd(Date.now()), summary: 1 })); return j && j.ok ? j.summary : null; }
  return { summary };
};
