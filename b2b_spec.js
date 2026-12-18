// B2B demo: a special-equipment manager assistant. /b2b/spec - sign in with e-mail and password, then a full-screen chat with dialog history.
// Access only for users listed in the b2b_access table (and ALPARTA admins). Answers come from the consultant engine (spec mode) using an internal token.
// Rollback: remove the require('./b2b_spec') line from server.js; the b2b_* tables can stay.
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');

const KEY_FILE = process.env.B2B_SPEC_KEY_FILE || '';
const TOKEN_FILE = process.env.B2B_TOKEN_FILE || '';
const ENGINE_HOST = process.env.B2B_ENGINE_HOST || '', ENGINE_PORT = Number(process.env.B2B_ENGINE_PORT) || 0;
const readTrim = f => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };

module.exports = function (app, { db, login, hashPass, sameHash, tooMany, clientIp, isAdmin }) {
  db.exec(`CREATE TABLE IF NOT EXISTS b2b_access (user_id INTEGER NOT NULL, product TEXT NOT NULL, note TEXT, created_at TEXT DEFAULT (datetime('now')), PRIMARY KEY (user_id, product));
    CREATE TABLE IF NOT EXISTS b2b_chats (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, product TEXT NOT NULL, title TEXT, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS b2b_msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, used TEXT, ms INTEGER, created_at TEXT DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS b2b_chats_user ON b2b_chats (user_id, product, updated_at);
    CREATE INDEX IF NOT EXISTS b2b_msgs_chat ON b2b_msgs (chat_id, id);`);
  const PRODUCT = 'spec';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function w(fn) { for (let i = 0; ; i++) { try { return fn(); } catch (e) { if (i >= 7 || !/locked|busy/i.test(String(e.message))) throw e; await sleep(300 * (i + 1)); } } }   // the ALPARTA database is shared, writes can hit "locked"
  const hasAccess = u => !!u && (isAdmin(u) || !!db.prepare('SELECT 1 FROM b2b_access WHERE user_id=? AND product=?').get(u.id, PRODUCT));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const noindex = res => { res.set({ 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'no-store' }); };

  const CSS = `
:root{--bg:#f4f6f9;--panel:#fff;--panel2:#eef2f7;--ink:#14202e;--mut:#5b6b7e;--line:#d9e0ea;--acc:#1f4e8c;--accink:#fff;--user:#e3edf9;--warn:#8a5a00;--warnbg:#fff4d6;--code:#eef2f7}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0e141c;--panel:#161e29;--panel2:#1c2634;--ink:#e6edf5;--mut:#98a8bb;--line:#2a374a;--acc:#5b9bf0;--accink:#06101d;--user:#1f3350;--warn:#f1c566;--warnbg:#3a2f12;--code:#1c2634}}
:root[data-theme="dark"]{--bg:#0e141c;--panel:#161e29;--panel2:#1c2634;--ink:#e6edf5;--mut:#98a8bb;--line:#2a374a;--acc:#5b9bf0;--accink:#06101d;--user:#1f3350;--warn:#f1c566;--warnbg:#3a2f12;--code:#1c2634}
*{box-sizing:border-box}html,body{margin:0;height:100%}body{background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,"Segoe UI",Roboto,Inter,Arial,sans-serif}
button,input,textarea{font:inherit;color:inherit}a{color:var(--acc)}`;

  function loginPage(err, email) {
    return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Ассистент менеджера</title><style>${CSS}
.wrap{min-height:100%;display:flex;align-items:center;justify-content:center;padding:24px 16px}
.card{width:100%;max-width:400px;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:28px 24px}
h1{font-size:21px;line-height:1.25;margin:0 0 10px}p{color:var(--mut);margin:0 0 18px}label{display:block;font-size:13px;color:var(--mut);margin:12px 0 4px}
input{width:100%;padding:11px 12px;border-radius:9px;border:1px solid var(--line);background:var(--bg)}input:focus{outline:2px solid var(--acc);outline-offset:0}
button{width:100%;margin-top:18px;padding:12px;border:0;border-radius:9px;background:var(--acc);color:var(--accink);font-weight:600;cursor:pointer}
.err{background:var(--warnbg);color:var(--warn);padding:9px 12px;border-radius:8px;margin-bottom:10px;font-size:14px}.foot{margin-top:16px;font-size:12.5px;color:var(--mut)}
</style></head><body><div class="wrap"><form class="card" method="post" action="/b2b/spec/login">
<h1>Ассистент менеджера спецтехники</h1><p>Номера деталей, кроссы, применяемость, подбор по технике. Закрытый показ для сотрудников магазина.</p>
${err ? `<div class="err">${esc(err)}</div>` : ''}
<label for="e">Почта</label><input id="e" name="email" type="email" autocomplete="username" required value="${esc(email || '')}">
<label for="p">Пароль</label><input id="p" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Войти</button><div class="foot">Нет доступа или забыли пароль? Напишите в ALPARTA.</div></form></div></body></html>`;
  }

  const APP_JS = String.raw`
(function(){
var $=function(s){return document.querySelector(s)};
var msgs=$('#msgs'),inp=$('#inp'),sendBtn=$('#send'),list=$('#list'),side=$('#side');
var cur=0,busy=false;
function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function inl(s){
  s=esc(s);
  s=s.replace(/\x60([^\x60]+)\x60/g,'<code>$1</code>');
  s=s.replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>');
  s=s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return s;
}
function cells(l){l=l.trim();if(l[0]==='|')l=l.slice(1);if(l[l.length-1]==='|')l=l.slice(0,-1);return l.split('|').map(function(c){return c.trim()})}
function md(src){
  var L=String(src).replace(/\r/g,'').split('\n'),o=[],i=0,inList=false;
  function closeList(){if(inList){o.push('</ul>');inList=false}}
  while(i<L.length){
    var l=L[i];
    if(/^\s*\|.*\|\s*$/.test(l)&&i+1<L.length&&/^\s*\|?\s*:?-{2,}/.test(L[i+1])){
      closeList();var h=cells(l);i+=2;var rows=[];
      while(i<L.length&&/^\s*\|.*\|\s*$/.test(L[i])){rows.push(cells(L[i]));i++}
      o.push('<div class="tw"><table><thead><tr>'+h.map(function(c){return '<th>'+inl(c)+'</th>'}).join('')+'</tr></thead><tbody>'+rows.map(function(r){return '<tr>'+r.map(function(c){return '<td>'+inl(c)+'</td>'}).join('')+'</tr>'}).join('')+'</tbody></table></div>');
      continue;
    }
    var m=/^\s*[-*•]\s+(.*)$/.exec(l);
    if(m){if(!inList){o.push('<ul>');inList=true}o.push('<li>'+inl(m[1])+'</li>');i++;continue}
    closeList();
    if(/^\s*$/.test(l)){i++;continue}
    var hd=/^#{1,4}\s+(.*)$/.exec(l);
    if(hd){o.push('<h4>'+inl(hd[1])+'</h4>');i++;continue}
    o.push('<p>'+inl(l)+'</p>');i++;
  }
  closeList();return o.join('');
}
function add(role,text,meta){
  var d=document.createElement('div');d.className='m '+role;
  if(role==='user')d.textContent=text;else d.innerHTML=md(text)+(meta?'<div class="meta">'+esc(meta)+'</div>':'');
  msgs.appendChild(d);msgs.scrollTop=msgs.scrollHeight;return d;
}
function api(method,url,body){
  return fetch(url,{method:method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined,credentials:'same-origin'}).then(function(r){
    if(r.status===401){location.reload();throw new Error('auth')}
    return r.json();
  });
}
function loadList(){
  return api('GET','/b2b/spec/api/chats').then(function(d){
    list.innerHTML='';
    (d.chats||[]).forEach(function(c){
      var a=document.createElement('div');a.className='ci'+(c.id===cur?' on':'');
      var t=document.createElement('button');t.className='ct';t.textContent=c.title||'Диалог';t.onclick=function(){openChat(c.id)};
      var x=document.createElement('button');x.className='cx';x.title='Удалить диалог';x.setAttribute('aria-label','Удалить диалог');x.textContent='×';x.onclick=function(){if(confirm('Удалить этот диалог?'))api('DELETE','/b2b/spec/api/chats/'+c.id).then(function(){if(cur===c.id)newChat();loadList()})};
      a.appendChild(t);a.appendChild(x);list.appendChild(a);
    });
  });
}
function welcome(){
  msgs.innerHTML='<div class="hello"><h2>Что ищем?</h2><p>Номер детали, модель и двигатель техники или вопрос по подбору. Ответы: база ALPARTA (кроссы, OEM-каталоги) и, если там пусто, открытые каталоги с пометкой источника.</p><div class="chips">'+
  ['SOE518','LF777','1R-0750','600-211-1340','32/925694','Фильтры на CAT 320D, двигатель C6.4','Фильтры на Perkins 1104C-44T'].map(function(s){return '<button class="chip" data-q="'+esc(s)+'">'+esc(s)+'</button>'}).join('')+'</div></div>';
  Array.prototype.forEach.call(msgs.querySelectorAll('.chip'),function(b){b.onclick=function(){inp.value=b.getAttribute('data-q');send()}});
}
function newChat(){cur=0;welcome();side.classList.remove('open');inp.focus();Array.prototype.forEach.call(list.children,function(c){c.classList.remove('on')})}
function openChat(id){
  api('GET','/b2b/spec/api/chats/'+id).then(function(d){
    cur=id;msgs.innerHTML='';
    (d.messages||[]).forEach(function(m){add(m.role,m.content,m.role==='assistant'&&m.used?'Источники: '+m.used:'')});
    side.classList.remove('open');loadList();
  });
}
function send(){
  var q=inp.value.trim();if(!q||busy)return;
  busy=true;sendBtn.disabled=true;inp.value='';grow();
  if(!cur)msgs.innerHTML='';
  add('user',q);
  var w=add('assistant','');w.classList.add('wait');w.innerHTML='<span class="dots"><i></i><i></i><i></i></span> ищу в базе, это до 30 секунд';
  api('POST','/b2b/spec/api/chat',{chat_id:cur,message:q}).then(function(d){
    w.classList.remove('wait');w.innerHTML=md(d.reply||'Нет ответа')+(d.used&&d.used.length?'<div class="meta">Инструменты: '+esc(d.used.join(', '))+'</div>':'');
    if(d.chat_id&&d.chat_id!==cur){cur=d.chat_id}
    msgs.scrollTop=Math.max(0,w.offsetTop-msgs.offsetTop-14);loadList();
  }).catch(function(e){w.classList.remove('wait');w.textContent='Не получилось получить ответ. Повторите вопрос.'}).then(function(){busy=false;sendBtn.disabled=false;inp.focus()});
}
function grow(){inp.style.height='auto';inp.style.height=Math.min(inp.scrollHeight,160)+'px'}
inp.addEventListener('input',grow);
inp.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send()}});
sendBtn.onclick=send;$('#new').onclick=newChat;$('#menu').onclick=function(){side.classList.toggle('open')};
$('#theme').onclick=function(){var r=document.documentElement,dark=r.getAttribute('data-theme')?r.getAttribute('data-theme')==='dark':matchMedia('(prefers-color-scheme: dark)').matches;var n=dark?'light':'dark';r.setAttribute('data-theme',n);try{localStorage.setItem('b2b-theme',n)}catch(e){}};
try{var t=localStorage.getItem('b2b-theme');if(t)document.documentElement.setAttribute('data-theme',t)}catch(e){}
welcome();loadList();
})();`;

  function appPage(user) {
    return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Ассистент менеджера</title>
<script>try{var t=localStorage.getItem('b2b-theme');if(t)document.documentElement.setAttribute('data-theme',t)}catch(e){}</script><style>${CSS}
body{overflow:hidden}.app{display:flex;height:100dvh}
.side{width:280px;flex:none;background:var(--panel);border-right:1px solid var(--line);display:flex;flex-direction:column}
.brand{padding:16px 16px 10px;font-weight:700;font-size:16px}.brand small{display:block;font-weight:400;color:var(--mut);font-size:12.5px;margin-top:2px}
.btn{border:1px solid var(--line);background:var(--panel2);border-radius:9px;padding:9px 12px;cursor:pointer}.btn:hover{border-color:var(--acc)}
#new{margin:0 12px 10px;font-weight:600}
#list{flex:1;overflow:auto;padding:0 8px}.ci{display:flex;align-items:center;border-radius:8px}.ci.on{background:var(--panel2)}.ci:hover{background:var(--panel2)}
.ct{flex:1;min-width:0;text-align:left;background:none;border:0;padding:9px 10px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:14px}
.cx{background:none;border:0;color:var(--mut);cursor:pointer;font-size:18px;padding:4px 10px;line-height:1}.cx:hover{color:var(--warn)}
.who{padding:12px 16px;border-top:1px solid var(--line);font-size:12.5px;color:var(--mut);display:flex;gap:8px;align-items:center;justify-content:space-between}
.who form{margin:0}.who button{background:none;border:0;color:var(--acc);cursor:pointer;padding:0;font-size:12.5px}
.main{flex:1;min-width:0;display:flex;flex-direction:column}
.top{display:flex;align-items:center;gap:10px;padding:10px 16px;border-bottom:1px solid var(--line);background:var(--panel)}.top .ttl{font-weight:600;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#menu{display:none}
#msgs{flex:1;overflow:auto;padding:20px 16px 8px;scroll-behavior:smooth}
.m{max-width:900px;margin:0 auto 14px;padding:11px 14px;border-radius:12px;overflow-wrap:anywhere}
.m.user{background:var(--user);margin-left:auto;margin-right:0;max-width:min(720px,88%);white-space:pre-wrap}.m.assistant{background:var(--panel);border:1px solid var(--line)}
.m p{margin:0 0 8px}.m p:last-child{margin-bottom:0}.m ul{margin:0 0 8px;padding-left:20px}.m h4{margin:10px 0 6px;font-size:15px}.m code{background:var(--code);padding:1px 5px;border-radius:5px;font-size:13.5px}
.tw{overflow-x:auto;margin:6px 0 10px;border:1px solid var(--line);border-radius:8px}table{border-collapse:collapse;width:100%;min-width:max-content;font-size:13.5px}td,th{overflow-wrap:normal;word-break:normal}td{max-width:300px}th,td{padding:6px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{background:var(--panel2);white-space:nowrap}tr:last-child td{border-bottom:0}
.meta{margin-top:8px;font-size:12px;color:var(--mut)}
.hello{max-width:760px;margin:6vh auto 0;text-align:center}.hello h2{margin:0 0 6px;font-size:24px}.hello p{color:var(--mut);margin:0 0 18px}
.chips{display:flex;flex-wrap:wrap;gap:8px;justify-content:center}.chip{border:1px solid var(--line);background:var(--panel);border-radius:999px;padding:8px 14px;cursor:pointer}.chip:hover{border-color:var(--acc);color:var(--acc)}
.dots i{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--mut);margin-right:3px;animation:b 1.2s infinite}.dots i:nth-child(2){animation-delay:.2s}.dots i:nth-child(3){animation-delay:.4s}@keyframes b{0%,80%,100%{opacity:.25}40%{opacity:1}}
.wait{color:var(--mut)}
.bar{padding:10px 16px 14px;background:var(--bg)}.box{max-width:900px;margin:0 auto;display:flex;gap:8px;align-items:flex-end;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:8px}
#inp{flex:1;border:0;background:none;resize:none;outline:none;max-height:160px;padding:6px 8px;min-height:36px}
#send{border:0;background:var(--acc);color:var(--accink);border-radius:10px;padding:9px 16px;font-weight:600;cursor:pointer}#send:disabled{opacity:.5}
.note{max-width:900px;margin:6px auto 0;font-size:12px;color:var(--mut);text-align:center}
@media (max-width:800px){.side{position:fixed;left:0;top:0;bottom:0;z-index:10;transform:translateX(-100%);transition:transform .2s;width:84%;max-width:320px}.side.open{transform:none;box-shadow:0 0 40px rgba(0,0,0,.35)}#menu{display:inline-block}
.m.user{max-width:92%}.hello{margin-top:3vh}.hello h2{font-size:21px}#send{padding:9px 12px}}
</style></head><body><div class="app">
<aside class="side" id="side"><div class="brand">Ассистент менеджера<small>спецтехника и грузовые</small></div><button class="btn" id="new">+ Новый диалог</button><div id="list"></div>
<div class="who"><span>${esc(user.email)}</span><form method="post" action="/b2b/spec/logout"><button type="submit">Выйти</button></form></div></aside>
<div class="main"><div class="top"><button class="btn" id="menu" aria-label="История диалогов">История</button><div class="ttl">Номера, кроссы, применяемость</div><button class="btn" id="theme" aria-label="Сменить тему">Тема</button></div>
<div id="msgs"></div>
<div class="bar"><div class="box"><textarea id="inp" rows="1" placeholder="Номер детали или вопрос" aria-label="Вопрос"></textarea><button id="send">Отправить</button></div>
<div class="note">Демо. Источники: база ALPARTA (кроссы, OEM-каталоги) и открытые каталоги с пометкой. Цены и наличие появятся после подключения ABCP магазина.</div></div></div>
</div><script>${APP_JS}</script></body></html>`;
  }

  const sess = (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'auth' });
    if (!hasAccess(req.user)) return res.status(403).json({ error: 'access' });
    noindex(res); next();
  };
  const json = require('express').json({ limit: '16kb' });

  app.get('/b2b/spec', (req, res) => {
    noindex(res);
    if (req.user && hasAccess(req.user)) return res.send(appPage(req.user));
    res.send(loginPage(req.user ? 'У этой учётной записи нет доступа к ассистенту.' : ''));
  });
  app.post('/b2b/spec/login', require('express').urlencoded({ extended: false, limit: '4kb' }), (req, res) => {
    noindex(res);
    const ip = clientIp(req);
    if (tooMany('b2blogin:' + ip, 12)) return res.status(429).send(loginPage('Слишком много попыток. Повторите через 10 минут.'));
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 120), pw = String(req.body.password || '').slice(0, 200);
    const u = email ? db.prepare('SELECT * FROM users WHERE email=?').get(email) : null;
    const ok = u && u.active && u.email_verified && u.pass_hash && sameHash(hashPass(pw, u.pass_salt), u.pass_hash);
    if (!ok) return res.status(401).send(loginPage('Почта или пароль не подошли.', email));
    if (!hasAccess(u)) return res.status(403).send(loginPage('У этой учётной записи нет доступа к ассистенту.', email));
    db.prepare("UPDATE users SET last_login=datetime('now'), last_ip=? WHERE id=?").run(ip, u.id);
    login(res, u);
    res.redirect('/b2b/spec');
  });
  app.post('/b2b/spec/logout', (req, res) => { res.clearCookie('al_sess'); res.clearCookie('al_as'); res.redirect('/b2b/spec'); });

  app.get('/b2b/spec/api/chats', sess, (req, res) => {
    res.json({ chats: db.prepare('SELECT id, title, updated_at FROM b2b_chats WHERE user_id=? AND product=? ORDER BY updated_at DESC, id DESC LIMIT 100').all(req.user.id, PRODUCT) });
  });
  app.get('/b2b/spec/api/chats/:id', sess, (req, res) => {
    const c = db.prepare('SELECT id FROM b2b_chats WHERE id=? AND user_id=? AND product=?').get(Number(req.params.id), req.user.id, PRODUCT);
    if (!c) return res.status(404).json({ error: 'нет такого диалога' });
    res.json({ messages: db.prepare('SELECT role, content, used FROM b2b_msgs WHERE chat_id=? ORDER BY id').all(c.id) });
  });
  app.delete('/b2b/spec/api/chats/:id', sess, (req, res) => {
    const c = db.prepare('SELECT id FROM b2b_chats WHERE id=? AND user_id=? AND product=?').get(Number(req.params.id), req.user.id, PRODUCT);
    if (c) { db.prepare('DELETE FROM b2b_msgs WHERE chat_id=?').run(c.id); db.prepare('DELETE FROM b2b_chats WHERE id=?').run(c.id); }
    res.json({ ok: true });
  });

  function askEngine(message, history, who) {
    return new Promise((resolve, reject) => {
      const body = JSON.stringify({ message, history });
      const r = http.request({ host: ENGINE_HOST, port: ENGINE_PORT, path: '/api/chat/spec', method: 'POST', timeout: 170000,
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-widget-key': readTrim(KEY_FILE), 'x-internal-token': readTrim(TOKEN_FILE), 'x-b2b-user': who } }, rs => {
        let b = ''; rs.on('data', d => b += d); rs.on('end', () => { try { resolve(JSON.parse(b)); } catch { reject(new Error('плохой ответ')); } });
      });
      r.on('timeout', () => r.destroy(new Error('таймаут'))); r.on('error', reject); r.end(body);
    });
  }
  app.post('/b2b/spec/api/chat', sess, json, async (req, res) => {
    const message = String((req.body && req.body.message) || '').trim().slice(0, 2000);
    if (!message) return res.json({ reply: 'Пустой вопрос.' });
    let chat = Number(req.body.chat_id) ? db.prepare('SELECT * FROM b2b_chats WHERE id=? AND user_id=? AND product=?').get(Number(req.body.chat_id), req.user.id, PRODUCT) : null;
    if (!chat) {
      const id = (await w(() => db.prepare('INSERT INTO b2b_chats (user_id, product, title) VALUES (?,?,?)').run(req.user.id, PRODUCT, message.slice(0, 60)))).lastInsertRowid;
      chat = { id: Number(id) };
    }
    const history = db.prepare('SELECT role, content FROM (SELECT id, role, content FROM b2b_msgs WHERE chat_id=? ORDER BY id DESC LIMIT 12) ORDER BY id').all(chat.id);
    await w(() => db.prepare('INSERT INTO b2b_msgs (chat_id, role, content) VALUES (?,?,?)').run(chat.id, 'user', message));
    const t0 = Date.now();
    let out;
    try { out = await askEngine(message, history, 'u' + req.user.id); }
    catch (e) { out = { reply: 'Ассистент сейчас недоступен (' + String(e.message).slice(0, 60) + '). Повторите вопрос через минуту.', used: [] }; }
    const reply = String(out.reply || 'Нет ответа.');
    try {
      await w(() => db.prepare('INSERT INTO b2b_msgs (chat_id, role, content, used, ms) VALUES (?,?,?,?,?)').run(chat.id, 'assistant', reply, Array.isArray(out.used) ? out.used.join(', ') : null, Date.now() - t0));
      await w(() => db.prepare("UPDATE b2b_chats SET updated_at=datetime('now') WHERE id=?").run(chat.id));
    } catch (e) { console.error('[b2b] не сохранил ответ:', e.message); }   // the reply is returned to the user in any case
    res.json({ reply, used: out.used || [], chat_id: chat.id });
  });
};
