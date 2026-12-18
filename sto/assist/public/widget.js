/* ALPARTA for auto shops: AI assistant widget (Shadow DOM, site styles do not interfere).
   Usage: <script src="https://alparta.ru/sto/assist/widget.js" data-key="KEY" async></script>
   Optional: data-color="#hex" (own color), data-position="left", data-open="1" (open immediately). */
(function () {
  var s = document.currentScript || document.querySelector('script[data-key][src*="assist/widget.js"]'); if (!s || window.__stoAssist) return; window.__stoAssist = 1;
  var key = s.getAttribute('data-key'), origin = new URL(s.src, location.href).origin, API = origin + '/sto/api/assist', ASSETS = origin + '/sto/assist/assets';
  var own = s.getAttribute('data-color'), left = s.getAttribute('data-position') === 'left';
  var sid = ''; try { sid = localStorage.getItem('sto_ast_sid') || ''; } catch (e) { }
  if (!/^[A-Za-z0-9]{16,40}$/.test(sid)) { sid = Array.from(crypto.getRandomValues(new Uint8Array(12))).map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); try { localStorage.setItem('sto_ast_sid', sid); } catch (e) { } }
  var IC = {
    chat: '<path d="M20 12a8 8 0 0 1-11.7 7.1L4 20l1-4.1A8 8 0 1 1 20 12z"/><path d="M9 11.5h.01M12 11.5h.01M15 11.5h.01"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>', send: '<path d="M21 3L10 14"/><path d="M21 3l-6.5 18-3.5-8-8-3.5L21 3z"/>',
    clip: '<path d="M20.5 11l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/>',
    spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/><path d="M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7L19 16z"/>'
  };
  function ic(n, c) { return '<svg class="ic ' + (c || '') + '" viewBox="0 0 24 24" aria-hidden="true">' + IC[n] + '</svg>'; }
  var host = document.createElement('div'); host.setAttribute('data-alparta-assist', ''); host.style.cssText = 'all:initial;position:fixed;z-index:2147483000;bottom:0;' + (left ? 'left' : 'right') + ':0;width:0;height:0';
  var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
  var css = ':host{all:initial}*{box-sizing:border-box}' +
    '.w{--c:#1f4e8c;--c2:#18b0f5;--on:#fff;font:15px/1.45 Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#0f1b33}' +
    '.ic{width:1.25em;height:1.25em;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;display:block;flex:none}' +
    '.b{position:fixed;bottom:max(18px,env(safe-area-inset-bottom));' + (left ? 'left' : 'right') + ':18px;width:62px;height:62px;border-radius:50%;border:0;padding:0;cursor:pointer;display:grid;place-items:center;color:var(--on);background:linear-gradient(135deg,var(--c),var(--c2));box-shadow:0 10px 28px rgba(10,26,63,.32),inset 0 1px 0 rgba(255,255,255,.3);transition:transform .2s}' +
    '.b:hover{transform:scale(1.06)}.b:active{transform:scale(.95)}.b .ic{width:28px;height:28px}' +
    '.b:before{content:"";position:absolute;inset:0;border-radius:50%;border:2px solid var(--c);opacity:0;animation:rg 2.8s ease-out 1.2s 3}@keyframes rg{0%{transform:scale(1);opacity:.5}100%{transform:scale(1.55);opacity:0}}' +
    '.b.hide{display:none}' +
    '.p{position:fixed;bottom:max(18px,env(safe-area-inset-bottom));' + (left ? 'left' : 'right') + ':18px;width:392px;max-width:calc(100vw - 24px);height:640px;max-height:calc(100vh - 36px);background:#fff;border-radius:24px;box-shadow:0 24px 70px rgba(10,26,63,.38),0 0 0 1px rgba(15,27,51,.06);display:none;flex-direction:column;overflow:hidden;transform-origin:bottom right}' +
    '.p.on{display:flex;animation:pop .22s ease-out}@keyframes pop{from{opacity:0;transform:translateY(14px) scale(.97)}}' +
    '.h{background:linear-gradient(135deg,var(--c),var(--c2));color:var(--on);padding:max(14px,env(safe-area-inset-top)) 14px 14px 16px;display:flex;align-items:center;gap:12px;position:relative}' +
    '.h:after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:14px;background:#f4f6fb;border-radius:14px 14px 0 0}' +
    '.av{width:44px;height:44px;border-radius:15px;background:#fff;color:var(--c);display:grid;place-items:center;overflow:hidden;flex:none;box-shadow:0 4px 12px rgba(0,0,0,.18);font-weight:800}.av img{width:100%;height:100%;object-fit:cover;display:block}.av .ic{width:24px;height:24px}' +
    '.hn{min-width:0;flex:1}.hn b{display:block;font-size:16px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.hn small{display:flex;align-items:center;gap:6px;opacity:.92;font-size:12.5px;margin-top:2px}.hn small i{width:7px;height:7px;border-radius:50%;background:#4ade80;box-shadow:0 0 0 3px rgba(74,222,128,.28)}' +
    '.cl{width:38px;height:38px;border-radius:12px;border:0;background:rgba(255,255,255,.18);color:inherit;display:grid;place-items:center;cursor:pointer;padding:0}.cl:hover{background:rgba(255,255,255,.28)}' +
    '.m{flex:1;overflow:auto;padding:14px 14px 6px;background:#f4f6fb;display:flex;flex-direction:column;gap:8px;overscroll-behavior:contain;scroll-behavior:smooth}' +
    '.r{display:flex;gap:8px;align-items:flex-end;max-width:92%}.r.u{align-self:flex-end;flex-direction:row-reverse}.r .sm{width:28px;height:28px;border-radius:10px;background:#fff;border:1px solid #e3e8f2;overflow:hidden;display:grid;place-items:center;color:var(--c);flex:none}.r .sm img{width:100%;height:100%;object-fit:cover}.r .sm .ic{width:16px;height:16px}.r.u .sm{display:none}' +
    '.x{padding:10px 13px;border-radius:18px;white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere;animation:in .18s ease-out}@keyframes in{from{opacity:0;transform:translateY(6px)}}' +
    '.a .x{background:#fff;border:1px solid #e3e8f2;border-bottom-left-radius:6px;box-shadow:0 1px 2px rgba(15,27,51,.04)}.u .x{background:linear-gradient(135deg,var(--c),var(--c2));color:var(--on);border-bottom-right-radius:6px}' +
    '.s .x{background:#e9f8ef;border:1px solid #bfe5cd;border-bottom-left-radius:6px}.x a{color:inherit;text-decoration:underline}.x img{max-width:100%;max-height:220px;border-radius:12px;display:block}.x img+*{margin-top:6px}' +
    '.tp .x{display:flex;gap:4px;padding:13px 14px}.tp i{width:7px;height:7px;border-radius:50%;background:#9aa8c2;animation:dt 1.2s infinite}.tp i:nth-child(2){animation-delay:.18s}.tp i:nth-child(3){animation-delay:.36s}@keyframes dt{0%,60%,100%{transform:none;opacity:.5}30%{transform:translateY(-4px);opacity:1}}' +
    '.q{display:flex;flex-wrap:wrap;gap:8px;padding:2px 0 6px 36px}.q button{border:1.5px solid color-mix(in srgb,var(--c) 40%,#fff);background:#fff;color:var(--c);border-radius:999px;padding:8px 14px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;animation:in .25s ease-out}.q button:hover{background:var(--c);color:var(--on)}' +
    '.pv{display:none;align-items:center;gap:10px;padding:8px 12px;background:#fff;border-top:1px solid #e3e8f2}.pv.on{display:flex}.pv img{width:44px;height:44px;border-radius:10px;object-fit:cover}.pv span{flex:1;font-size:13px;color:#5d6b85}.pv button{border:0;background:#eef1f7;border-radius:10px;width:32px;height:32px;display:grid;place-items:center;cursor:pointer;color:#44516b;padding:0}.pv .ic{width:16px;height:16px}' +
    '.f{display:flex;gap:8px;padding:10px 12px;background:#fff;border-top:1px solid #e3e8f2;align-items:flex-end}.f:has(+.pv.on){border-top:0}' +
    '.f textarea{flex:1;resize:none;border:1.5px solid #dbe2ef;border-radius:16px;padding:10px 13px;font:inherit;font-size:16px;max-height:100px;outline:none;background:#f9fafd;color:#0f1b33;min-height:44px}.f textarea:focus{border-color:var(--c);background:#fff}' +
    '.f button{border:0;border-radius:15px;width:44px;height:44px;display:grid;place-items:center;cursor:pointer;padding:0;flex:none}.f .at{background:#eef1f7;color:#44516b}.f .sn{background:linear-gradient(135deg,var(--c),var(--c2));color:var(--on)}.f .sn:disabled{opacity:.5}' +
    '.n{font-size:11.5px;color:#8b97ae;text-align:center;padding:0 12px max(10px,env(safe-area-inset-bottom));background:#fff}.n b{color:#5d6b88;letter-spacing:.03em}' +
    '@media(max-width:520px){.p{inset:0;bottom:0;width:100%;max-width:none;height:var(--vh,100dvh);max-height:none;border-radius:0}.b{width:58px;height:58px}}' +
    '@media(prefers-reduced-motion:reduce){*{animation:none!important;scroll-behavior:auto!important}}';
  var shell = document.createElement('div'); shell.className = 'w';
  var st = document.createElement('style'); st.textContent = css; root.appendChild(st); root.appendChild(shell);
  shell.innerHTML = '<button class="b" aria-label="Открыть чат с ассистентом">' + ic('chat') + '</button>' +
    '<div class="p" role="dialog" aria-label="Чат с ассистентом"><div class="h"><div class="av"><span class="avi"></span></div><div class="hn"><b class="nm">Ассистент</b><small><i></i><span class="sub">онлайн · отвечает круглосуточно</span></small></div><button class="cl" aria-label="Свернуть чат">' + ic('x') + '</button></div>' +
    '<div class="m" aria-live="polite"></div><div class="pv"><img alt=""><span>Фото прикреплено. Напишите, что показать, и отправьте.</span><button aria-label="Убрать фото">' + ic('x') + '</button></div>' +
    '<div class="f"><button class="at" aria-label="Прикрепить фото">' + ic('clip') + '</button><textarea rows="1" placeholder="Напишите сообщение…" maxlength="1500" aria-label="Сообщение"></textarea><button class="sn" aria-label="Отправить">' + ic('send') + '</button></div>' +
    '<div class="n">Ассистент — нейросеть. Точные цены и сроки подтверждает мастер. · на платформе <b>ALPARTA</b></div><input type="file" accept="image/*" hidden></div>';
  (document.body || document.documentElement).appendChild(host);
  var $ = function (q) { return shell.querySelector(q); };
  var b = $('.b'), p = $('.p'), m = $('.m'), ta = $('textarea'), fi = $('input[type=file]'), pv = $('.pv'), sn = $('.sn');
  var cfg = null, started = false, lastStaff = 0, pend = null, busy = false, chipsEl = null, avHtml = '', nm = 'СТО';
  function hex(v) { return /^#[0-9a-f]{6}$/i.test(v || '') ? v : null; }
  function lum(h) { var n = parseInt(h.slice(1), 16), c = [n >> 16 & 255, n >> 8 & 255, n & 255].map(function (x) { x /= 255; return x <= .03928 ? x / 12.92 : Math.pow((x + .055) / 1.055, 2.4); }); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; }
  function brand(c1, c2) { c1 = hex(own) || hex(c1) || '#1f4e8c'; c2 = hex(own) ? c1 : (hex(c2) || '#18b0f5'); shell.style.setProperty('--c', c1); shell.style.setProperty('--c2', c2); shell.style.setProperty('--on', lum(c1) > .5 ? '#10192b' : '#fff'); }
  brand();
  function setAvatar(c) {   // shop logo -> otherwise assistant illustration -> otherwise icon
    var src = c && c.logo ? c.logo : ASSETS + '/img/avatar.webp'; var im = new Image();
    im.onload = function () { avHtml = '<img src="' + src.replace(/"/g, '') + '" alt="">'; $('.avi').innerHTML = avHtml; };
    im.onerror = function () { avHtml = ic('spark'); $('.avi').innerHTML = avHtml; }; im.src = src; $('.avi').innerHTML = ic('spark');
  }
  setAvatar(null);
  fetch(API + '/config?key=' + encodeURIComponent(key)).then(function (r) { return r.json(); }).then(function (c) {
    cfg = c; if (c.brand) { brand(c.brand.color, c.brand.color2); setAvatar(c.brand); }
    nm = c.name || 'СТО'; $('.nm').textContent = (c.persona || 'Ассистент') + ' · ' + nm;
  }).catch(function () { });
  function linkify(el, t) { var re = /(https?:\/\/[^\s<>"']+|\+?\d[\d\s().-]{8,}\d)/g, i = 0, mm; while ((mm = re.exec(t))) { if (mm.index > i) el.appendChild(document.createTextNode(t.slice(i, mm.index))); var a = document.createElement('a'), v = mm[0]; if (/^http/.test(v)) { a.href = v; a.target = '_blank'; a.rel = 'noopener'; } else a.href = 'tel:' + v.replace(/[^\d+]/g, ''); a.textContent = v; el.appendChild(a); i = mm.index + v.length; } if (i < t.length) el.appendChild(document.createTextNode(t.slice(i))); }
  function add(t, c, img) {
    var r = document.createElement('div'); r.className = 'r ' + c; var sm = document.createElement('span'); sm.className = 'sm'; sm.innerHTML = avHtml || ic('spark');
    var d = document.createElement('div'); d.className = 'x'; if (img) { var i = document.createElement('img'); i.src = img; i.alt = ''; d.appendChild(i); } if (t) { var sp = document.createElement('div'); linkify(sp, t); d.appendChild(sp); }
    r.appendChild(sm); r.appendChild(d); m.appendChild(r); m.scrollTop = m.scrollHeight; return r;
  }
  function typing() { var r = document.createElement('div'); r.className = 'r a tp'; r.innerHTML = '<span class="sm">' + (avHtml || ic('spark')) + '</span><div class="x"><i></i><i></i><i></i></div>'; m.appendChild(r); m.scrollTop = m.scrollHeight; return r; }
  function chips() {
    var list = (cfg && cfg.chips && cfg.chips.length ? cfg.chips : ['Сколько стоит ТО?', 'Записаться на диагностику', 'Стук в подвеске', 'Нужна замена масла']).slice(0, 4);
    chipsEl = document.createElement('div'); chipsEl.className = 'q';
    list.forEach(function (t) { var x = document.createElement('button'); x.type = 'button'; x.textContent = t; x.onclick = function () { ta.value = t; send(); }; chipsEl.appendChild(x); });
    m.appendChild(chipsEl); m.scrollTop = m.scrollHeight;
  }
  var pt = null;
  function fit() { var vv = window.visualViewport; if (vv) shell.style.setProperty('--vh', vv.height + 'px'); }
  function lockBody(on) { if (!window.matchMedia('(max-width:520px)').matches) return; document.documentElement.style.overflow = on ? 'hidden' : ''; }
  function open() {
    p.classList.add('on'); b.classList.add('hide'); fit(); lockBody(true);
    if (!started) { started = true; var g = (cfg && cfg.greeting) || 'Здравствуйте! Чем помочь?'; setTimeout(function () { add(g, 'a'); chips(); }, 150); pt = setInterval(poll, 8000); }
    setTimeout(function () { if (!window.matchMedia('(max-width:520px)').matches) ta.focus(); }, 80);
  }
  function close() { p.classList.remove('on'); b.classList.remove('hide'); lockBody(false); }
  if (window.visualViewport) window.visualViewport.addEventListener('resize', fit);
  b.onclick = open; $('.cl').onclick = close; document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && p.classList.contains('on')) close(); });
  function poll() { if (!p.classList.contains('on') || busy) return; fetch(API + '/poll?key=' + encodeURIComponent(key) + '&sid=' + sid + '&after=' + lastStaff).then(function (r) { return r.json(); }).then(function (j) { (j.msgs || []).forEach(function (x) { lastStaff = Math.max(lastStaff, x.id); add(x.text, 's'); }); }).catch(function () { }); }
  function setPend(v) { pend = v; pv.classList.toggle('on', !!v); if (v) pv.querySelector('img').src = v; }
  function send() {
    var t = ta.value.trim(); if ((!t && !pend) || busy) return; busy = true; sn.disabled = true; ta.value = ''; ta.style.height = 'auto';
    if (chipsEl) { chipsEl.remove(); chipsEl = null; }
    add(t, 'u', pend); var photos = pend ? [pend] : []; setPend(null); var tp = typing();
    fetch(API + '/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: key, sid: sid, text: t, photos: photos }) }).then(function (r) { return r.json(); })
      .then(function (j) { tp.remove(); if (j.ok === false) add(j.error || 'Не получилось отправить, попробуйте ещё раз.', 'a'); (j.replies || []).forEach(function (x) { add(x, 'a'); }); })
      .catch(function () { tp.remove(); add('Нет связи. Попробуйте ещё раз или позвоните в СТО.', 'a'); }).then(function () { busy = false; sn.disabled = false; });
  }
  sn.onclick = send; ta.onkeydown = function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };
  ta.oninput = function () { ta.style.height = 'auto'; ta.style.height = Math.min(100, ta.scrollHeight) + 'px'; };
  $('.at').onclick = function () { fi.click(); }; pv.querySelector('button').onclick = function () { setPend(null); };
  fi.onchange = function () { var f = fi.files[0]; fi.value = ''; if (!f) return; var img = new Image(), u = URL.createObjectURL(f); img.onload = function () { var k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); setPend(c.toDataURL('image/jpeg', 0.82)); URL.revokeObjectURL(u); }; img.src = u; };
  if (s.getAttribute('data-open') === '1' && !window.matchMedia('(max-width:520px)').matches) { var go = function () { open(); }; if (cfg) go(); else setTimeout(go, 400); }
})();
