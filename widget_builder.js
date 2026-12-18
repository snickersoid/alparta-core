// Consultant widget builder v2.
// Live preview = the real widget.js in an iframe (data-preview mode), so it never diverges from what buyers will see.
// Everything new is off by default: a shop that has not touched the new settings gets exactly the previous widget.
// theme fields: dark, font, icon, logo, size, login, fx { anim, counter, typing, sound, tipHours, tipLife, tipRepeat, tipMax, auto {on,sec,mobile}, show {sec,scroll,exit,pages[]} }.
const fs = require('fs');
const { execFile } = require('child_process');

module.exports = function init(ctx) {
  const { readJson, SHOPS, SECRETS, EGRESS, publicHost, limited } = ctx;
  const NCHIP = 12, NPT = 10;

  // ---------- saving ----------
  function saveDesign(shop, b, canLogin) {
    const txt = (k, n) => String(b[k] || '').replace(/[<>]/g, '').trim().slice(0, n);
    const col = (k, d) => /^#[0-9a-f]{6}$/i.test(b[k] || '') ? b[k] : d;
    const num = (k, lo, hi, d) => { const x = Number(b[k]); return Number.isFinite(x) && String(b[k]).trim() !== '' ? Math.max(lo, Math.min(hi, Math.round(x))) : d; };
    const pth = u => { u = String(u || '').trim(); if (!u) return ''; try { if (/^https?:/i.test(u)) { const x = new URL(u); u = x.pathname + x.search; } } catch { return ''; } return u.startsWith('/') ? u.slice(0, 120) : '/' + u.slice(0, 119); };
    const th = shop.theme || (shop.theme = {});
    Object.assign(th, { button: txt('button', 40) || 'AI-помощник подбора', badge: txt('badge', 6), btnColor: col('btnColor', th.btnColor || '#0a5bd8'), btnColor2: col('btnColor2', th.btnColor2 || '#0a5bd8'),
      radius: num('radius', 0, 30, th.radius), shine: !!b.shine, right: num('right', 0, 400, 20), bottom: num('bottom', 0, 400, 20), title: txt('title', 50) || 'AI-помощник подбора', color: col('color', th.color || '#0a5bd8'),
      greeting: txt('greeting', 400), teaserTitle: txt('teaserTitle', 60), teaser: txt('teaser', 200), teaserDelay: num('teaserDelay', 0, 120, 7) });
    th.chips = []; for (let i = 0; i < NCHIP; i++) { const t = txt('chip_t' + i, 30), u = pth(b['chip_u' + i]); if (t && u) th.chips.push([u, t]); }
    th.pageTeasers = []; for (let i = 0; i < NPT; i++) { const u = pth(b['pt_u' + i]), t = txt('pt_t' + i, 60), x = txt('pt_x' + i, 200); if (u && (t || x)) th.pageTeasers.push([u, t, x, num('pt_d' + i, 0, 120, 3)]); }
    if (!th.badge) delete th.badge;
    if (th.radius == null) delete th.radius;
    if (!(shop.origins || []).includes('https://alparta.ru')) shop.origins = (shop.origins || []).concat(['https://alparta.ru']);
    if (!b._v2) return;   // the old form does not know the new fields
    // ---- v2 ----
    if (b.dark) th.dark = true; else delete th.dark;
    if (b.side === 'left') th.side = 'left'; else delete th.side;   // MAXFIX: button in the left corner
    const font = txt('font', 60).replace(/[^\w \-,"'А-Яа-яЁё]/g, '').trim(); if (font.length >= 2) th.font = font; else delete th.font;
    const icon = String(b.icon || ''); if (/^(bolt|wrench|search|gear|logo)$/.test(icon)) th.icon = icon; else delete th.icon;
    const logo = String(b.logo || '').trim(); if (/^https:\/\/[^\s"'<>]{4,300}$/.test(logo)) th.logo = logo; else delete th.logo;
    if (th.icon === 'logo' && !th.logo) delete th.icon;
    if (b.size === 'l') th.size = 'l'; else delete th.size;
    if (canLogin) { if (b.login) th.login = true; else th.login = false; } else th.login = false;
    const fx = {};
    if (/^(pulse|glow|bounce)$/.test(b.fx_anim || '')) fx.anim = b.fx_anim;
    if (b.fx_counter) fx.counter = true;
    if (b.fx_typing) fx.typing = true;
    if (b.fx_sound) fx.sound = true;
    const tipHours = num('fx_tipHours', 0, 720, 0); if (tipHours > 0) fx.tipHours = tipHours;
    const tipLife = num('fx_tipLife', 0, 120, 0); if (tipLife > 0) fx.tipLife = tipLife;
    const tipRepeat = num('fx_tipRepeat', 0, 900, 0); if (tipRepeat > 0) fx.tipRepeat = tipRepeat; const tipMax = num('fx_tipMax', 1, 10, 0); if (tipMax > 0) fx.tipMax = tipMax;
    if (b.fx_auto) fx.auto = { on: true, sec: num('fx_autoSec', 1, 120, 5), mobile: !!b.fx_autoMobile };
    const show = {}; const ss = num('fx_sec', 0, 600, 0), sc = num('fx_scroll', 0, 100, 0);
    if (ss > 0) show.sec = ss; if (sc > 0) show.scroll = sc; if (b.fx_exit) show.exit = true;
    const pages = String(b.fx_pages || '').split(/[\r\n,]+/).map(pth).filter(Boolean).slice(0, 20); if (pages.length) show.pages = pages;
    if (Object.keys(show).length) fx.show = show;
    if (Object.keys(fx).length) th.fx = fx; else delete th.fx;
  }

  // ---------- form ----------
  const PRESETS = [
    { id: 'classic', n: 'Классика', d: 'Синий, строгий', v: { color: '#0a5bd8', btnColor: '#0a5bd8', btnColor2: '#18b0f5', radius: 14, shine: false, dark: false, icon: '' } },
    { id: 'neon', n: 'Неон', d: 'Тёмное окно, свечение', v: { color: '#0d1020', btnColor: '#00d4ff', btnColor2: '#ff2bd6', radius: 22, shine: true, dark: true, icon: 'bolt' } },
    { id: 'minimal', n: 'Минимал', d: 'Чёрное на белом', v: { color: '#111827', btnColor: '#111827', btnColor2: '#374151', radius: 10, shine: false, dark: false, icon: '' } },
    { id: 'dark', n: 'Тёмный', d: 'Ночной режим', v: { color: '#1e293b', btnColor: '#3b82f6', btnColor2: '#6366f1', radius: 16, shine: false, dark: true, icon: '' } },
    { id: 'service', n: 'Автосервис', d: 'Графит и оранжевый', v: { color: '#23272f', btnColor: '#ff7a18', btnColor2: '#ffb000', radius: 8, shine: true, dark: false, icon: 'wrench' } },
    { id: 'premium', n: 'Премиум', d: 'Чёрный и золото', v: { color: '#17130c', btnColor: '#d4af37', btnColor2: '#8a6d1f', radius: 28, shine: true, dark: true, icon: '' } },
    { id: 'sport', n: 'Спорт', d: 'Красный, резкий', v: { color: '#15171b', btnColor: '#e10600', btnColor2: '#ff4d2e', radius: 6, shine: false, dark: false, icon: 'bolt' } },
    { id: 'eco', n: 'Эко', d: 'Зелёный, мягкий', v: { color: '#0f5132', btnColor: '#16a34a', btnColor2: '#84cc16', radius: 20, shine: false, dark: false, icon: '' } },
    { id: 'ocean', n: 'Океан', d: 'Бирюзовый градиент', v: { color: '#0b3b5c', btnColor: '#0ea5e9', btnColor2: '#14b8a6', radius: 18, shine: true, dark: false, icon: 'search' } },
    { id: 'sunset', n: 'Закат', d: 'Оранжевый в розовый', v: { color: '#7c2d12', btnColor: '#f97316', btnColor2: '#ec4899', radius: 24, shine: true, dark: false, icon: '' } },
    { id: 'violet', n: 'Лаванда', d: 'Фиолетовый, яркий', v: { color: '#5b21b6', btnColor: '#8b5cf6', btnColor2: '#d946ef', radius: 20, shine: false, dark: false, icon: '' } },
    { id: 'steel', n: 'Сталь', d: 'Серый, деловой', v: { color: '#334155', btnColor: '#475569', btnColor2: '#0f766e', radius: 12, shine: false, dark: false, icon: 'gear' } }
  ];

  const CSS = `<style>
#bz{--bzl:var(--line,#e3e8f2)}
#bz .bz-grid{display:grid;grid-template-columns:minmax(0,1fr) 520px;gap:24px;align-items:start}
#bz .bz-left,#bz .bz-prev{min-width:0}@media(max-width:1180px){#bz .bz-grid{grid-template-columns:minmax(0,1fr)}#bz .bz-prev{order:-1;position:static!important}}
#bz details.bz-s{border:1px solid var(--bzl);border-radius:14px;margin:0 0 12px;background:#fff}
#bz details.bz-s>summary{cursor:pointer;list-style:none;padding:14px 16px;font-weight:800;font-size:16px;display:flex;align-items:center;gap:10px}
#bz details.bz-s>summary::-webkit-details-marker{display:none}
#bz details.bz-s>summary:after{content:"";margin-left:auto;width:8px;height:8px;border-right:2px solid #8a97ab;border-bottom:2px solid #8a97ab;transform:rotate(45deg);transition:.2s}
#bz details.bz-s[open]>summary:after{transform:rotate(-135deg)}
#bz .bz-in{padding:2px 16px 16px}
#bz .bz-tag{font-size:11px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;padding:2px 8px;border-radius:20px;background:#eef3ff;color:#0a5bd8}
#bz .bz-tag.new{background:#e8f8ef;color:#12a660}
#bz .bz-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:0 0 10px}
#bz label{display:block;font-weight:700;font-size:13px;margin:8px 0 5px}
#bz label.bz-ck{display:flex;gap:9px;align-items:flex-start;font-weight:600;margin:10px 0;cursor:pointer}
#bz label.bz-ck input{width:auto;margin-top:3px;flex:none}
#bz .bz-hint{font-size:13px;color:var(--muted,#5d6b85);margin:4px 0 8px;line-height:1.5}
#bz .bz-sub{margin:12px 0 4px;font-weight:800;font-size:14px}
#bz .bz-pr{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:10px}
#bz .bz-pc{border:2px solid var(--bzl);border-radius:14px;padding:8px;background:#fff;cursor:pointer;text-align:left;font:inherit;color:inherit;transition:.15s}
#bz .bz-pc:hover{border-color:#9db8ee;transform:translateY(-2px)}#bz .bz-pc.on{border-color:#0a5bd8;box-shadow:0 0 0 3px rgba(10,91,216,.15)}
#bz .bz-pv{position:relative;height:74px;border-radius:9px;background:#f1f4f9;overflow:hidden;margin-bottom:7px}
#bz .bz-pv i{position:absolute;left:8px;right:26px;top:8px;height:9px;border-radius:5px;opacity:.9}
#bz .bz-pv u{position:absolute;left:8px;right:40px;top:23px;height:6px;border-radius:4px;background:#cfd6e2;text-decoration:none}
#bz .bz-pv u+u{top:34px;right:56px}
#bz .bz-pv b{position:absolute;right:8px;bottom:8px;width:34px;height:20px;border-radius:12px;box-shadow:0 3px 8px rgba(0,0,0,.25)}
#bz .bz-pv.dk{background:#1b222c}#bz .bz-pv.dk u{background:#364151}
#bz .bz-pc b.n{display:block;font-size:13.5px}#bz .bz-pc small{display:block;font-size:11.5px;color:var(--muted,#5d6b85);line-height:1.3}
#bz .bz-site{border:1px dashed #9db8ee;background:#f5f9ff;border-radius:12px;padding:12px 14px}
#bz .bz-site .bz-r{display:flex;gap:8px;flex-wrap:wrap}#bz .bz-site input{flex:1;min-width:200px}
#bz .bz-sw{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}
#bz .bz-sw span{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--bzl);background:#fff;border-radius:20px;padding:3px 10px 3px 4px;font-size:12.5px}
#bz .bz-sw span i{width:20px;height:20px;border-radius:50%;border:1px solid rgba(0,0,0,.15)}
#bz .bz-pal{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:8px}
#bz .bz-pal button{border:1px solid var(--bzl);background:#fff;border-radius:12px;padding:10px;cursor:pointer;font:inherit;text-align:left}
#bz .bz-pal button:hover{border-color:#0a5bd8}
#bz .bz-pal em{display:block;height:22px;border-radius:11px;margin-bottom:6px}
#bz .bz-save{position:sticky;bottom:0;z-index:5;background:linear-gradient(0deg,#fff 70%,rgba(255,255,255,0));padding:14px 0 4px;margin-top:6px}
#bz .bz-prev{position:sticky;top:16px}
#bz .bz-bar{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
#bz .bz-seg{display:inline-flex;border:1px solid var(--bzl);border-radius:10px;overflow:hidden;background:#fff}
#bz .bz-seg button{border:0;background:#fff;padding:7px 12px;font:inherit;font-weight:700;font-size:13px;cursor:pointer;color:var(--muted,#5d6b85)}
#bz .bz-seg button.on{background:#0a5bd8;color:#fff}
#bz .bz-mini{border:1px solid var(--bzl);background:#fff;border-radius:10px;padding:7px 11px;font:inherit;font-weight:700;font-size:13px;cursor:pointer}
#bz .bz-mini:hover{border-color:#0a5bd8;color:#0a5bd8}
#bz .bz-stagebox{border:1px solid var(--bzl);border-radius:16px;background:linear-gradient(180deg,#eef2f8,#dfe6f2);padding:14px;overflow:hidden}
#bz .bz-stage{position:relative;margin:0 auto;transform-origin:top left}
#bz .bz-dev{position:absolute;inset:0;border-radius:12px;overflow:hidden;background:#fff;box-shadow:0 10px 30px rgba(0,0,0,.2)}
#bz .bz-dev.ph{border-radius:34px;border:9px solid #1b2433}
#bz .bz-dev iframe{width:100%;height:100%;border:0;display:block;background:#fff}
#bz .bz-full{position:fixed;inset:0;z-index:2147483646;background:rgba(10,20,40,.72);display:none;align-items:center;justify-content:center;padding:20px}
#bz .bz-full.on{display:flex}
#bz .bz-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;margin-top:10px}
#bz .bz-fx{border:1px solid var(--bzl);border-radius:14px;padding:14px;background:#fff}
#bz .bz-fx h4{margin:0 0 8px;font-size:15px}
#bz .bz-fx table{width:100%;border-collapse:collapse;font-size:13.5px}#bz .bz-fx td{padding:4px 0;border-bottom:1px dashed var(--bzl)}#bz .bz-fx td:last-child{text-align:right;font-weight:800}
#bz .bz-conv{font-size:26px;font-weight:800;color:#12a660;margin:4px 0 0}
#bz .bz-ot{width:100%;border-collapse:collapse;font-size:13.5px}
#bz .bz-ot th{text-align:left;font-weight:700;color:var(--muted,#5d6b85);font-size:12px;padding:4px 8px 6px 0;border-bottom:1px solid var(--bzl)}
#bz .bz-ot td{padding:7px 8px 7px 0;border-bottom:1px dashed var(--bzl);vertical-align:top}
#bz .bz-ot .r{text-align:right;white-space:nowrap}
#bz .bz-fx table.bz-ot td{padding:7px 14px 7px 0}
#bz .bz-fx table.bz-ot td:last-child{text-align:left;font-weight:400}
#bz .bz-fx table.bz-ot td.r:last-child{text-align:right;font-weight:800}
#bz .bz-fx table.bz-ot td.r{font-weight:400}
#bz .bz-wide{grid-column:1/-1;min-width:0}
#bz .bz-sc{overflow-x:auto;-webkit-overflow-scrolling:touch}
#bz .bz-sc table{min-width:520px}
#bz .bz-dlg{background:#f6f8fc;border-radius:10px;padding:10px 12px;font-size:13px}
#bz .bz-dlg p{margin:0 0 7px}#bz .bz-dlg b{color:#0a5bd8}
#bz .bz-code{background:#0f1c33;color:#dbe7ff;border-radius:10px;padding:12px;font:12.5px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-all;margin:6px 0}
#bz .bz-oset{border:1px solid var(--bzl);border-radius:14px;padding:6px 14px;margin-top:14px;background:#fff}
#bz .bz-oset summary{cursor:pointer;font-weight:800;padding:8px 0}
</style>`;

  function designHtml(key, esc, opt = {}) {
    const action = opt.action || '/lk/consultant/design', statsUrl = opt.statsUrl || '/lk/consultant/fx-stats';
    const shop = readJson(SHOPS, {})[key] || {}, th = shop.theme || {}, fx = th.fx || {}, sec = readJson(SECRETS, {});
    const canLogin = !shop.foreign || !!(sec[key] && sec[key].md5);
    const v = (k, d = '') => esc(th[k] != null ? th[k] : d);
    const chips = (th.chips || []).concat(Array(NCHIP).fill(['', ''])).slice(0, Math.min(NCHIP, Math.max(6, (th.chips || []).length + 1)));
    const pts = (th.pageTeasers || []).concat(Array(NPT).fill(['', '', '', ''])).slice(0, Math.min(NPT, Math.max(3, (th.pageTeasers || []).length + 1)));
    const color = (name, val) => `<input name=${name} type=color value="${esc(val)}" style="height:42px;padding:3px;width:100%">`;
    const ck = (name, on, label, hint) => `<label class=bz-ck><input type=checkbox name=${name} ${on ? 'checked' : ''}><span>${label}${hint ? `<span class=bz-hint style=display:block;margin:2px 0 0>${hint}</span>` : ''}</span></label>`;
    const au = fx.auto || {}, sh = fx.show || {};
    const sel = (name, cur, opts) => `<select name=${name}>${opts.map(o => `<option value="${o[0]}"${String(cur || '') === o[0] ? ' selected' : ''}>${o[1]}</option>`).join('')}</select>`;
    const pre = opt.ordPrefix || '/lk/consultant', ords = shop.orders || {}, hasAbcp = !!(sec[key] && sec[key].md5);
    const isAbcp = shop.platform ? shop.platform === 'ABCP' : (hasAbcp || (shop.paths && shop.paths['/login'] === '/personal_cabinet'));
    const cfg = { ordStats: pre + '/order-stats', ordDialog: pre + '/order-dialog', presets: PRESETS, nchip: NCHIP, stats: statsUrl, site: shop.site || '', siteStyle: opt.siteStyleUrl || '/lk/consultant/site-style', frame: '/lk/consultant/preview-frame', canLogin };
    return `${CSS}<div class=card id=design><div id=bz>
  <h2 style=margin-top:0>Конструктор окна</h2>
  <p class=muted>Выберите готовый стиль, поправьте под свой сайт и включите эффекты, которые приводят покупателей в диалог. Справа живой предпросмотр: он меняется сразу, ничего сохранять не нужно. На сайте окно обновится в течение 30 секунд после сохранения, код менять не нужно. Новые эффекты по умолчанию выключены.</p>
  <form method=post action="${esc(action)}" id=bzform><input type=hidden name=_v2 value=1>
  <div class=bz-grid><div class=bz-left>

  <details class=bz-s open><summary>Готовые стили <span class="bz-tag new">новое</span></summary><div class=bz-in>
    <p class=bz-hint>Один клик задаёт цвета, скругление, блик и тёмное или светлое окно. Тексты и эффекты не трогаем.</p>
    <div class=bz-pr id=bzpr></div>
    <div class=bz-sub>Подтянуть стили с вашего сайта</div>
    <div class=bz-site><p class=bz-hint style=margin-top:0>Заберём главные цвета, шрифт и логотип с главной страницы и предложим палитру. Вы выберете, что применить.</p>
      <div class=bz-r><input id=bzsite placeholder="https://ваш-магазин.ru" value="${esc(shop.site || '')}"><button type=button class="btn ghost" id=bzgrab>Подтянуть стили с сайта</button></div>
      <div id=bzres></div></div>
  </div></details>

  <details class=bz-s open><summary>Кнопка на сайте</summary><div class=bz-in>
    <div class=bz-row><div><label>Текст кнопки</label><input name=button maxlength=40 value="${v('button', 'AI-помощник подбора')}"></div><div><label>Значок на кнопке (надпись)</label><input name=badge maxlength=6 value="${v('badge')}" placeholder="AI"></div></div>
    <div class=bz-row><div><label>Цвет кнопки</label>${color('btnColor', th.btnColor || th.color || '#0a5bd8')}</div><div><label>Второй цвет (градиент)</label>${color('btnColor2', th.btnColor2 || th.btnColor || th.color || '#0a5bd8')}</div></div>
    <div class=bz-row><div><label>Иконка</label>${sel('icon', th.icon, [['', 'Облачко диалога'], ['bolt', 'Молния'], ['wrench', 'Гаечный ключ'], ['search', 'Лупа'], ['gear', 'Шестерёнка'], ['logo', 'Логотип сайта (ссылка ниже)']])}</div><div><label>Размер кнопки</label>${sel('size', th.size, [['', 'Обычная'], ['l', 'Крупная']])}</div></div>
    <label>Ссылка на логотип (https, квадратная картинка; подставится кнопкой «Подтянуть стили»)</label><input name=logo maxlength=300 value="${v('logo')}" placeholder="https://ваш-сайт.ru/logo.png">
    <div class=bz-row><div><label>Скругление, px</label><input name=radius type=number min=0 max=30 value="${v('radius')}" placeholder="12"></div><div style="display:flex;align-items:flex-end">${ck('shine', th.shine, 'Блик на кнопке')}</div></div>
    <div class=bz-row><div><label>Угол экрана</label>${sel('side', th.side, [['', 'Справа внизу'], ['left', 'Слева внизу']])}</div><div></div></div>
    <div class=bz-row><div><label>Отступ от края, px</label><input name=right type=number min=0 max=400 value="${v('right', 20)}"></div><div><label>Отступ снизу, px</label><input name=bottom type=number min=0 max=400 value="${v('bottom', 20)}"></div></div>
  </div></details>

  <details class=bz-s><summary>Окно диалога</summary><div class=bz-in>
    <div class=bz-row><div><label>Заголовок окна</label><input name=title maxlength=50 value="${v('title', 'AI-помощник подбора')}"></div><div><label>Цвет шапки окна</label>${color('color', th.color || '#0a5bd8')}</div></div>
    ${ck('dark', th.dark, 'Тёмное окно', 'Тёмный фон диалога, хорошо смотрится на тёмных сайтах.')}
    <label>Шрифт (как на сайте; если такого шрифта на странице нет, будет обычный)</label><input name=font maxlength=60 value="${v('font')}" placeholder="например: Roboto">
    <label>Приветствие</label><textarea name=greeting rows=3 maxlength=400>${v('greeting')}</textarea>
    <label>Быстрые кнопки в окне (подпись и адрес раздела вашего сайта)</label>${chips.map((c, i) => `<div class=bz-row style=margin-bottom:6px><div><input name=chip_t${i} maxlength=30 placeholder="Например: Доставка" value="${esc(c[1] || '')}"></div><div><input name=chip_u${i} maxlength=120 placeholder="/delivery" value="${esc(c[0] || '')}"></div></div>`).join('')}
  </div></details>

  <details class=bz-s open><summary>Как привлечь покупателя <span class="bz-tag new">новое</span></summary><div class=bz-in>
    <div class=bz-sub style=margin-top:0>Всплывающая подсказка над кнопкой</div>
    <div class=bz-row><div><label>Заголовок</label><input name=teaserTitle maxlength=60 value="${v('teaserTitle')}" placeholder="Пробью любую деталь за 10 секунд ⚡"></div><div><label>Показать через, секунд</label><input name=teaserDelay type=number min=0 max=120 value="${v('teaserDelay', 7)}"></div></div>
    <label>Текст подсказки (без текста подсказка не показывается)</label><textarea name=teaser rows=2 maxlength=200 placeholder="Номер, VIN или просто «колодки на Солярис 2018» — найду аналоги, цены и наличие.">${v('teaser')}</textarea>
    <div class=bz-row><div><label>Не показывать после закрытия, часов</label><input name=fx_tipHours type=number min=0 max=720 value="${esc(fx.tipHours || '')}" placeholder="по умолчанию до завтра"></div>
      <div><label>Прятать сама через, секунд</label><input name=fx_tipLife type=number min=0 max=120 value="${esc(fx.tipLife || '')}" placeholder="0 — пока не закроют"></div></div>
    <div class=bz-row><div><label>Показывать снова через, секунд</label><input name=fx_tipRepeat type=number min=0 max=900 value="${esc(fx.tipRepeat || '')}" placeholder="0 — не повторять"></div>
      <div><label>Не больше раз за визит</label><input name=fx_tipMax type=number min=1 max=10 value="${esc(fx.tipMax || '')}" placeholder="3"></div></div>
    <p class=bz-hint>Подсказка исчезла, подождала и появилась снова, пока человек не закрыл её крестиком. Если «Прятать сама» не заполнено, подсказка прячется через 15 секунд.</p>

    <div class=bz-sub>Раскрытие окна само</div>
    ${ck('fx_auto', au.on, 'Раскрывать окно само', 'Один раз за визит окно разворачивается в большой диалог. Если человек уже открывал окно или что-то вводит на сайте, не мешаем.')}
    <div class=bz-row><div><label>Через, секунд</label><input name=fx_autoSec type=number min=1 max=120 value="${esc(au.sec || 5)}"></div><div style="display:flex;align-items:flex-end">${ck('fx_autoMobile', au.mobile, 'И на телефоне', 'На телефоне окно закрывает весь экран, включайте осторожно.')}</div></div>

    <div class=bz-sub>Кнопка и приветствие</div>
    <div class=bz-row><div><label>Анимация кнопки</label>${sel('fx_anim', fx.anim, [['', 'Как сейчас (мягкая пульсация до первого открытия)'], ['pulse', 'Пульсация кольцом'], ['glow', 'Свечение'], ['bounce', 'Подпрыгивание']])}</div></div>
    ${ck('fx_counter', fx.counter, 'Красный значок «1» на кнопке', 'Выглядит как непрочитанное сообщение, пропадает после открытия окна.')}
    ${ck('fx_typing', fx.typing, 'Приветствие «печатает…»', 'Сначала три прыгающие точки, потом текст приветствия.')}
    ${ck('fx_sound', fx.sound, 'Тихий звук при появлении', 'Браузер играет звук, только если человек уже что-то нажимал на сайте. По умолчанию выключено.')}

    <div class=bz-sub>Когда показывать эффекты</div>
    <p class=bz-hint>Условия действуют на подсказку, самораскрытие, значок и анимацию. Если ничего не заполнено, эффекты идут по своим таймерам. Время и прокрутка работают вместе (нужно и то, и другое).</p>
    <div class=bz-row><div><label>Человек на странице не меньше, секунд</label><input name=fx_sec type=number min=0 max=600 value="${esc(sh.sec || '')}" placeholder="не проверять"></div><div><label>Прокрутил страницу не меньше, %</label><input name=fx_scroll type=number min=0 max=100 value="${esc(sh.scroll || '')}" placeholder="не проверять"></div></div>
    ${ck('fx_exit', sh.exit, 'Когда курсор уходит за верх окна браузера (хочет уйти с сайта)', 'Только компьютер. Срабатывает сразу, не дожидаясь времени и прокрутки.')}
    <label>Только на этих страницах (по одной в строке, начало адреса)</label><textarea name=fx_pages rows=3 placeholder="/search&#10;/parts">${esc((sh.pages || []).join('\n'))}</textarea>
    <p class=bz-hint>Свои подсказки для отдельных страниц (ниже) работают независимо от этих условий.</p>
    <div class=bz-sub>Свои подсказки на отдельных страницах</div>
    <p class=bz-hint>Начало адреса страницы, заголовок, текст, секунд до показа.</p>
    ${pts.map((p, i) => `<div class=bz-row style=margin-bottom:6px><div><input name=pt_u${i} maxlength=120 placeholder="/search" value="${esc(p[0] || '')}"></div><div><input name=pt_t${i} maxlength=60 placeholder="Не уверены, что подойдёт?" value="${esc(p[1] || '')}"></div><div><input name=pt_x${i} maxlength=200 placeholder="Проверю деталь по VIN" value="${esc(p[2] || '')}"></div><div><input name=pt_d${i} type=number min=0 max=120 placeholder="3" value="${esc(p[3] != null && p[3] !== '' ? p[3] : '')}"></div></div>`).join('')}
  </div></details>

  <details class=bz-s><summary>Кнопка «Войти» <span class="bz-tag new">новое</span></summary><div class=bz-in>
    ${canLogin ? ck('login', th.login, 'Показывать кнопку «Войти» в шапке окна', 'Покупатель вводит почту или телефон из своего кабинета на вашем сайте, получает на почту код и входит без пароля. После входа консультант видит его заказы и гараж, а дневной лимит гостя снимается.')
      : `<p class=bz-hint><b>Сейчас кнопка недоступна.</b> Вход покупателя проверяется через ваш ABCP, а его доступ к API ещё не подключён. Подключите API в блоке «Подключите API ABCP» на этой странице, и здесь появится переключатель.</p><input type=hidden name=login value="">`}
  </div></details>

  <div class=bz-save><button class="btn grad">Сохранить и обновить на сайте</button></div>
  </div>

  <div class=bz-prev>
    <div class=bz-bar>
      <div class=bz-seg id=bzdev><button type=button data-d=pc class=on>Компьютер</button><button type=button data-d=ph>Телефон</button></div>
      <div class=bz-seg id=bzbg><button type=button data-b=light class=on>Светлый сайт</button><button type=button data-b=dark>Тёмный</button></div>
    </div>
    <div class=bz-bar>
      <button type=button class=bz-mini data-do=tip>Подсказка</button><button type=button class=bz-mini data-do=open>Окно</button><button type=button class=bz-mini data-do=auto>Самораскрытие</button><button type=button class=bz-mini data-do=login>Вход</button><button type=button class=bz-mini data-do=close>Свернуть</button><button type=button class=bz-mini id=bzfs>Во весь экран</button>
    </div>
    <div class=bz-stagebox id=bzbox><div class=bz-stage id=bzstage><div class=bz-dev id=bzdv><iframe id=bzframe title="Предпросмотр окна" src="${cfg.frame}" loading=lazy></iframe></div></div></div>
    <p class=bz-hint>Это настоящее окно, а не рисунок: все эффекты проигрываются кнопками выше. Задержки и условия показа в предпросмотре отключены.</p>
  </div></div></form>

  <h3 id=bzfxh style=margin-top:22px>Что из этого работает <span class="bz-tag new">новое</span></h3>
  <p class=muted>Считаем реальных посетителей вашего сайта (роботы не в счёте). Данные по эффектам копятся с момента их включения.</p>
  <div class=bz-bar><div class=bz-seg id=bzdays><button type=button data-n=7>7 дней</button><button type=button data-n=30 class=on>30 дней</button><button type=button data-n=90>90 дней</button></div></div>
  <div id=bzstats class=muted>Загружаем…</div>

  <h3 id=bzordh style=margin-top:30px>Оформленные заказы <span class="bz-tag new">новое</span></h3>
  <p class=muted>Заказы покупателей, которые разговаривали с консультантом не раньше чем за 30 дней до заказа. Ссылки на товары из чата помечаются меткой <b>utm_source=alparta_ai</b>, поэтому их видно и в Яндекс Метрике.</p>
  <div class=bz-bar><div class=bz-seg id=bzdays2><button type=button data-n=7>7 дней</button><button type=button data-n=30 class=on>30 дней</button><button type=button data-n=90>90 дней</button></div></div>
  <div id=bzord class=muted>Загружаем…</div>
  <details class=bz-oset id=bzoset${isAbcp ? '' : ' open'}><summary>${isAbcp ? 'Как подключён учёт заказов' : 'Как подключить учёт заказов'}</summary>
    ${isAbcp ? `<div class=bz-hint style="font-size:14px;background:#effaf4;border:1px solid #bfe8d1;border-radius:12px;padding:12px 14px;margin:8px 0 12px;color:#1b2b38"><b>Ваш сайт на ABCP: ничего вставлять не нужно, заказы учитываются автоматически.</b><br>Окно само видит оформленный заказ (ABCP передаёт номер и сумму в служебный блок страницы, если в настройках системы включена опция «Формировать уровень данных dataLayer»; она нужна и для Яндекс Метрики). Заказ привязывается к разговору по метке в браузере покупателя. Это работает и для гостевых заказов без регистрации.</div>
    ${hasAbcp ? `<form method=post action="${pre}/order-track" style="margin:6px 0 12px"><label class=bz-ck><input type=checkbox name=abcp ${ords.abcp ? 'checked' : ''}><span><b>Сверять с заказами ABCP</b><span class=bz-hint style=display:block;margin:2px 0 0>Раз в 10 минут читаем список заказов магазина через ваш доступ к API ABCP (тот же, что подключён для цен): подтягиваем итоговую сумму, отмены и заказы, оформленные не с сайта. От вас ничего не нужно.</span></span></label><button class="bz-mini">Сохранить</button></form>` : `<p class=muted>Дополнительно можно подключить доступ к API ABCP в блоке «Доступ к ABCP» выше: тогда мы раз в 10 минут сверяем суммы и отмены с вашей системой.</p>`}
    <p class=bz-hint>Если заказов в таблице нет, хотя они были: в панели ABCP откройте «Настройка», найдите опцию «Формировать уровень данных dataLayer» и включите её. Больше ничего делать не нужно.</p>`
    : `<p style=margin:6px 0 10px>Окно само не знает, что покупатель оформил заказ, пока страница «Спасибо за заказ» не сообщит об этом. На некоторых платформах это происходит без вашего участия (если подключена электронная коммерция Яндекс Метрики или Google Analytics: Bitrix, InSales, OpenCart, Tilda с корзиной, Shop-Script), а на остальных нужна одна строка.</p>
    <p style=margin:10px 0 4px><b>Строка на странице «Спасибо за заказ»</b> (подходит любому сайту и любой CMS). Вставьте её в шаблон этой страницы, подставив номер и сумму заказа:</p>
    <div class=bz-code id=bzsnip>${esc('<script>(window.AlpartaAI=window.AlpartaAI||{q:[],order:function(o){this.q.push(o)}}).order({id:"НОМЕР_ЗАКАЗА",sum:СУММА_ЗАКАЗА});</script>')}</div>
    <button type=button class=bz-mini id=bzsnipcp>Скопировать строку</button>
    <p class=bz-hint style=margin-top:10px>Подставьте то, что показывает ваша платформа на странице оформленного заказа. Примеры:</p>
    <div class=bz-hint style="line-height:1.55">
      <b>1С-Битрикс.</b> Шаблон компонента <code>bitrix:sale.order.ajax</code>, файл <code>confirm.php</code>: номер <code>&lt;?=$arResult["ORDER"]["ACCOUNT_NUMBER"]?&gt;</code>, сумма <code>&lt;?=$arResult["ORDER"]["PRICE"]?&gt;</code>. Строка: <code>order({id:"&lt;?=$arResult['ORDER']['ACCOUNT_NUMBER']?&gt;",sum:&lt;?=(float)$arResult['ORDER']['PRICE']?&gt;})</code>.<br>
      <b>InSales.</b> Раздел «Дизайн», шаблон страницы заказа (<code>order.liquid</code>): номер <code>{{ order.number }}</code>, сумма <code>{{ order.total_price }}</code>. Строка: <code>order({id:"{{ order.number }}",sum:{{ order.total_price }}})</code>.<br>
      <b>Tilda.</b> Откройте страницу благодарности (её адрес указан в настройках формы или корзины, поле «Страница после отправки») и добавьте блок «T123 HTML». Tilda сама не передаёт номер заказа, поэтому берите номер из платёжной системы: большинство платёжек возвращают покупателя на ваш адрес с параметром (например <code>?orderId=...</code>), и такой номер окно подхватывает без всякой строки. Если параметра нет, напишите нам: подскажем, как взять номер в вашем случае.<br>
      <b>OpenCart.</b> Проще всего подключить к сайту модуль Яндекс Метрики с электронной коммерцией (в OpenCart их несколько): он кладёт покупку в dataLayer, и окно её видит само. Вручную: в файле <code>catalog/controller/checkout/success.php</code> до очистки сессии сохраните <code>$this->session->data['order_id']</code> в переменную шаблона и выведите строку в <code>common/success.twig</code>.<br>
      <b>Другие платформы.</b> Любая платформа с электронной коммерцией Метрики или Google Analytics (событие покупки с номером и суммой) работает без строки.
    </div>
    <p class=bz-hint>Если номер или сумму взять неоткуда, достаточно номера: <code>order({id:"..."})</code>, сумма подтянется, если у магазина есть выгрузка заказов. Повторная отправка того же номера заказ не задваивает. Если после оформления несколько страниц, достаточно одной.</p>`}
    <p class=bz-hint>Окно найдёт диалог покупателя по метке в его браузере (cookie <b>alparta_ai</b>, 30 дней). Ссылки на товары из чата помечаются <b>utm_source=alparta_ai</b>, поэтому их видно и в Яндекс Метрике. Цель в Метрике на событие «заказ оформлен» с этим условием покажет то же самое в её отчётах.</p>
  </details>
  <div class=bz-full id=bzfull><div id=bzfullin style="position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center"></div></div>
  </div>
  <script>var BZ=${JSON.stringify(cfg).replace(/</g, '\\u003c')};${CLIENT_JS}</script></div>`;
  }

  // ---------- builder client code (no backticks or ${}) ----------
  const CLIENT_JS = String.raw`(function(){
var F=document.getElementById('bzform'),fr=document.getElementById('bzframe'),stage=document.getElementById('bzstage'),dv=document.getElementById('bzdv'),box=document.getElementById('bzbox');
var dev='pc',bg='light',ready=false,state='',timer=0,fsOn=false;
function g(n){var e=F.elements[n];if(!e)return '';if(e.type==='checkbox')return e.checked;return e.value}
function set(n,val){var e=F.elements[n];if(!e)return;if(e.type==='checkbox')e.checked=!!val;else e.value=val==null?'':val}
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function num(n,lo,hi){var x=parseFloat(g(n));return isFinite(x)?Math.max(lo,Math.min(hi,Math.round(x))):0}
function theme(){
  var t={color:g('color'),title:g('title'),button:g('button'),greeting:g('greeting'),btnColor:g('btnColor'),btnColor2:g('btnColor2'),shine:g('shine'),right:num('right',0,400),bottom:num('bottom',0,400),
    teaserTitle:g('teaserTitle'),teaser:g('teaser'),teaserDelay:num('teaserDelay',0,120),login:!!(F.elements.login&&F.elements.login.type==='checkbox'&&g('login'))};
  var r=parseFloat(g('radius'));if(isFinite(r))t.radius=r;if(g('badge'))t.badge=g('badge');
  var ch=[];for(var i=0;i<BZ.nchip;i++){if(g('chip_t'+i)&&g('chip_u'+i))ch.push([g('chip_u'+i),g('chip_t'+i)])}t.chips=ch;
  if(g('dark'))t.dark=true;if(g('side')==='left')t.side='left';if(g('font'))t.font=g('font');if(g('icon'))t.icon=g('icon');if(g('logo'))t.logo=g('logo');if(g('size'))t.size=g('size');
  var fx={};if(g('fx_anim'))fx.anim=g('fx_anim');if(g('fx_counter'))fx.counter=true;if(g('fx_typing'))fx.typing=true;if(g('fx_sound'))fx.sound=true;
  t.fx=fx;return t}
function push(play){if(!ready)return;try{fr.contentWindow.postMessage({kcw:'theme',theme:theme(),play:play===undefined?state:play},'*')}catch(e){}}
function bgSet(){try{fr.contentWindow.postMessage({kcwbg:bg},'*')}catch(e){}}
window.addEventListener('message',function(e){if(e.source===fr.contentWindow&&e.data&&e.data.kcw==='ready'){ready=true;bgSet();push('')}});
F.addEventListener('input',function(){clearTimeout(timer);timer=setTimeout(function(){push(state==='open'?'open0':state)},220);markPreset()});
F.addEventListener('change',function(){clearTimeout(timer);timer=setTimeout(function(){push(state==='open'?'open0':state)},60)});
// stage size and scale: desktop 640x480, phone 380x700
function fit(){
  var L=dev==='pc'?{w:640,h:480}:{w:380,h:700};
  var host=fsOn?document.getElementById('bzfullin'):box;
  var avail=(fsOn?host.clientWidth-20:host.clientWidth-28);var availH=fsOn?host.clientHeight-20:9999;
  var k=Math.min(1,avail/L.w,availH/L.h);if(!(k>0))k=1;
  stage.style.width=L.w+'px';stage.style.height=L.h+'px';stage.style.transform='scale('+k+')';
  stage.style.marginBottom=(-(L.h*(1-k)))+'px';stage.style.marginRight=(-(L.w*(1-k)))+'px';
  if(!fsOn){stage.style.margin='0 auto';stage.style.marginBottom=(-(L.h*(1-k)))+'px';box.style.height=(L.h*k+28)+'px';stage.style.marginLeft=Math.max(0,(avail-L.w*k)/2)+'px';stage.style.marginRight='0'}
  else{box.style.height='';stage.style.margin='0'}
  dv.className='bz-dev'+(dev==='ph'?' ph':'')}
if(window.ResizeObserver)new ResizeObserver(function(){fit()}).observe(box);window.addEventListener('resize',fit);fit();
document.getElementById('bzdev').addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;dev=b.getAttribute('data-d');[].forEach.call(this.children,function(x){x.classList.toggle('on',x===b)});fit();setTimeout(function(){push(state==='open'?'open0':state)},60)});
document.getElementById('bzbg').addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;bg=b.getAttribute('data-b');[].forEach.call(this.children,function(x){x.classList.toggle('on',x===b)});bgSet()});
[].forEach.call(document.querySelectorAll('#bz [data-do]'),function(b){b.addEventListener('click',function(){var a=b.getAttribute('data-do');state=a==='close'?'':(a==='auto'||a==='login'?'open':a);
  try{fr.contentWindow.postMessage({kcw:'do',a:a},'*')}catch(e){}})});
document.getElementById('bzfs').addEventListener('click',function(){var full=document.getElementById('bzfull'),inn=document.getElementById('bzfullin');
  fsOn=!fsOn;if(fsOn){inn.appendChild(stage);full.classList.add('on');this.textContent='Закрыть'; var back=document.createElement('button');back.type='button';back.className='bz-mini';back.id='bzfsx';back.textContent='Закрыть предпросмотр';back.style.cssText='position:absolute;top:0;right:0;z-index:3';back.onclick=function(){document.getElementById('bzfs').click()};inn.appendChild(back)}
  else{var x=document.getElementById('bzfsx');if(x)x.remove();box.appendChild(stage);full.classList.remove('on');this.textContent='Во весь экран'}
  fit();setTimeout(function(){push(state==='open'?'open0':state)},80)});
// ----- ready-made styles -----
var pr=document.getElementById('bzpr');
BZ.presets.forEach(function(p){var b=document.createElement('button');b.type='button';b.className='bz-pc';b.setAttribute('data-p',p.id);
  b.innerHTML='<span class="bz-pv'+(p.v.dark?' dk':'')+'"><i style="background:'+p.v.color+'"></i><u></u><u></u><b style="background:linear-gradient(120deg,'+p.v.btnColor+','+p.v.btnColor2+');border-radius:'+Math.min(p.v.radius,12)+'px"></b></span><b class=n>'+esc(p.n)+'</b><small>'+esc(p.d)+'</small>';
  b.addEventListener('click',function(){var v=p.v;set('color',v.color);set('btnColor',v.btnColor);set('btnColor2',v.btnColor2);set('radius',v.radius);set('shine',v.shine);set('dark',v.dark);
    var ic=v.icon;if(!ic&&F.elements.icon.value!=='logo')ic='';set('icon',ic);F.dispatchEvent(new Event('input',{bubbles:true}));markPreset(p.id)});
  pr.appendChild(b)});
function markPreset(id){[].forEach.call(pr.children,function(b){var p=BZ.presets.filter(function(x){return x.id===b.getAttribute('data-p')})[0];var v=p.v;
  var same=id?p.id===id:(g('color').toLowerCase()===v.color&&g('btnColor').toLowerCase()===v.btnColor&&g('btnColor2').toLowerCase()===v.btnColor2&&!!g('dark')===!!v.dark&&String(g('radius')||0)===String(v.radius));b.classList.toggle('on',same)})}
markPreset();
// ----- site colors -----
function hex2rgb(h){h=h.replace('#','');if(h.length===3)h=h.replace(/(.)/g,'$1$1');return[parseInt(h.substr(0,2),16),parseInt(h.substr(2,2),16),parseInt(h.substr(4,2),16)]}
function rgb2hex(r,g2,b){return '#'+[r,g2,b].map(function(x){x=Math.max(0,Math.min(255,Math.round(x)));return (x<16?'0':'')+x.toString(16)}).join('')}
function mix(a,b,t){var A=hex2rgb(a),B=hex2rgb(b);return rgb2hex(A[0]+(B[0]-A[0])*t,A[1]+(B[1]-A[1])*t,A[2]+(B[2]-A[2])*t)}
function dark(c,t){return mix(c,'#000000',t)}function light(c,t){return mix(c,'#ffffff',t)}
document.getElementById('bzgrab').addEventListener('click',function(){
  var u=document.getElementById('bzsite').value.trim(),res=document.getElementById('bzres'),btn=this;if(!u){res.innerHTML='<p class=err>Введите адрес сайта.</p>';return}
  btn.disabled=true;btn.textContent='Смотрим сайт…';res.innerHTML='';
  fetch(BZ.siteStyle+'?url='+encodeURIComponent(u),{credentials:'same-origin'}).then(function(r){return r.json()}).then(function(j){
    btn.disabled=false;btn.textContent='Подтянуть стили с сайта';
    if(!j||!j.ok){res.innerHTML='<p class=err>'+esc((j&&j.error)||'Не получилось открыть сайт.')+'</p>';return}
    var cols=j.colors||[];if(!cols.length){res.innerHTML='<p class=err>Не нашли на сайте фирменных цветов, выберите готовый стиль выше.</p>';return}
    var P=cols[0].hex,S=(cols[1]||{}).hex||dark(P,.25),h='';
    h+='<div class=bz-sw>'+cols.slice(0,6).map(function(c){return '<span><i style="background:'+c.hex+'"></i>'+c.hex+(c.role?' · '+esc(c.role):'')+'</span>'}).join('')+'</div>';
    if(j.font)h+='<p class=bz-hint style=margin:0>Шрифт сайта: <b>'+esc(j.font)+'</b>'+(j.title?' · '+esc(j.title):'')+'</p>';
    var pal=[{n:'Как на сайте',c:P,b1:P,b2:S,dk:false},{n:'Градиент от основного',c:dark(P,.15),b1:P,b2:light(P,.35),dk:false},{n:'Тёмное окно',c:dark(P,.55),b1:P,b2:S,dk:true}];
    if(cols[2])pal.push({n:'Другая пара',c:cols[1]?cols[1].hex:P,b1:cols[2].hex,b2:P,dk:false});
    h+='<div class=bz-pal>'+pal.map(function(p,i){return '<button type=button data-i="'+i+'"><em style="background:linear-gradient(120deg,'+p.b1+','+p.b2+')"></em><b>'+esc(p.n)+'</b><br><small class=muted>шапка '+p.c+(p.dk?', тёмный фон':'')+'</small></button>'}).join('')+'</div>';
    if(j.logo||j.favicon)h+='<p class=bz-hint style="margin-top:10px">'+(j.logo?'<img src="'+esc(j.logo)+'" alt="" style="height:28px;vertical-align:middle;border-radius:6px;margin-right:8px;background:#f1f4f9" referrerpolicy=no-referrer onerror="this.remove()">':'')+'Нашли '+(j.logo?'логотип':'значок сайта')+'. <button type=button class=bz-mini id=bzlogo>Поставить на кнопку</button></p>';
    if(j.font)h+='<p><button type=button class=bz-mini id=bzfont>Использовать шрифт «'+esc(j.font)+'»</button></p>';
    res.innerHTML=h;
    [].forEach.call(res.querySelectorAll('.bz-pal button'),function(b){b.addEventListener('click',function(){var p=pal[+b.getAttribute('data-i')];set('color',p.c);set('btnColor',p.b1);set('btnColor2',p.b2);set('dark',p.dk);F.dispatchEvent(new Event('input',{bubbles:true}))})});
    var lb=document.getElementById('bzlogo');if(lb)lb.addEventListener('click',function(){set('logo',j.logo||j.favicon);set('icon','logo');F.dispatchEvent(new Event('input',{bubbles:true}))});
    var fb=document.getElementById('bzfont');if(fb)fb.addEventListener('click',function(){set('font',j.font);F.dispatchEvent(new Event('input',{bubbles:true}))});
  }).catch(function(){btn.disabled=false;btn.textContent='Подтянуть стили с сайта';res.innerHTML='<p class=err>Нет связи, попробуйте ещё раз.</p>'})});
// ----- statistics -----
var days=30;
function pct(a,b){return b?Math.round(a/b*1000)/10+'%':'—'}
function loadStats(){var el=document.getElementById('bzstats');
  fetch(BZ.stats+(BZ.stats.indexOf('?')<0?'?':'&')+'days='+days,{credentials:'same-origin'}).then(function(r){return r.json()}).then(function(j){
    if(!j||!j.ok){el.innerHTML='<p class=muted>Статистика пока недоступна.</p>';return}
    var V=function(ev,fx){var s=0,m=0;j.rows.forEach(function(r){if(r.event===ev&&(fx===undefined||r.fx===fx)){s+=r.n;m=Math.max(m,r.v)}});return fx===undefined?{n:s,v:j.rows.filter(function(r){return r.event===ev}).reduce(function(a,r){return Math.max(a,r.v)},0)}:{n:s,v:m}};
    // visitors per event without a breakdown: use the server sums by fx
    var SV=function(ev,fx){var s=0;j.rows.forEach(function(r){if(r.event===ev&&(fx===undefined||r.fx===fx))s+=r.v});return s};
    var tipShow=SV('teaser','tip'),tipClk=SV('teaser_click','tip'),tipCls=SV('tip_close','tip'),tipOpen=SV('open','tip'),tipAsk=SV('ask','tip');
    var aoOpen=SV('autoopen','auto'),aoCls=SV('auto_close','auto'),aoAsk=SV('ask','auto');
    var btnOpen=SV('open','btn')+SV('open','api'),btnAsk=SV('ask','btn')+SV('ask','api');
    var allOpen=SV('open'),allAsk=SV('ask'),lg=SV('login_open'),lgOk=SV('login'),cards=SV('card');
    var vis=j.visitors||0;
    function card(t,rows,conv,note){return '<div class=bz-fx><h4>'+t+'</h4><table>'+rows.map(function(r){return '<tr><td>'+r[0]+'</td><td>'+r[1]+'</td></tr>'}).join('')+'</table>'+(conv?'<div class=bz-conv>'+conv+'</div><div class=muted style=font-size:12.5px>'+note+'</div>':'<div class=muted style=font-size:12.5px;margin-top:6px>'+(note||'')+'</div>')+'</div>'}
    var h='<div class=bz-stats>';
    h+=card('Все посетители',[['Посетителей сайта',vis],['Открыли окно',allOpen+' ('+pct(allOpen,vis)+')'],['Задали вопрос',allAsk+' ('+pct(allAsk,vis)+')'],['Нажали на деталь',cards]],'',vis?'Доля тех, кто открыл окно, — главный показатель.':'Пока нет посетителей за период.');
    h+=card('Подсказка над кнопкой',[['Показана',tipShow],['Нажали на неё',tipClk+' ('+pct(tipClk,tipShow)+')'],['Закрыли крестиком',tipCls],['Открыли окно из подсказки',tipOpen],['Задали вопрос',tipAsk]],pct(tipAsk,tipShow),'вопросов на показ');
    h+=card('Самораскрытие окна',[['Раскрылось само',aoOpen],['Закрыли в первые 20 секунд',aoCls+' ('+pct(aoCls,aoOpen)+')'],['Задали вопрос',aoAsk]],pct(aoAsk,aoOpen),'вопросов на раскрытие');
    h+=card('Обычное открытие кнопкой',[['Открыли сами',btnOpen],['Задали вопрос',btnAsk]],pct(btnAsk,btnOpen),'вопросов на открытие');
    h+=card('Вход в окне',[['Нажали «Войти»',lg],['Вошли',lgOk]],lg?pct(lgOk,lg):'','дошли до входа');
    h+='</div>';
    var best=[['подсказка',tipAsk/(tipShow||1),tipShow>=5],['самораскрытие',aoAsk/(aoOpen||1),aoOpen>=5],['обычное открытие',btnAsk/(btnOpen||1),btnOpen>=5]].filter(function(x){return x[2]}).sort(function(a,b){return b[1]-a[1]});
    if(best.length>1)h+='<p class=bz-hint style=margin-top:12px><b>Лучше всего сейчас работает: '+best[0][0]+'</b> ('+Math.round(best[0][1]*1000)/10+'% задают вопрос). Данные накапливаются, выводы надёжны от нескольких десятков показов.</p>';
    else h+='<p class=bz-hint style=margin-top:12px>Сравнение эффектов появится, когда наберётся хотя бы по пять показов. Включите подсказку или самораскрытие, сохраните и вернитесь через пару дней.</p>';
    el.innerHTML=h}).catch(function(){el.innerHTML='<p class=muted>Статистика пока недоступна.</p>'})}
['bzdays','bzdays2'].forEach(function(id){var seg=document.getElementById(id);if(!seg)return;seg.addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;days=+b.getAttribute('data-n');['bzdays','bzdays2'].forEach(function(i2){var s2=document.getElementById(i2);if(s2)[].forEach.call(s2.children,function(x){x.classList.toggle('on',+x.getAttribute('data-n')===days)})});loadStats();loadOrders()})});
// ----- placed orders (2026-11-08) -----
function rub(n){return Math.round(Number(n)||0).toLocaleString('ru-RU')+' \u20bd'}
function fdt(s){var d=new Date(s);return isNaN(d)?'':d.toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}
var FXN={tip:'Подсказка над кнопкой',auto:'Самораскрытие окна',btn:'Обычное открытие кнопкой'};
function loadOrders(){var el=document.getElementById('bzord');if(!el||!BZ.ordStats)return;
  fetch(BZ.ordStats+'?days='+days,{credentials:'same-origin'}).then(function(r){return r.json()}).then(function(j){
    if(!j||!j.ok){el.innerHTML='<p class=muted>Заказы пока недоступны.</p>';return}
    var m=j.mine,t=j.total,tr=j.track||{},h='<div class=bz-stats>';
    function oc(t2,rows,conv,note){return '<div class=bz-fx><h4>'+t2+'</h4><table>'+rows.map(function(r){return '<tr><td>'+r[0]+'</td><td>'+r[1]+'</td></tr>'}).join('')+'</table>'+(conv?'<div class=bz-conv>'+conv+'</div>':'')+(note?'<div class=muted style=font-size:12.5px;margin-top:6px>'+note+'</div>':'')+'</div>'}
    h+=oc('Заказы через консультанта',[['Оформлено заказов',m.n],['На сумму',rub(m.s)],['Средний чек',m.n?rub(m.s/m.n):'\u2014'],['Всего заказов в магазине',t.n+(t.n?' ('+pct(m.n,t.n)+' с консультантом)':'')]],j.people?pct(m.buyers,j.people):'','конверсия: покупателей среди '+j.people+' человек, говоривших с консультантом');
    h+=oc('Переходы по ссылкам из чата',[['Перешли на сайт по метке',j.utmVisits]],'','Ссылки на товары и корзину помечены utm_source=alparta_ai.');
    var rows='';['tip','auto','btn'].forEach(function(k){var x=j.byFx[k]||{};var v=x.v||0,n=x.n||0;rows+='<tr><td>'+FXN[k]+'</td><td class=r>'+v+'</td><td class=r>'+n+'</td><td class=r>'+rub(x.s||0)+'</td><td class=r><b>'+(v?pct(n,v):'\u2014')+'</b></td></tr>'});
    h+='<div class="bz-fx bz-wide"><h4>По тому, с чего начался разговор</h4><div class=bz-sc><table class=bz-ot><tr><th>Сценарий</th><th class=r>Задали вопрос</th><th class=r>Заказов</th><th class=r>Сумма</th><th class=r>Конверсия</th></tr>'+rows+'</table></div></div>';
    if(j.recent.length){var rr='';j.recent.forEach(function(o){rr+='<tr><td>'+fdt(o.order_at)+'</td><td>'+esc(o.order_id)+(o.items?'<div class=muted style=font-size:12px>'+esc(o.items)+'</div>':'')+'</td><td class=r>'+rub(o.s)+'</td><td>'+(FXN[o.fx]||'')+(o.utm?'<div class=muted style=font-size:12px>переходил по ссылке из чата</div>':'')+'</td><td>'+(o.q?'<div style=font-size:12.5px>\u00ab'+esc(o.q)+'\u00bb</div>':'')+'<button type=button class=bz-mini data-o="'+esc(o.order_id)+'" style="margin-top:4px;padding:3px 9px;font-size:12px">Весь диалог ('+o.dn+')</button></td></tr><tr class=bz-dr style=display:none><td colspan=5></td></tr>'});
      h+='<div class="bz-fx bz-wide"><h4>Последние заказы с диалогом</h4><div class=bz-sc><table class=bz-ot><tr><th>Когда</th><th>Заказ</th><th class=r>Сумма</th><th>Сценарий</th><th>О чём спрашивал</th></tr>'+rr+'</table></div></div>'}
    h+='</div>';
    if(!m.n)h+='<p class=bz-hint style=margin-top:12px>За выбранный период нет заказов, связанных с консультантом. Если учёт заказов подключён только что, они появятся здесь по мере оформления.</p>';
    var st=[];
    st.push('заказы из ABCP: '+(tr.abcp&&tr.abcp.on?(tr.abcp.err?'ошибка ('+esc(tr.abcp.err)+')':(tr.abcp.last?'проверено '+fdt(tr.abcp.last):'ждём первой проверки')):'выключено'));
    st.push('строка на странице «Спасибо»: '+(tr.js&&tr.js.n?'получено заказов '+tr.js.n+', последний '+fdt(tr.js.last):'пока ни одного'));
    h+='<p class=bz-hint style=margin-top:8px>Подключение: '+st.join('; ')+'.</p>';
    el.innerHTML=h;
    [].forEach.call(el.querySelectorAll('button[data-o]'),function(b){b.addEventListener('click',function(){var row=b.closest('tr').nextElementSibling,cell=row.firstChild;if(row.style.display!=='none'){row.style.display='none';return}
      cell.innerHTML='<div class=bz-dlg>Загружаем\u2026</div>';row.style.display='';
      fetch(BZ.ordDialog+'?order='+encodeURIComponent(b.getAttribute('data-o')),{credentials:'same-origin'}).then(function(r){return r.json()}).then(function(d){
        if(!d||!d.ok||!d.rows.length){cell.innerHTML='<div class=bz-dlg>Диалог не найден.</div>';return}
        cell.innerHTML='<div class=bz-dlg>'+d.rows.map(function(x){return '<p><b>'+fdt(x.at)+' Покупатель:</b> '+esc(x.q||'')+'</p><p><b>Консультант:</b> '+esc((x.a||'').slice(0,500)).replace(/\[([^\]]*)\]\([^)]*\)/g,'$1')+(x.cards?' <span class=muted>(показано карточек: '+x.cards+')</span>':'')+'</p>'}).join('')+'</div>'}).catch(function(){cell.innerHTML='<div class=bz-dlg>Нет связи.</div>'})})})
  }).catch(function(){el.innerHTML='<p class=muted>Заказы пока недоступны.</p>'})}
var cpb=document.getElementById('bzsnipcp');if(cpb)cpb.addEventListener('click',function(){var tx=document.getElementById('bzsnip').textContent;try{navigator.clipboard.writeText(tx).then(function(){cpb.textContent='Скопировано'})}catch(e){var r=document.createRange();r.selectNode(document.getElementById('bzsnip'));getSelection().removeAllRanges();getSelection().addRange(r)}});
if(/[?&]ordtrack=1/.test(location.search)){var os=document.getElementById('bzoset');if(os)os.open=true}
loadStats();loadOrders();
})();`;

  // ---------- helper: preview page ----------
  function frameHtml() {
    return `<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta name=robots content=noindex><title>Предпросмотр</title><style>
*{box-sizing:border-box}body{margin:0;font:14px/1.5 -apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:#f3f5f9;color:#1c2736;min-height:100vh;overflow:hidden}
body.dk{background:#12161d;color:#dfe6ee}.h{display:flex;align-items:center;gap:14px;padding:12px 18px;background:#fff;border-bottom:1px solid #e3e8ef}.dk .h{background:#171c24;border-color:#262e3a}
.lg{width:92px;height:22px;border-radius:6px;background:#cfd6e2}.dk .lg{background:#364151}.nv{display:flex;gap:8px;margin-left:auto}.nv i{width:48px;height:10px;border-radius:5px;background:#dde3ed}.dk .nv i{background:#2a3340}
.hero{margin:16px;border-radius:14px;padding:26px 22px;background:linear-gradient(120deg,#dfe7f6,#f0e9fb);height:120px}.dk .hero{background:linear-gradient(120deg,#1d2736,#251e33)}
.hero b{display:block;width:62%;height:16px;border-radius:8px;background:rgba(0,0,0,.14);margin-bottom:10px}.hero u{display:block;width:40%;height:10px;border-radius:5px;background:rgba(0,0,0,.09)}.dk .hero b,.dk .hero u{background:rgba(255,255,255,.14)}
.g{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;padding:0 16px}.c{border-radius:12px;background:#fff;border:1px solid #e3e8ef;height:130px;padding:12px}.dk .c{background:#171c24;border-color:#262e3a}
.c i{display:block;height:54px;border-radius:8px;background:#e9edf4;margin-bottom:10px}.c b{display:block;height:9px;width:70%;border-radius:5px;background:#dde3ed}.dk .c i,.dk .c b{background:#262e3a}
@media(max-width:480px){.g{grid-template-columns:1fr 1fr}.nv{display:none}.hero{height:90px}}
</style></head><body><div class=h><div class=lg></div><div class=nv><i></i><i></i><i></i></div></div><div class=hero><b></b><u></u></div>
<div class=g><div class=c><i></i><b></b></div><div class=c><i></i><b></b></div><div class=c><i></i><b></b></div><div class=c><i></i><b></b></div><div class=c><i></i><b></b></div><div class=c><i></i><b></b></div></div>
<script>addEventListener('message',function(e){if(e.data&&e.data.kcwbg)document.body.classList.toggle('dk',e.data.kcwbg==='dark')})</script>
<script src="/widget.js" data-key="preview" data-preview="1"></script></body></html>`;
  }

  // ---------- fetch styles from the site ----------
  const shq = x => "'" + String(x).replace(/'/g, "'\''") + "'";
  const DATA_HOST = process.env.DATA_SSH_HOST || '';   // sites on the platform barely open from the main server or through the default egress, but open in half a second from the data server
  const curl = (url, maxBytes) => new Promise(resolve => {
    // follow redirects to https only: internal services answer over http and must not be reachable
    const base = ['-s', '-m', '16', '--max-filesize', String(maxBytes), '-L', '--max-redirs', '4', '--proto', '=http,https', '--proto-redir', '=https', '-A', 'Mozilla/5.0 (compatible; ALPARTA-StyleFetch/1.0)', '-H', 'Accept-Language: ru', '-w', '\n%{http_code}', url];
    const parse = (err, out) => { const o = String(out || ''), i = o.lastIndexOf('\n'), code = Number(o.slice(i + 1)); return (err || code >= 400 || !code || i < 0) ? null : o.slice(0, i); };
    const via89 = () => execFile('curl', ['-x', EGRESS].concat(base), { timeout: 20000, maxBuffer: maxBytes + 4096 }, (err, out) => resolve(parse(err, out)));
    execFile('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', DATA_HOST, 'curl ' + base.map(shq).join(' ')], { timeout: 22000, maxBuffer: maxBytes + 4096 }, (err, out) => {
      const r = parse(err, out); if (r != null) return resolve(r); via89();
    });
  });
  const hexOf = c => {
    c = String(c || '').trim().toLowerCase();
    let m = /^#([0-9a-f]{3})$/.exec(c); if (m) return '#' + m[1].replace(/(.)/g, '$1$1');
    m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(c); if (m) return '#' + m[1];
    m = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/.exec(c); if (m) return '#' + [m[1], m[2], m[3]].map(x => Math.min(255, +x).toString(16).padStart(2, '0')).join('');
    return null;
  };
  const hsl = h => { const r = parseInt(h.slice(1, 3), 16) / 255, g = parseInt(h.slice(3, 5), 16) / 255, b = parseInt(h.slice(5, 7), 16) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    let hh = 0, s = 0; if (d) { s = d / (1 - Math.abs(2 * l - 1)); hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh = (hh * 60 + 360) % 360; } return { h: hh, s, l }; };
  const abs = (u, base) => { try { const x = new URL(u, base); return /^https:/.test(x.protocol) ? x.href : null; } catch { return null; } };
  const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[\w-]+|inherit|initial|unset|-apple-system|blinkmacsystemfont|segoe ui|helvetica neue|helvetica|arial|roboto?\s*condensed?x?|tahoma|verdana|times new roman|georgia|apple color emoji|segoe ui emoji|noto color emoji)$/i;
  async function siteStyle(rawUrl) {
    let u; try { u = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : 'https://' + rawUrl); } catch { return { ok: false, error: 'Адрес сайта указан неверно.' }; }
    if (!/^https?:$/.test(u.protocol) || !/\./.test(u.hostname) || !(await publicHost(u.hostname))) return { ok: false, error: 'Этот адрес открыть нельзя.' };
    const html = await curl(u.href, 1_500_000);
    if (!html) return { ok: false, error: 'Сайт не открылся с нашего сервера. Проверьте адрес или выберите готовый стиль.' };
    const base = u.href, W = new Map(), add = (c, w, role) => { const h = hexOf(c); if (!h) return; const cur = W.get(h) || { w: 0, role: '' }; cur.w += w; if (role && (!cur.role || w > 4)) cur.role = role; W.set(h, cur); };
    const meta = n => { const m = new RegExp('<meta[^>]+(?:name|property)=["\']' + n + '["\'][^>]*content=["\']([^"\']+)["\']', 'i').exec(html) || new RegExp('<meta[^>]+content=["\']([^"\']+)["\'][^>]*(?:name|property)=["\']' + n + '["\']', 'i').exec(html); return m ? m[1] : ''; };
    add(meta('theme-color'), 12, 'theme-color'); add(meta('msapplication-TileColor'), 6, 'плитка');
    const title = (meta('og:site_name') || ((/<title[^>]*>([^<]{1,80})/i.exec(html) || [])[1] || '')).replace(/\s+/g, ' ').trim().slice(0, 60);
    // styles: inline and up to 3 linked files
    let css = (html.match(/<style[^>]*>[\s\S]*?<\/style>/gi) || []).join('\n').slice(0, 600000);
    const links = []; (html.match(/<link[^>]+>/gi) || []).forEach(t => { if (/rel=["']?stylesheet/i.test(t)) { const m = /href=["']([^"']+)["']/i.exec(t); if (m) { const a = abs(m[1], base); if (a) links.push(a); } } });
    const own = links.filter(a => { try { return new URL(a).hostname.replace(/^www\./, '').endsWith(u.hostname.replace(/^www\./, '')) || /bootstrap|fonts\.googleapis/.test(a) === false; } catch { return false; } });
    const gfont = links.map(a => /fonts\.googleapis\.com\/css2?\?family=([^&:|]+)/i.exec(a)).filter(Boolean).map(m => decodeURIComponent(m[1]).replace(/\+/g, ' '))[0] || '';
    const files = [];
    for (const a of own.slice(0, 4)) { if (!/fonts\.googleapis/.test(a) && await publicHost(new URL(a).hostname)) files.push(curl(a, 450_000)); }
    (await Promise.all(files)).forEach(t => { if (t) css += '\n' + t; });
    // rules
    css = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = []; css.replace(/([^{}@][^{}]*)\{([^{}]*)\}/g, (a, sel, body) => { rules.push([sel.trim().toLowerCase(), body]); return a; });
    let bodyFont = '';
    for (const [sel, body] of rules.slice(0, 6000)) {
      const bg = /(?:^|[;\s])background(?:-color)?\s*:\s*([^;}]+)/.exec(body), fg = /(?:^|[;\s])color\s*:\s*([^;}]+)/.exec(body);
      const colorIn = s => (s.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]+\)/gi) || [])[0];
      if (/--[\w-]*(primary|main|accent|brand|theme|color-1)[\w-]*\s*:/i.test(body)) (body.match(/--[\w-]*(?:primary|main|accent|brand|theme|color-1)[\w-]*\s*:\s*([^;}]+)/gi) || []).forEach(d => add(colorIn(d), 8, 'основной'));
      if (/btn|button|submit|cta|primary|buy|order|add-to-cart|basket/.test(sel) && bg) add(colorIn(bg[1]), 5, 'кнопки');
      if (/(^|[\s,.#])a(:hover)?(\s|,|$)|link/.test(sel) && fg) add(colorIn(fg[1]), 3, 'ссылки');
      if (/header|navbar|topbar|\.nav\b|menu|logo|title/.test(sel) && bg) add(colorIn(bg[1]), 3, 'шапка');
      if (/header|navbar|topbar|\.nav\b/.test(sel) && fg) add(colorIn(fg[1]), 1);
      if (bg) add(colorIn(bg[1]), 0.6);
      if (fg && /h1|h2|accent|price|active|hover|badge/.test(sel)) add(colorIn(fg[1]), 1.2);
      if (!bodyFont && /^(html|body|html\s*,\s*body|body\s*,\s*html)$/.test(sel)) { const f = /font-family\s*:\s*([^;}]+)/.exec(body); if (f) bodyFont = f[1]; }
    }
    // brand colors are saturated, medium brightness; black, white and gray are not taken into the palette
    const cand = [...W.entries()].map(([hex, o]) => ({ hex, w: o.w, role: o.role, ...hsl(hex) })).filter(c => c.s >= 0.28 && c.l >= 0.18 && c.l <= 0.78).sort((a, b) => b.w - a.w);
    const picked = []; for (const c of cand) { if (picked.every(p => { const dh = Math.min(Math.abs(p.h - c.h), 360 - Math.abs(p.h - c.h)); return dh > 22 || Math.abs(p.l - c.l) > 0.3; })) picked.push(c); if (picked.length >= 5) break; }
    // font
    let font = ''; for (const f of String(bodyFont).split(',')) { const n = f.replace(/["']/g, '').trim(); if (n && !GENERIC.test(n) && /^[\w \-А-Яа-яЁё]{2,40}$/.test(n)) { font = n; break; } }
    if (!font && gfont) font = gfont.split(':')[0].trim();
    // logo and icon
    let favicon = '', logo = '';
    const ic = (html.match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]*>/gi) || []).map(t => ({ href: (/href=["']([^"']+)["']/i.exec(t) || [])[1], apple: /apple-touch/i.test(t), size: parseInt((/sizes=["'](\d+)/i.exec(t) || [])[1]) || 0, svg: /\.svg|image\/svg/i.test(t) })).filter(x => x.href);
    ic.sort((a, b) => (b.apple - a.apple) || (b.size - a.size)); const fav = ic.find(x => !x.svg) || ic[0]; favicon = fav ? (abs(fav.href, base) || '') : '';
    if (!favicon) favicon = abs('/favicon.ico', base) || '';
    const SOC = /messenger|max-|vk\.|vkontakte|telegram|whatsapp|instagram|youtube|facebook|ok\.ru|visa|mastercard|mir[-_.]|payment|sber|yandex|google|2gis|metrika|counter|banner|partner/i;
    const im = (html.slice(0, 200000).match(/<img[^>]+>/gi) || []).find(t => /logo/i.test(t) && !SOC.test(t));
    if (im) { const m = /(?:data-src|src)=["']([^"']+)["']/i.exec(im); if (m && !/^data:/.test(m[1])) logo = abs(m[1], base) || ''; }
    return { ok: true, title, colors: picked.map(c => ({ hex: c.hex, role: c.role })), font, logo, favicon };
  }

  // ---------- routes ----------
  function mountRoutes(app, { requireUser, myReq, isAdmin, internalFx, internalOrders, internalOrderDialog, setOrderTrack }) {
    // ORDERS: order statistics, order dialog, 'orders from the platform' toggle
    app.get('/lk/consultant/order-stats', requireUser, async (req, res) => { const have = myReq(req.user.id); if (!have) return res.json({ ok: false }); res.json(await internalOrders(have.widget_key, req.query.days)); });
    app.get('/lk/consultant/order-dialog', requireUser, async (req, res) => { const have = myReq(req.user.id); if (!have) return res.json({ ok: false }); res.json(await internalOrderDialog(have.widget_key, req.query.order)); });
    app.post('/lk/consultant/order-track', requireUser, (req, res) => { const have = myReq(req.user.id); if (!have) return res.redirect('/lk/consultant'); setOrderTrack(have.widget_key, !!(req.body && req.body.abcp)); res.redirect('/lk/consultant?ordtrack=1#bzordh'); });
    app.get('/admin/widgets/:key/order-stats', requireUser, async (req, res) => { if (!isAdmin(req.user)) return res.status(403).end(); res.json(await internalOrders(req.params.key, req.query.days)); });
    app.get('/admin/widgets/:key/order-dialog', requireUser, async (req, res) => { if (!isAdmin(req.user)) return res.status(403).end(); res.json(await internalOrderDialog(req.params.key, req.query.order)); });
    app.post('/admin/widgets/:key/order-track', requireUser, (req, res) => { if (!isAdmin(req.user)) return res.status(403).end(); setOrderTrack(req.params.key, !!(req.body && req.body.abcp)); res.redirect('/admin/widgets/' + encodeURIComponent(req.params.key) + '?ordtrack=1#bzordh'); });
    app.get('/lk/consultant/preview-frame', requireUser, (req, res) => { res.set('Cache-Control', 'no-store'); res.type('html').send(frameHtml()); });
    app.get('/lk/consultant/site-style', requireUser, async (req, res) => {
      if (limited('ss:' + req.user.id, 12, 600000)) return res.json({ ok: false, error: 'Слишком много запросов, повторите через несколько минут.' });
      try { res.json(await siteStyle(String(req.query.url || '').slice(0, 300))); } catch (e) { console.error('[site-style]', e.message); res.json({ ok: false, error: 'Не получилось разобрать сайт.' }); }
    });
    app.get('/lk/consultant/fx-stats', requireUser, async (req, res) => {
      const have = myReq(req.user.id); if (!have) return res.json({ ok: false });
      res.json(await internalFx(have.widget_key, req.query.days));
    });
    app.get('/admin/widgets/:key/fx-stats', requireUser, async (req, res) => {
      if (!isAdmin(req.user)) return res.status(403).end();
      res.json(await internalFx(req.params.key, req.query.days));
    });
  }

  return { designHtml, saveDesign, mountRoutes, siteStyle, canLogin: (key) => { const s = readJson(SHOPS, {})[key] || {}, sec = readJson(SECRETS, {}); return !s.foreign || !!(sec[key] && sec[key].md5); } };
};
