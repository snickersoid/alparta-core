/* Public page for the client to approve extra works (no login, via a random link).
   Styling: approve.css. Shop brand and icons come from approvalPage (window.__PUB). Request logic is unchanged. */
(function () {
  const root = document.getElementById('pub'), api = root.dataset.api, P = window.__PUB || { ic: {} };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => (Math.round((+n || 0) * 100) / 100).toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const I = (n, c) => `<svg class="ic${c ? ' ' + c : ''}" viewBox="0 0 24 24" aria-hidden="true">${P.ic[n] || ''}</svg>`;
  const plural = (n, a) => a[n % 10 === 1 && n % 100 !== 11 ? 0 : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 1 : 2];
  const mark = P.logo ? `<span class="bmark"><img src="${esc(P.logo)}" alt=""></span>` : `<span class="bmark mono">${esc(P.initials || 'A')}</span>`;
  const foot = `<div class="ft">на платформе <b>ALPARTA</b></div>`;
  let sigDirty = false;

  function head(d, sub) {
    const o = d && d.order, car = o ? [o.make, o.model].filter(Boolean).join(' ') + (o.plate ? ' · ' + o.plate : '') : '';
    return `<header class="hd">${mark}<div class="t"><b>${esc(P.name || (d && d.shop) || 'Автосервис')}</b><span>${esc(sub || 'Согласование работ')}</span></div></header>` +
      (o ? `<div class="car"><span class="cic">${I('car')}</span><div><b>Заказ-наряд ${esc(o.number)}</b><span>${esc(car.trim() || 'Автомобиль')}</span></div></div>` : '');
  }
  function screen(kind, title, text, extra, imgName) {
    const ic = { ok: 'check', no: 'x', exp: 'clock', bad: 'ban' }[kind];
    return `<div class="end ${kind}"><div class="eic"><img src="${esc(P.base)}/wo/assets/img/${imgName}.webp" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display=''"><span class="eb" style="display:none">${I(ic)}</span></div><h2>${esc(title)}</h2><p>${esc(text)}</p>${extra || ''}</div>`;
  }
  function load() {
    fetch(api).then(r => r.json()).then(d => {
      if (!d.ok) { root.innerHTML = head(null) + screen('bad', 'Ссылка недействительна', 'Возможно, она набрана с ошибкой или уже отозвана. Обратитесь в автосервис, и мастер пришлёт новую.', '', 'expired') + foot; return; }
      render(d);
    }).catch(() => { root.innerHTML = head(null) + screen('bad', 'Не удалось загрузить', 'Проверьте интернет и обновите страницу.', '<button class="btn p" onclick="location.reload()">' + I('refresh') + 'Обновить</button>', 'expired') + foot; });
  }
  function render(d) {
    const o = d.order, st = d.approval.status;
    if (st !== 'pending') {
      const expired = st === 'expired', rej = st === 'rejected' || st === 'declined';
      const cm = d.approval.comment ? `<div class="cmq"><small>Ваш комментарий</small>${esc(d.approval.comment)}</div>` : '';
      root.innerHTML = head(d, expired ? 'Срок ссылки истёк' : 'Ответ получен') + (expired
        ? screen('exp', 'Срок ссылки истёк', 'Позвоните в сервис, и мастер пришлёт новую ссылку.', '', 'expired')
        : screen(rej ? 'no' : 'ok', 'Спасибо, ответ получен', 'Автосервис уже видит ваше решение' + (rej ? '.' : ' и приступит к работе.'), cm, rej ? 'expired' : 'done')) + foot;
      return;
    }
    const n = d.works.length + d.parts.length;
    let h = head(d, 'Нужно ваше согласие');
    if (d.approval.message) h += `<div class="note">${I('wrench')}<div><small>Сообщение мастера</small>${esc(d.approval.message)}</div></div>`;
    h += `<section class="card"><div class="ch"><h2>Дополнительные работы</h2><p>Отметьте то, что согласны выполнить. Снятые позиции делать не будем.</p></div><div id="items">`;
    d.works.forEach(w => h += `<div class="it"><input type="checkbox" id="w${w.id}" data-k="w" data-id="${w.id}" data-s="${w.price}" checked><label for="w${w.id}"><span class="cb">${I('check')}</span><span class="tx"><b>${esc(w.name)}</b><small>Работа · ${w.hours} н/ч</small></span><span class="s">${money(w.price)} ₽</span></label></div>`);
    d.parts.forEach(p => h += `<div class="it"><input type="checkbox" id="p${p.id}" data-k="p" data-id="${p.id}" data-s="${p.sum}" checked><label for="p${p.id}"><span class="cb">${I('check')}</span><span class="tx"><b>${esc([p.brand, p.name].filter(Boolean).join(' '))}</b><small>Запчасть · ${p.qty} шт × ${money(p.price)} ₽</small></span><span class="s">${money(p.sum)} ₽</span></label></div>`);
    h += `</div><div class="tot"><span>Выбрано <b id="cnt">0</b> из ${n}</span><span class="sum" id="sum">0 ₽</span></div>`;
    const base = (o.total || 0); if (base > 0) h += `<p class="prev">${I('check')}Уже согласовано ранее: ${money(base)} ₽ (в наряде)</p>`;
    h += `</section><section class="card"><label class="fl" for="cm">Комментарий <i>необязательно</i></label><textarea id="cm" rows="2" placeholder="Например: заменить только левую сторону"></textarea>
<div class="sh"><label class="fl">Ваша подпись</label><button type="button" class="lnk" id="clr">${I('undo')}Очистить</button></div>
<div class="sigw" id="sigw"><canvas id="sg" class="sigc" width="840" height="300"></canvas><span class="sigh" id="sigh">${I('pen')}Распишитесь пальцем здесь</span><span class="sigl"></span></div>
<p class="hint">Подпись подтверждает согласие на отмеченные работы.</p><div id="msg" aria-live="polite"></div></section>
<div class="spacer"></div>
<div class="bar"><div class="bt"><span>Итого к согласованию</span><b id="sum2">0 ₽</b></div><div class="bb"><button class="btn g" id="no" type="button">Отказаться</button><button class="btn p" id="ok" type="button">${I('pen')}Согласовать</button></div></div>${foot}`;
    root.innerHTML = h; window.scrollTo(0, 0);
    const sum = () => { let s = 0, k = 0; root.querySelectorAll('#items input').forEach(i => { i.closest('.it').classList.toggle('off', !i.checked); if (i.checked) { s += +i.dataset.s; k++; } }); const t = money(s) + ' ₽'; document.getElementById('sum').textContent = t; document.getElementById('sum2').textContent = t; document.getElementById('cnt').textContent = k; return s; };
    root.querySelectorAll('#items input').forEach(i => i.onchange = sum); sum();
    const cv = document.getElementById('sg'), cx = cv.getContext('2d'); cx.lineWidth = 5; cx.lineCap = 'round'; cx.lineJoin = 'round'; cx.strokeStyle = '#14205a'; let dr = false;
    const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
    cv.onpointerdown = e => { dr = true; cv.setPointerCapture(e.pointerId); const [x, y] = pos(e); cx.beginPath(); cx.moveTo(x, y); e.preventDefault(); document.getElementById('sigw').classList.add('on'); };
    cv.onpointermove = e => { if (!dr) return; const [x, y] = pos(e); cx.lineTo(x, y); cx.stroke(); sigDirty = true; document.getElementById('sigh').style.opacity = 0; e.preventDefault(); };
    cv.onpointerup = cv.onpointercancel = () => { dr = false; };
    document.getElementById('clr').onclick = () => { cx.clearRect(0, 0, cv.width, cv.height); sigDirty = false; document.getElementById('sigh').style.opacity = 1; document.getElementById('sigw').classList.remove('on'); };
    const note = (t, c) => { const m = document.getElementById('msg'); m.innerHTML = `<div class="nt ${c}">${I('alert')}<span>${t}</span></div>`; m.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
    const lock = v => { document.getElementById('ok').disabled = document.getElementById('no').disabled = v; };
    const send = ok => {
      const w = [], p = [];
      if (ok) root.querySelectorAll('#items input:checked').forEach(i => (i.dataset.k === 'w' ? w : p).push(+i.dataset.id));
      if (ok && !w.length && !p.length) { note('Ничего не отмечено. Отметьте работы или нажмите «Отказаться».', 'err'); return; }
      if (ok && !sigDirty) { document.getElementById('sigw').classList.add('shake'); setTimeout(() => document.getElementById('sigw').classList.remove('shake'), 700); note('Поставьте подпись в поле выше. Так сервис будет уверен, что согласие дали вы.', 'warn'); return; }
      const total = sum(), cnt = w.length + p.length; lock(true);
      fetch(api, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ approveWorks: w, approveParts: p, comment: document.getElementById('cm').value, png: ok && sigDirty ? cv.toDataURL('image/png') : undefined, name: o.clientName }) })
        .then(r => r.json()).then(r => {
          if (!r.ok) { lock(false); note(esc(r.error || 'Ошибка'), 'err'); return; }
          const cn2 = r.approved != null ? r.approved : cnt, tt2 = r.approvedSum != null ? r.approvedSum : total; const det = ok ? `<div class="sumbox"><span>Согласовано ${cn2} ${plural(cn2, ['позиция', 'позиции', 'позиций'])}</span><b>${money(tt2)} ₽</b></div>` : '';
          root.innerHTML = head(d, 'Ответ передан') + (ok ? screen('ok', 'Работы согласованы', 'Мастер приступит к работе. Мы сообщим, когда автомобиль будет готов.', det, 'done') : screen('no', 'Вы отказались от работ', 'Автосервис свяжется с вами, чтобы обсудить дальнейшие шаги.', '', 'expired')) + foot; window.scrollTo(0, 0);
        })
        .catch(() => { lock(false); note('Нет связи, попробуйте ещё раз.', 'err'); });
    };
    document.getElementById('ok').onclick = () => send(true);
    document.getElementById('no').onclick = () => confirmSheet(() => send(false));
  }
  // refusal confirmation (instead of the system confirm)
  function confirmSheet(yes) {
    const s = document.createElement('div'); s.className = 'sheet';
    s.innerHTML = `<div class="sb"><div class="grip"></div><h3>Отказаться от всех работ?</h3><p>Автосервис не будет выполнять предложенные работы и свяжется с вами.</p><div class="bb"><button class="btn g" type="button" id="c-n">Вернуться</button><button class="btn r" type="button" id="c-y">Отказаться</button></div></div>`;
    document.body.appendChild(s); requestAnimationFrame(() => s.classList.add('on'));
    const close = () => { s.classList.remove('on'); setTimeout(() => s.remove(), 200); };
    s.onclick = e => { if (e.target === s) close(); }; s.querySelector('#c-n').onclick = close; s.querySelector('#c-y').onclick = () => { close(); yes(); };
  }
  load();
})();
