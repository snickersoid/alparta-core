/* ALPARTA STO - client camera viewer. Data: <script id=w-data type=application/json>{cams,token,exp} */
(function () {
  var W = JSON.parse(document.getElementById('w-data').textContent), C = W.cams, T = W.token;
  var $ = function (i) { return document.getElementById(i); };
  var v = $('v'), stage = $('stage'), state = $('state'), live = $('live'), cn = $('cn'), tabs = $('tabs');
  var h = null, cur = 0, gone = false, tmo = null, retries = 0;
  function set(kind, title, text, btn) {
    state.className = 'state on ' + kind; $('st-t').textContent = title; $('st-p').textContent = text || '';
    $('st-btn').style.display = btn ? '' : 'none'; live.hidden = true;
  }
  function ok() { state.className = 'state'; live.hidden = false; retries = 0; }
  function kill() { clearTimeout(tmo); if (h) { h.destroy(); h = null; } try { v.removeAttribute('src'); v.load(); } catch (e) { } }
  function bad(t, kind) { set(kind || 'off', kind === 'busy' ? 'Много просмотров' : 'Камера не отвечает', t || 'Не удаётся получить изображение. Попробуйте ещё раз.', true); }
  function play(i) {
    if (gone) return; cur = i; var c = C[i]; kill();
    [].forEach.call(tabs.querySelectorAll('button'), function (b, j) { b.classList.toggle('on', j === i); });
    cn.textContent = c.name; set('load', 'Подключаемся к камере', 'Обычно это занимает несколько секунд');
    var u = '/sto/cams/hls/' + T + '/' + c.id + '/index.m3u8';
    tmo = setTimeout(function () { if (state.classList.contains('load')) bad('Камера долго не отвечает. Нажмите «Повторить».'); }, 20000);
    if (window.Hls && Hls.isSupported()) {
      h = new Hls({ liveSyncDurationCount: 2, manifestLoadingMaxRetry: 2, manifestLoadingRetryDelay: 1500 });
      h.loadSource(u); h.attachMedia(v);
      h.on(Hls.Events.MANIFEST_PARSED, function () { v.play().catch(function () { }); });
      h.on(Hls.Events.ERROR, function (e, d) {
        if (!d.fatal) return; var code = d.response && d.response.code;
        if (code === 429) bad('Сейчас много зрителей. Повторите через минуту.', 'busy');
        else if (code === 404) { gone = true; kill(); set('gone', 'Ссылка больше не действует', 'Просмотр доступен только на время работ. Попросите в автосервисе новую ссылку.', false); }
        else if (retries++ < 1) setTimeout(function () { play(cur); }, 2500); else bad();
      });
    } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
      v.src = u; v.play().catch(function () { });
      v.onerror = function () { bad(); };
    } else bad('Этот браузер не поддерживает видео. Откройте ссылку в Safari или Chrome.');
  }
  v.addEventListener('playing', ok);
  C.forEach(function (c, i) {
    var b = document.createElement('button'); b.type = 'button';
    b.innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + W.cam + '</svg><span></span>'; b.lastChild.textContent = c.name.replace(/\(.*\)/, '').replace(/^Камера:\s*/, '').slice(0, 28) || ('Камера ' + (i + 1));
    b.onclick = function () { play(i); }; tabs.appendChild(b);
  });
  if (C.length < 2) tabs.style.display = 'none';
  $('st-btn').onclick = function () { retries = 0; play(cur); };
  $('b-re').onclick = function () { retries = 0; play(cur); };
  $('b-mu').onclick = function () { v.muted = !v.muted; $('b-mu').innerHTML = v.muted ? W.icMute : W.icVol; $('b-mu').setAttribute('aria-label', v.muted ? 'Включить звук' : 'Выключить звук'); };
  function isFs() { return document.fullscreenElement || document.webkitFullscreenElement; }
  $('b-fs').onclick = function () {
    if (isFs()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    var f = stage.requestFullscreen || stage.webkitRequestFullscreen;
    if (f) f.call(stage); else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
  };
  function fsch() { $('b-fs').innerHTML = isFs() ? W.icShrink : W.icExpand; }
  document.addEventListener('fullscreenchange', fsch); document.addEventListener('webkitfullscreenchange', fsch);
  // do not stream while the tab is hidden
  document.addEventListener('visibilitychange', function () { if (gone || !C.length) return; if (document.hidden) { kill(); } else play(cur); });
  // link lifetime countdown
  function left() {
    var m = Math.floor((W.exp - Date.now()) / 60000), el = $('left');
    if (m <= 0) { gone = true; kill(); set('gone', 'Срок ссылки закончился', 'Попросите в автосервисе новую ссылку.', false); el.textContent = 'срок истёк'; return; }
    el.textContent = m >= 60 ? 'ещё ' + Math.floor(m / 60) + ' ч ' + (m % 60) + ' мин' : 'ещё ' + m + ' мин';
  }
  left(); setInterval(left, 30000);
  if (C.length) play(0); else set('off', 'Камеры недоступны', 'Сейчас нет доступных камер. Обратитесь в автосервис.', false);
})();
