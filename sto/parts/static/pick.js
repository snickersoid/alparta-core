/* parts v3 UI (09.12.2026): "Parts picking" - search + price comparison + multi-cart + "show to client" mode. Styled with the STO design system. */
window.STO_V3=function(H,tabs){
var esc=H.esc,money=H.money,toast=H.toast,fail=H.fail,modal=H.modal,closeModal=H.closeModal,$=H.$,$$=H.$$,api=H.api,priv=H.priv,go=H.go,ic=H.ic,bd=H.bd,empty=H.empty,skel=H.skel,setHead=H.setHead,C=H.C;
var LS=window.localStorage;
function ls(k,v){try{if(v===undefined)return LS.getItem(k)||'';LS.setItem(k,v)}catch(e){return''}}
function n(v){return Number(v)||0}
function days(d){return d==null?'—':d===0?'сегодня':d===1?'1 день':(d+' дн.')}
var CM=!!C.nobuy;                       // "show to client" mode
var CARTS=[],CUR=0,LINES=null,OFFERS=[],PICK={},LAST=null,pq={q:'',vin:''};
var QUICK=['фильтр масляный','фильтр воздушный','колодки передние','свечи зажигания','ремень ГРМ','амортизатор передний','масло 5W-40','аккумулятор'];
var PRESETS=['В наличии','Под заказ в накладную','Для клиента'];
var TAGS={price:['Лучшая цена','Выгодная цена','g','ruble'],term:['Лучший срок','Быстрее всего','b','timer'],balance:['Оптимум цена/срок','Оптимально','o','gauge']};
function tg(o){return(o.tags||[]).map(function(t){return'<span class="tg '+TAGS[t][2]+'">'+TAGS[t][CM?1:0]+'</span>'}).join('')}
function curCart(){return CARTS.filter(function(c){return c.id===CUR})[0]||CARTS[0]||{}}
function avail(o){return o.kind==='stock'?('на складе '+o.qty):(o.qty>0?('в наличии '+o.qty):'под заказ')}
// part line status: from stock it will be reserved, the rest is "to order" (after moving to a work order: ordered / arrived)
function lineBadge(l){return l.kind==='stock'?bd('резерв','st-reserve'):bd('к заказу','st-toorder')}

// ================= page skeleton =================
tabs.pick=function(){
 setHead('Подбор запчастей','Поиск по артикулу, названию и VIN: свой склад и поставщики, лучшая цена и срок, мультикорзина.','<button class="btn outline" id=cmb title="Экран для клиента: только цены, без закупки и маржи">'+ic('eye')+'Показать клиенту</button>');
 var qp='';try{qp=(new URLSearchParams(location.search).get('q')||'').trim()}catch(e){}
 if(qp)pq.q=qp;
 H.V.innerHTML='<div class=pk><div class=pk-main><div class=cm-banner><img class=m src=/mark.png alt=""><b>ALPARTA · подбор запчастей</b></div>'+
 '<div class=card><div class=bar style="margin:0 0 10px"><input type=search id=pq class=grow placeholder="Артикул, название или VIN: 0451103316, W 712/75, фильтр масляный" value="'+esc(pq.q)+'"><button class="btn warm" id=pg>'+ic('search')+'Найти</button></div>'+
 '<div class=bar style="margin:0" id=vinbar><input id=pv class=grow placeholder="VIN (17 символов) — определим марку и год" maxlength=17 style="text-transform:uppercase" value="'+esc(pq.vin)+'"><button class="btn outline" id=pvb>'+ic('car')+'VIN</button></div><div class=vinres id=vinres></div>'+
 '<div class="chips warm" id=qk style="margin:12px 0 0">'+QUICK.map(function(x){return'<span class=chip data-q="'+esc(x)+'">'+esc(x)+'</span>'}).join('')+'</div></div><div id=pr>'+'<div class=card>'+empty('empty-search','Что подбираем?','Введите артикул или название детали, либо VIN автомобиля. Покажем наличие на складе, цены и сроки поставщиков, аналоги.')+'</div></div></div>'+
 '<aside class="pk-cart" id=pc></aside></div><button class=pk-fab id=pfab></button><button class=cm-exit id=cmx'+(C.nobuy?' hidden style=display:none':'')+'>'+ic('x')+'Выйти из режима клиента</button>';
 $('#pg').onclick=run;$('#pq').onkeydown=function(e){if(e.key==='Enter')run()};
 $('#pvb').onclick=vin;$('#pv').onkeydown=function(e){if(e.key==='Enter')vin()};
 $('#cmb').onclick=function(){setCM(true)};$('#cmx').onclick=function(){setCM(false)};
 $('#pfab').onclick=function(){$('#pc').classList.toggle('open')};
 $$('#qk .chip').forEach(function(c){c.onclick=function(){var mk=($('#vinres').dataset.make||'');$('#pq').value=c.dataset.q+(mk?' '+mk:'');run()}});
 CUR=n(ls('sto_cart'));setCM(/client/.test(location.hash),true);
 loadCarts();if(pq.q)run()};
tabs.pricing=tabs.pick;
function setCM(on,init){CM=!!on||!!C.nobuy;document.body.classList.toggle('cm',CM);if(!init)history.replaceState(null,'',location.pathname+location.search+(CM?'#client':''));
 if(CM&&$('#pq'))$('#pq').placeholder='Артикул или название детали';
 if(!init){if(LAST)render(LAST);loadLines()}else if(CM){$('#pc').classList.remove('open')}}

// ================= VIN and search =================
function vin(){var v=$('#pv').value.trim();pq.vin=v;if(!v)return;api('/v2/vin?vin='+encodeURIComponent(v)).then(function(r){var el=$('#vinres');el.dataset.make=r.make||'';
 el.innerHTML=r.ok?'<div class=note>'+bd(ic('check','sm')+'VIN распознан','ok')+' <b>'+esc(r.make||'марка не определена')+'</b>'+(r.year?', '+r.year+' г.':'')+(r.note?' <span class=muted>'+esc(r.note)+'</span>':'')+'<div class="small" style="margin-top:4px">Выберите деталь кнопкой ниже или введите артикул: аналоги и кроссы подтянутся из каталога ALPARTA.</div></div>':'<div class=err>'+esc(r.error)+'</div>'}).catch(fail)}
function run(){var q=$('#pq').value.trim();if(!q)return;
 if(/^[A-HJ-NPR-Z0-9]{17}$/i.test(q)){$('#pv').value=q.toUpperCase();$('#pq').value='';pq.q='';vin();return}
 pq.q=q;$('#pr').innerHTML='<div class=card>'+skel(1,'h')+skel(3,'t')+'</div><div class=bests><div class="sk b"></div><div class="sk b"></div><div class="sk b"></div></div>';
 api('/v2/pricing?q='+encodeURIComponent(q)+(pq.vin?'&vin='+encodeURIComponent(pq.vin):'')).then(function(r){LAST=r;render(r)}).catch(function(e){$('#pr').innerHTML='<div class=err>'+esc(e.message)+'</div>'})}

function bestCard(k,o,cls){var t=TAGS[k][CM?1:0],ico=ic(TAGS[k][3],'sm');if(!o)return'<div class="bc off"><div class=bt>'+ico+t+'</div><div class="muted small">нет предложений</div></div>';
 return'<div class="bc '+cls+'" data-k="'+o._k+'"><div class=bt>'+ico+t+'</div><div class=bp>'+money(o.price)+'</div><div class=bs>'+(CM?'':esc(o.supplier)+' · ')+days(o.days)+' · '+avail(o)+'</div><button class="btn sm" data-add>'+ic('cart','sm')+'В корзину</button></div>'}
function render(r){var list=r.offers||[];list.forEach(function(o,i){o._k=i});OFFERS=list;var b=r.best||{};
 [b.price,b.term,b.balance].forEach(function(o){if(o){var m=list.filter(function(x){return x.kind===o.kind&&x.article===o.article&&x.brand===o.brand&&(x.itemId||x.supplierId)===(o.itemId||o.supplierId)})[0];if(m)o._k=m._k}});
 var h='';if(r.card)h+='<div class="card pr-card"><b>'+esc(r.card.brand)+' '+esc(r.card.number)+'</b> <span class=muted>'+esc(r.card.name||'')+'</span></div>';
 h+='<div class=bests>'+bestCard('price',b.price,'g')+bestCard('term',b.term,'b')+bestCard('balance',b.balance,'o')+'</div>';
 if(!CM&&r.errors&&r.errors.length)h+='<div class=err>Не ответили: '+esc(r.errors.join('; '))+'</div>';
 var show=priv&&!CM;
 var row=function(o){return'<tr data-k="'+o._k+'"><td>'+(CM?'':'<b>'+esc(o.supplier)+'</b>'+(o.kind==='stock'?'<div class="muted small">ячейка '+esc(o.cell||'—')+(o.wh&&o.wh.length>1?' · '+o.wh.map(function(w){return esc(w.name)+' '+w.qty}).join(' / '):'')+(o.reserved?', в резерве '+o.reserved:'')+'</div>':o.demoSupplier?'<div class="muted small">демо</div>':'')+'</td><td>')+esc(o.brand)+' <b>'+esc(o.article)+'</b>'+(o.analog?' '+bd('аналог','ok'):'')+'<div class="muted small">'+esc(o.name||'')+'</div>'+tg(o)+'</td><td class=r data-l="Наличие">'+(o.kind==='manual'?'по запросу':avail(o))+'</td><td class=r data-l="Срок">'+days(o.days)+'</td>'+(show?'<td class=r data-l="Закупка">'+(o.buy?money(o.buy):'—')+'</td>':'')+'<td class="r pr" data-l="Цена клиенту">'+(o.price?money(o.price):'—')+'</td>'+(show?'<td class=r data-l="Маржа">'+(o.margin!=null?money(o.margin):'—')+'</td>':'')+'<td>'+(o.kind==='manual'?'':'<button class="btn sm" data-add title="В корзину" aria-label="В корзину">'+ic('cart','sm')+'</button>')+'</td></tr>'};
 var th='<tr>'+(CM?'<th>Деталь</th>':'<th>Источник</th><th>Артикул / название</th>')+'<th class=r>Наличие</th><th class=r>Срок</th>'+(show?'<th class=r>Закупка</th>':'')+'<th class=r>Цена клиенту</th>'+(show?'<th class=r>Маржа</th>':'')+'<th></th></tr>';
 var real=list.filter(function(o){return!o.analog&&o.kind!=='manual'}),an=list.filter(function(o){return o.analog&&o.kind!=='manual'}),man=list.filter(function(o){return o.kind==='manual'});
 h+='<div class=card><h3>Предложения '+(real.length?bd(real.length,'ok'):'')+'</h3>'+(real.length?'<div class="tbl wide mob"><table>'+th+real.map(row).join('')+'</table></div>':empty('empty-search','Точных предложений нет','Проверьте артикул или посмотрите аналоги ниже.'))+'</div>';
 if(an.length)h+='<div class=card><h3>Аналоги'+(CM?'':' (кроссы каталога ALPARTA)')+' '+bd(an.length,'info')+'</h3><div class="tbl wide mob"><table>'+th+an.map(row).join('')+'</table></div></div>';
 if(man.length&&!CM)h+='<div class=card><h3>Поставщики «по звонку»</h3><div class="tbl wide mob"><table>'+th+man.map(row).join('')+'</table></div></div>';
 $('#pr').innerHTML=h;
 $$('#pr [data-add]').forEach(function(b){b.onclick=function(e){e.stopPropagation();addOffer(OFFERS[+b.closest('[data-k]').dataset.k],b)}})}

function addOffer(o,btn){var body=o.kind==='stock'?{itemId:o.itemId,qty:1,price:o.price}:{article:o.article,brand:o.brand,name:o.name,qty:1,price:o.price,buy:o.buy,supplierId:o.supplierId,supplier:o.supplier,days:o.days,itemKey:o.itemKey,supplierCode:o.supplierCode};
 api('/v2/carts/'+CUR+'/lines',{body:body}).then(function(r){toast((r.merged?'Количество увеличено в корзине «':'Добавлено в корзину «')+r.cart+'»');if(btn){var ot=btn.innerHTML;btn.innerHTML=ic('check','sm')+(btn.classList.contains('sm')&&ot.indexOf('В корзину')>=0?'Добавлено':'');setTimeout(function(){btn.innerHTML=ot},1000)}loadCarts()}).catch(fail)}

// ================= carts =================
function loadCarts(){api('/v2/carts').then(function(r){CARTS=r.rows;if(!CARTS.some(function(c){return c.id===CUR}))CUR=(CARTS.filter(function(c){return c.is_main})[0]||CARTS[0]).id;ls('sto_cart',String(CUR));loadLines()}).catch(fail)}
function loadLines(){if(!CUR)return;api('/v2/carts/'+CUR+'/lines'+(CM?'?client=1':'')).then(function(r){LINES=r;PICK={};r.lines.forEach(function(l){PICK[l.id]=1});drawCart()}).catch(fail)}
function selIds(){return Object.keys(PICK).filter(function(k){return PICK[k]}).map(Number)}
function drawCart(){var c=curCart(),L=LINES||{lines:[],sum:0};
 var tabsH=CARTS.map(function(x){return'<a class="ctab'+(x.id===CUR?' on':'')+'" data-c="'+x.id+'">'+esc(x.name)+' <span>'+x.n+'</span></a>'}).join('')+(CM?'':'<a class="ctab add" id=cnew title="Новая корзина" aria-label="Новая корзина">'+ic('plus','sm')+'</a>');
 var link=(c.workorder_id?'<span class="tg b">наряд №'+esc(c.workorder_id)+'</span>':'')+(c.invoice?'<span class="tg o">накладная '+esc(c.invoice)+'</span>':'')+(c.note?'<span class="muted small"> '+esc(c.note)+'</span>':'');
 var ls_=L.lines.map(function(l){return'<div class="cl"><label class=ck><input type=checkbox data-ck="'+l.id+'"'+(PICK[l.id]?' checked':'')+' aria-label="Отметить"></label><div class=cd><b>'+esc(l.brand)+' '+esc(l.article)+'</b><div class="muted small">'+esc(l.name||'')+(CM?'':' · '+(l.kind==='stock'?'склад':esc(l.supplier_name||'')+(l.days?', '+days(l.days):'')))+'</div>'+(CM?'':'<div style="margin-top:4px">'+lineBadge(l)+'</div>')+'</div>'+
  '<div class=cq><button class="qb" data-q="-1" data-l="'+l.id+'" aria-label="Меньше">'+ic('minus','sm')+'</button><input type=number min=0.01 step=any value="'+l.qty+'" data-qi="'+l.id+'" aria-label="Количество"><button class="qb" data-q="1" data-l="'+l.id+'" aria-label="Больше">'+ic('plus','sm')+'</button></div>'+
  '<div class=cp>'+(CM?'':'<input type=number class=pi data-pi="'+l.id+'" value="'+l.sell_price+'" title="Цена клиенту, ₽">')+'<b>'+money(Math.round(l.qty*l.sell_price))+'</b></div>'+(CM?'':'<button class="btn sm danger" data-x="'+l.id+'" title="Убрать" aria-label="Убрать">'+ic('trash','sm')+'</button>')+'</div>'}).join('');
 var sel=selIds(),selSum=0;L.lines.forEach(function(l){if(PICK[l.id])selSum+=l.qty*l.sell_price});
 var foot='<div class=ctot>'+(sel.length&&sel.length<L.lines.length?'<div class="muted small">Отмечено '+sel.length+' из '+L.lines.length+': <b>'+money(Math.round(selSum))+'</b></div>':'')+'Итого: <b class=big>'+money(Math.round(L.sum||0))+'</b>'+(priv&&!CM&&L.cost!=null?'<div class="muted small">закупка '+money(L.cost)+', маржа '+money(L.margin)+'</div>':'')+'</div>';
 var acts=CM?'<div class=bar><button class="btn outline" id=cprn>'+ic('print')+'Распечатать расчёт</button></div>':
  '<div class=bar><button class=btn id=awo>'+ic('receipt')+'В наряд</button><button class="btn outline" id=ares title="Только позиции со склада">'+ic('lock')+'В резерв</button><button class="btn ghost" id=aord>'+ic('truck')+'Заказать у поставщика</button></div>'+
  '<div class=bar style="margin-top:8px"><select id=mvs><option value="">Переложить отмеченные в…</option>'+CARTS.filter(function(x){return x.id!==CUR}).map(function(x){return'<option value="'+x.id+'">'+esc(x.name)+'</option>'}).join('')+'</select></div>';
 $('#pc').innerHTML='<div class=ch><h3>'+ic('cart')+'Корзины</h3><div style="display:flex;gap:8px">'+(CM?'':'<button class="btn outline sm" id=cset title="Переименовать, привязать к наряду или накладной">'+ic('edit','sm')+'Настроить</button>')+'<button class=ccl id=cclose aria-label="Закрыть">'+ic('x')+'</button></div></div><div class=ctabs>'+tabsH+'</div><div class=clink>'+link+'</div>'+
  '<div class=cls>'+(ls_||empty('empty-orders','В корзине пусто','Найдите деталь и нажмите «В корзину».'))+'</div>'+(L.lines.length?foot+acts:'');
 var cnt=CARTS.reduce(function(a,x){return a+x.n},0);$('#pfab').innerHTML='<span>'+ic('cart')+' Корзина <b>'+cnt+'</b></span><b>'+money(Math.round(CARTS.reduce(function(a,x){return a+x.sum},0)))+'</b>';
 $$('#pc .ctab[data-c]').forEach(function(a){a.onclick=function(){CUR=+a.dataset.c;ls('sto_cart',String(CUR));loadLines()}});
 if($('#cnew'))$('#cnew').onclick=newCart;if($('#cset'))$('#cset').onclick=cartSettings;if($('#cclose'))$('#cclose').onclick=function(){$('#pc').classList.remove('open')};
 $$('#pc [data-ck]').forEach(function(i){i.onchange=function(){PICK[i.dataset.ck]=i.checked?1:0;drawCart()}});
 $$('#pc [data-q]').forEach(function(b){b.onclick=function(){var l=L.lines.filter(function(x){return x.id==b.dataset.l})[0];updLine(l.id,{qty:Math.max(1,l.qty+n(b.dataset.q))})}});
 $$('#pc [data-qi]').forEach(function(i){i.onchange=function(){updLine(i.dataset.qi,{qty:i.value})}});
 $$('#pc [data-pi]').forEach(function(i){i.onchange=function(){updLine(i.dataset.pi,{price:i.value})}});
 $$('#pc [data-x]').forEach(function(b){b.onclick=function(){api('/v2/cart-lines/'+b.dataset.x,{method:'DELETE'}).then(function(){loadCarts()}).catch(fail)}});
 if($('#awo'))$('#awo').onclick=function(){toWo('all')};if($('#ares'))$('#ares').onclick=function(){toWo('reserve')};if($('#aord'))$('#aord').onclick=orderCart;
 if($('#mvs'))$('#mvs').onchange=function(){var ids=selIds();if(!this.value)return;if(!ids.length)return toast('Отметьте позиции',true);api('/v2/cart-lines/move',{body:{ids:ids,to:+this.value}}).then(function(r){toast('Перенесено в «'+r.to+'»: '+r.moved);loadCarts()}).catch(fail)};
 if($('#cprn'))$('#cprn').onclick=function(){window.print()}}
function updLine(id,b){api('/v2/cart-lines/'+id,{method:'PATCH',body:b}).then(function(){loadCarts()}).catch(fail)}
function newCart(){modal('<h3>Новая корзина</h3><div class="muted small">Например: «В наличии», «Заказная позиция в накладную №…», «Для клиента Иванова»</div><div class=chips style="margin:12px 0">'+PRESETS.map(function(x){return'<span class=chip data-p="'+esc(x)+'">'+esc(x)+'</span>'}).join('')+'</div><div class=f><div class=w><label>Название</label><input id=nn maxlength=60></div><div><label>Заказ-наряд №</label><input id=nwo placeholder="необязательно"></div><div><label>Накладная</label><input id=nin placeholder="необязательно"></div></div><div class=bar><button class=btn id=nok>'+ic('check')+'Создать</button></div>');
 $$('#modal [data-p]').forEach(function(c){c.onclick=function(){$('#nn').value=c.dataset.p}});
 $('#nok').onclick=function(){api('/v2/carts',{body:{name:$('#nn').value,workorder_id:$('#nwo').value,invoice:$('#nin').value}}).then(function(r){CUR=r.id;closeModal();loadCarts()}).catch(fail)}}
function cartSettings(){var c=curCart();
 modal('<h3>Корзина «'+esc(c.name)+'»</h3><div class=f style="margin-top:12px"><div class=w><label>Название'+(c.is_main?' (основную не переименовать)':'')+'</label><input id=sn maxlength=60 value="'+esc(c.name)+'"'+(c.is_main?' disabled':'')+'></div><div><label>Заказ-наряд №</label><input id=swo value="'+esc(c.workorder_id||'')+'" placeholder="привязать к наряду"></div><div><label>Накладная</label><input id=sin value="'+esc(c.invoice||'')+'" placeholder="для заказной позиции"></div><div class=w><label>Заметка</label><input id=sno maxlength=200 value="'+esc(c.note||'')+'"></div></div><div class=bar><button class=btn id=sok>'+ic('check')+'Сохранить</button>'+(c.is_main?'':'<button class="btn danger" id=sdel>'+ic('trash')+'Удалить корзину</button>')+'</div>'+(c.is_main?'':'<p class="muted small" style="margin:12px 0 0">При удалении позиции переходят в «Основную».</p>'));
 $('#sok').onclick=function(){var b={workorder_id:$('#swo').value,invoice:$('#sin').value,note:$('#sno').value};if(!c.is_main)b.name=$('#sn').value;api('/v2/carts/'+c.id,{method:'PATCH',body:b}).then(function(){closeModal();toast('Сохранено');loadCarts()}).catch(fail)};
 if($('#sdel'))$('#sdel').onclick=function(){if(!confirm('Удалить корзину «'+c.name+'»? Позиции перейдут в «Основную».'))return;api('/v2/carts/'+c.id,{method:'DELETE'}).then(function(r){CUR=0;closeModal();toast('Корзина удалена, позиции — в «'+r.movedTo+'»');loadCarts()}).catch(fail)}}
function ask(mode){var c=curCart(),ids=selIds();
 modal('<h3>'+(mode==='reserve'?'В резерв под наряд':'Добавить в заказ-наряд')+'</h3><div class=muted>'+(ids.length?'Отмечено позиций: '+ids.length:'Будут перенесены все позиции корзины «'+esc(c.name)+'»')+'. '+(mode==='reserve'?'В резерв встанут только позиции со склада.':'Склад — в резерв, остальное — «к заказу» в наряде.')+'</div><div class=f style="margin-top:12px"><div><label>Заказ-наряд №</label><input id=aw value="'+esc(c.workorder_id||ls('sto_wo'))+'" placeholder="1042"></div></div><div class=bar><button class=btn id=ao>'+ic('check')+'Перенести</button></div>');
 return $('#ao')}
function toWo(mode){var ids=selIds();if(!LINES||!LINES.lines.length)return toast('Корзина пуста',true);var all=ids.length===LINES.lines.length;
 ask(mode).onclick=function(){var wo=$('#aw').value.trim();if(!wo)return toast('Укажите номер наряда',true);ls('sto_wo',wo);
  api('/v2/carts/'+CUR+'/to-wo',{body:{woId:wo,ids:all?null:ids,mode:mode}}).then(function(r){closeModal();toast('В наряде №'+r.workorder+': в резерве '+r.reserved+', к заказу '+r.toOrder+(r.errors.length?'; не добавлено '+r.errors.length+': '+r.errors[0].error:''),!!r.errors.length&&!r.added);loadCarts()}).catch(fail)}}
function orderCart(){var c=curCart(),ids=selIds();if(!LINES||!LINES.lines.length)return toast('Корзина пуста',true);
 var wo=c.workorder_id;
 modal('<h3>Заказать у поставщика</h3><p class=muted>'+(wo?'Корзина привязана к наряду №'+esc(wo)+': позиции добавятся в наряд «к заказу», затем уйдёт заявка поставщику.':'Заявки поставщикам по позициям корзины «'+esc(c.name)+'»'+(c.invoice?' (накладная '+esc(c.invoice)+')':'')+'.')+' Складские позиции не заказываются. Оплата не проводится: заявка без оплаты.</p><div class=bar><button class=btn id=oo>'+ic('truck')+'Создать заявки</button></div>');
 $('#oo').onclick=function(){var all=ids.length===LINES.lines.length;api('/v2/carts/'+CUR+'/order',{body:{ids:all?null:ids}}).then(function(r){closeModal();toast('Заявок поставщикам: '+(r.orders||[]).length+'. Смотрите «Заказы поставщикам»'+((r.errors||[]).length?'; ошибок '+r.errors.length:''));loadCarts()}).catch(fail)}}
};
