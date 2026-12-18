// ALPARTA AI consultant page for the browser extension (the extension also works as an online consultant).
// Same consultant as on shop sites (widget.js from WIDGET_HOST, key WIDGET_EXT_KEY), window expanded to the full page.
// ?embed=1 embeds it in the extension window (no site header, no close button); ?q=... asks a question right away.
module.exports = function mount(app) {
  app.get('/assistant', (req, res) => {
    const key = process.env.WIDGET_EXT_KEY || process.env.WIDGET_DEMO_KEY || '';
    const embed = req.query.embed === '1';
    const q = String(req.query.q || '').slice(0, 200);
    // embedding is allowed only for our own site and browser extensions
    res.removeHeader('X-Frame-Options');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self' chrome-extension: moz-extension: extension:");
    res.setHeader('Permissions-Policy', 'microphone=(self)');
    res.send(`<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>ИИ-консультант ALPARTA — подбор автозапчастей</title><meta name=description content="Спросите ИИ-консультанта ALPARTA: подбор запчастей по номеру, VIN или марке машины, аналоги, цены и сроки.">
<meta name=robots content="${embed ? 'noindex' : 'index,follow'}"><link rel=canonical href="https://alparta.ru/assistant"><meta name=theme-color content="#0a1a3f">
<link rel=icon href=/favicon.ico sizes=any><link rel=apple-touch-icon href=/apple-touch-icon.png>
<link rel=preconnect href=https://fonts.googleapis.com><link rel=preconnect href=https://fonts.gstatic.com crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;600;700;800&display=swap" rel=stylesheet>
<meta property=og:title content="ИИ-консультант ALPARTA"><meta property=og:description content="Подбор автозапчастей по номеру, VIN или машине."><meta property=og:image content="https://alparta.ru/og.jpg">
<style>
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{font:15px/1.5 Manrope,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:${embed ? '#fff' : 'radial-gradient(900px 500px at 85% -10%,rgba(24,176,245,.35),transparent 60%),linear-gradient(160deg,#060f28,#0a1a3f 55%,#0d2a66)'};color:#fff;overflow:hidden}
.top{display:${embed ? 'none' : 'flex'};align-items:center;justify-content:space-between;gap:12px;padding:14px 24px}
.top a{color:#c4d3ef;text-decoration:none;font-weight:700;font-size:14px}.top img{height:30px;vertical-align:middle;background:#fff;border-radius:8px;padding:3px}.top .w{height:15px;background:none;padding:0;margin-left:8px}
.hint{position:fixed;left:24px;bottom:22px;max-width:300px;color:#9fb6de;font-size:13.5px;display:${embed ? 'none' : 'block'}}
.hint b{color:#fff;display:block;font-size:15px;margin-bottom:4px}
.load{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:12px;color:${embed ? '#5d6b85' : '#c4d3ef'};font-weight:600;z-index:1}
.load i{width:34px;height:34px;border-radius:50%;border:3px solid rgba(24,176,245,.25);border-top-color:#18b0f5;animation:s .8s linear infinite}@keyframes s{to{transform:rotate(360deg)}}
@media(max-width:900px){.hint{display:none}}
</style></head><body>
<div class=top><a href=/><img src=/mark.png alt=""><img class=w src=/word-white.png alt=Alparta></a><a href=/extension/>Расширение для браузера →</a></div>
<div class=hint><h1 style="font-size:15px;margin:0 0 4px;color:#fff">ИИ-консультант ALPARTA</h1>Пишите или говорите голосом: номер детали, VIN или «колодки на Солярис 2017». Покажу подходящие детали, аналоги, цены и сроки.</div>
<div class=load id=load><i></i>Загружаем консультанта…</div>
<script src="https://${process.env.WIDGET_HOST || ''}/widget.js" data-key="${key}" async></script>
<script>
(function () {
  var EMBED = ${embed ? 'true' : 'false'}, Q = ${JSON.stringify(q)};
  var CSS = EMBED
    ? '.btn,.tease,.teaser,.x{display:none!important}.panel{position:fixed!important;inset:0!important;right:0!important;bottom:0!important;width:100%!important;max-width:100%!important;height:100%!important;max-height:100%!important;border-radius:0!important;box-shadow:none!important;display:flex!important}'
    : '.btn,.tease,.teaser{display:none!important}.panel{position:fixed!important;left:50%!important;top:calc(50% + 28px)!important;right:auto!important;bottom:auto!important;transform:translate(-50%,-50%)!important;width:min(780px,calc(100vw - 32px))!important;max-width:none!important;height:min(760px,calc(100vh - 110px))!important;max-height:none!important;border-radius:20px!important;box-shadow:0 40px 100px rgba(0,0,0,.45)!important;display:flex!important}@media(max-width:600px){.panel{top:50%!important;width:100vw!important;height:100%!important;border-radius:0!important}}';
  var tries = 0;
  (function wait() {
    var host = Array.prototype.slice.call(document.querySelectorAll('body *')).filter(function (e) { return e.shadowRoot && e.shadowRoot.querySelector('.panel'); })[0];
    if (!host) { if (++tries < 150) return setTimeout(wait, 100); document.getElementById('load').textContent = 'Консультант не загрузился. Обновите страницу.'; return; }
    var sr = host.shadowRoot, st = document.createElement('style'); st.textContent = CSS; sr.appendChild(st);
    var btn = sr.querySelector('.btn'); if (btn) btn.click();
    // if the window is closed (on a standalone page), reopen it so the page is never empty
    var x = sr.querySelector('.x'); if (x && !EMBED) x.addEventListener('click', function () { setTimeout(function () { if (btn) btn.click(); }, 50); });
    document.getElementById('load').remove();
    if (Q) setTimeout(function () {
      var inp = sr.querySelector('.in'), form = sr.querySelector('form.form') || (inp && inp.form);
      if (!inp || !form) return; inp.value = Q; inp.dispatchEvent(new Event('input', { bubbles: true }));
      if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event('submit', { cancelable: true }));
    }, 400);
    else setTimeout(function () { var inp = sr.querySelector('.in'); if (inp) inp.focus(); }, 300);
  })();
})();
</script></body></html>`);
  });
};
