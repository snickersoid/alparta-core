/* parts: warehouses (09.12.2026) - warehouse and location directory, transfers, per-warehouse stock on the item card, filters, warehouse in receipt/write-off/stocktaking. */
window.STO_WH=function(H,tabs){
var esc=H.esc,money=H.money,toast=H.toast,fail=H.fail,modal=H.modal,closeModal=H.closeModal,$=H.$,$$=H.$$,api=H.api,priv=H.priv,ic=H.ic,bd=H.bd,empty=H.empty,skel=H.skel,setHead=H.setHead,tile=H.tile,C=H.C,LS=window.localStorage;
var link=document.createElement('link');link.rel='stylesheet';link.href='/sto/parts/static/wh.css?v=1';document.head.appendChild(link);
try{window.STO_WHSEL=+LS.getItem('sto_whsel')||0}catch(e){window.STO_WHSEL=0}
window.STO_WHS=[];var sel=0;   // sel - warehouse open in the directory
function loadWhs(){return api('/v2/wh').then(function(r){window.STO_WHS=r.rows;window.STO_WHMAIN=r.main;if(window.STO_WHSEL&&!r.rows.some(function(w){return w.id===window.STO_WHSEL}))setSel(0);return r})}
function setSel(v){window.STO_WHSEL=v||0;try{LS.setItem('sto_whsel',v||'')}catch(e){}}
function n3(v){return Math.round((Number(v)||0)*1000)/1000}
function opts(list,cur,none){return(none?'<option value="">'+none+'</option>':'')+list.map(function(w){return'<option value="'+w.id+'"'+(w.id===cur?' selected':'')+'>'+esc(w.name)+'</option>'}).join('')}
if(C.tab){loadWhs().catch(function(){})}

// ================= Warehouse directory =================
tabs.warehouses=function(){
 setHead('Склады и места хранения','Несколько складов: основной, шиномонтаж, кладовая. Внутри склада — зоны, стеллажи, полки, ячейки: любая вложенность до четырёх уровней.',priv?'<button class=btn id=wadd>'+ic('plus')+'Склад</button>':'');
 H.V.innerHTML='<div id=wg>'+skel(2,'b')+'</div><div id=wl></div><div id=wd></div>';
 if($('#wadd'))$('#wadd').onclick=function(){whDlg()};
 drawWh()};
tabs.cells=tabs.warehouses;
function drawWh(){var arch=!!window.__whArch;
 Promise.all([api('/v2/wh'+(arch?'?archived=1':'')),arch?Promise.resolve(null):api('/v2/wh-defaults')]).then(function(x){var r=x[0];if(!arch){window.STO_WHS=r.rows;window.STO_WHMAIN=r.main}
  if(!sel||!r.rows.some(function(w){return w.id===sel}))sel=r.rows[0]?r.rows[0].id:0;
  $('#wg').innerHTML='<div class=whgrid>'+r.rows.map(function(w){return'<div class="whc'+(w.id===sel?' on':'')+(w.archived?' arch':'')+'" data-w="'+w.id+'"><h3>'+esc(w.name)+(w.is_main?bd('основной','ok'):'')+(w.archived?bd('в архиве','neutral'):'')+(w.demo?'<span class=demo-badge>demo</span>':'')+'</h3>'+(w.note?'<div class="muted small">'+esc(w.note)+'</div>':'')+'<div class=nums><div><b>'+w.items+'</b>позиций</div><div><b>'+w.qty+'</b>штук</div>'+(w.value!=null?'<div><b>'+money(w.value)+'</b>закупка</div>':'')+(w.reserved?'<div><b>'+w.reserved+'</b>в резерве</div>':'')+'<div><b>'+w.locs+'</b>мест</div></div></div>'}).join('')+'</div><div class=bar>'+(arch?'<button class="btn outline sm" id=wback>'+ic('x','sm')+'К активным складам</button>':'<button class="btn ghost sm" id=warch>'+ic('box','sm')+'Архив складов</button>')+'</div>';
  $$('#wg .whc').forEach(function(e){e.onclick=function(){sel=+e.dataset.w;drawWh()}});
  if($('#warch'))$('#warch').onclick=function(){window.__whArch=1;drawWh()};if($('#wback'))$('#wback').onclick=function(){window.__whArch=0;sel=0;drawWh()};
  var cur=r.rows.filter(function(w){return w.id===sel})[0];
  if(!cur){$('#wl').innerHTML='<div class=card>'+empty('empty-stock','Складов нет','Создайте первый склад.')+'</div>';$('#wd').innerHTML='';return}
  $('#wl').innerHTML='<div class=card><div class=bar style="margin:0 0 12px"><h3 style="margin:0;flex:1">'+esc(cur.name)+' · места хранения</h3>'+(priv?(cur.archived?'<button class="btn outline sm" id=wrest>'+ic('refresh','sm')+'Вернуть из архива</button>':'<button class="btn outline sm" id=wren>'+ic('edit','sm')+'Переименовать</button>'+(cur.is_main?'':'<button class="btn outline sm" id=wmain>'+ic('check','sm')+'Сделать основным</button>')+'<button class="btn danger sm" id=wdel>'+ic('box','sm')+'В архив</button>'):'')+'</div><div id=lt>'+skel(2,'t')+'</div>'+(priv&&!cur.archived?'<div class=bar style="margin:12px 0 0"><button class=btn id=ladd>'+ic('plus')+'Место на верхнем уровне</button></div>':'')+'</div>';
  if($('#wren'))$('#wren').onclick=function(){whDlg(cur)};
  if($('#wmain'))$('#wmain').onclick=function(){api('/v2/wh/'+cur.id+'/main',{body:{}}).then(function(){toast('Основной склад: '+cur.name);drawWh()}).catch(fail)};
  if($('#wdel'))$('#wdel').onclick=function(){if(confirm('Убрать склад «'+cur.name+'» в архив? Пока на нём есть остаток, система не даст.'))api('/v2/wh/'+cur.id+'/archive',{body:{}}).then(function(){toast('Склад в архиве');sel=0;drawWh()}).catch(fail)};
  if($('#wrest'))$('#wrest').onclick=function(){api('/v2/wh/'+cur.id+'/restore',{body:{}}).then(function(){window.__whArch=0;toast('Склад возвращён');drawWh()}).catch(fail)};
  if($('#ladd'))$('#ladd').onclick=function(){locDlg(cur,0)};
  drawLocs(cur);
  var d=x[1];
  $('#wd').innerHTML=d&&r.rows.filter(function(w){return !w.archived}).length>1&&(d.posts.length||d.masters.length)?'<div class=card><h3>Склад по умолчанию для списания и резерва</h3><div class="muted small" style="margin-bottom:12px">Деталь под наряд берётся с этого склада: сначала склад поста наряда, затем склад мастера, затем основной. Если там не хватает — берём с другого склада, где есть.</div><div class=f>'+d.posts.map(function(p){return'<div><label>Пост: '+esc(p.name)+'</label><select data-sc=post data-ref="'+p.id+'"'+(priv?'':' disabled')+'>'+opts(r.rows,p.wh_id,'по умолчанию (основной)')+'</select></div>'}).join('')+d.masters.map(function(p){return'<div><label>Мастер: '+esc(p.name)+'</label><select data-sc=master data-ref="'+p.id+'"'+(priv?'':' disabled')+'>'+opts(r.rows,p.wh_id,'по умолчанию (основной)')+'</select></div>'}).join('')+'</div></div>':'';
  $$('#wd select').forEach(function(s){s.onchange=function(){api('/v2/wh-defaults',{body:{scope:s.dataset.sc,ref:s.dataset.ref,whId:s.value}}).then(function(){toast('Сохранено')}).catch(fail)}})}).catch(fail)}
var OPEN={};   // expanded locations: id -> true (by default the tree is collapsed to the top level)
function drawLocs(w){api('/v2/wh/'+w.id+'/loc').then(function(r){
 var byId={},hasKid={};r.rows.forEach(function(l){byId[l.id]=l;if(l.parent_id)hasKid[l.parent_id]=1});
 function vis(l){var p=l.parent_id;while(p&&byId[p]){if(!OPEN[p])return false;p=byId[p].parent_id}return true}
 var h=r.rows.filter(vis).map(function(l){return'<div class="loc d'+Math.min(l.depth,3)+'"><div class=nm>'+(hasKid[l.id]?'<button class="btn ghost sm" data-tg="'+l.id+'" aria-label="'+(OPEN[l.id]?'Свернуть':'Развернуть')+'" style="padding:2px 8px;min-width:28px">'+(OPEN[l.id]?'▾':'▸')+'</button>':'<span style="width:28px;flex:none"></span>')+'<span>'+esc(l.name)+'</span></div><div class=q>'+(l.total_qty?l.total_qty+' шт'+(l.items?' · '+l.items+' поз.':''):'пусто')+'</div>'+(priv&&!w.archived?'<div class=ac><button class="btn ghost sm" data-add="'+l.id+'" title="Вложить место" aria-label="Вложить место">'+ic('plus','sm')+'</button><button class="btn ghost sm" data-ren="'+l.id+'" title="Переименовать" aria-label="Переименовать">'+ic('edit','sm')+'</button><button class="btn ghost sm" data-arc="'+l.id+'" title="В архив" aria-label="В архив">'+ic('trash','sm')+'</button></div>':'<div></div>')+'</div>'}).join('');
 if(r.noLoc.qty)h+='<div class="loc"><div class=nm><span style="width:28px;flex:none"></span><span>Без места хранения</span></div><div class=q>'+r.noLoc.qty+' шт · '+r.noLoc.items+' поз.</div><div></div></div>';
 var kids=Object.keys(hasKid).length;
 $('#lt').innerHTML=(kids?'<div class=bar style="margin:0 0 10px"><button class="btn outline sm" id=lall>Развернуть всё</button><button class="btn outline sm" id=lnone>Свернуть</button></div>':'')+(h||'<p class=muted style="margin:0">Мест пока нет. Добавьте зону, стеллаж или ячейку — или просто укажите «Ячейку» при приходе: место создастся само.</p>');
 if($('#lall'))$('#lall').onclick=function(){Object.keys(hasKid).forEach(function(k){OPEN[k]=1});drawLocs(w)};if($('#lnone'))$('#lnone').onclick=function(){OPEN={};drawLocs(w)};
 $$('#lt [data-tg]').forEach(function(b){b.onclick=function(){OPEN[b.dataset.tg]=!OPEN[b.dataset.tg];drawLocs(w)}});
 $$('#lt [data-add]').forEach(function(b){b.onclick=function(){OPEN[b.dataset.add]=1;locDlg(w,+b.dataset.add,byId[b.dataset.add])}});
 $$('#lt [data-ren]').forEach(function(b){b.onclick=function(){locDlg(w,0,byId[b.dataset.ren],true)}});
 $$('#lt [data-arc]').forEach(function(b){b.onclick=function(){var l=byId[b.dataset.arc];if(confirm('Убрать место «'+l.path+'» в архив?'))api('/v2/loc/'+l.id+'/archive',{body:{}}).then(function(){toast('Место в архиве');drawLocs(w);drawWh()}).catch(fail)}})}).catch(fail)}
function whDlg(w){w=w||{};modal('<h3>'+(w.id?'Переименовать склад':'Новый склад')+'</h3><div class=f style="margin-top:12px"><div class=w><label>Название *</label><input id=wn value="'+esc(w.name)+'" placeholder="Шиномонтаж, Кладовая, Склад на Ленина"></div><div class=w><label>Описание</label><input id=wc value="'+esc(w.note)+'"></div></div><div class=bar><button class=btn id=wsv>'+ic('check')+'Сохранить</button></div>');
 $('#wsv').onclick=function(){api('/v2/wh',{body:{id:w.id,name:$('#wn').value,note:$('#wc').value}}).then(function(r){closeModal();toast('Сохранено');if(!w.id)sel=r.id;drawWh()}).catch(fail)}}
function locDlg(w,parentId,l,rename){var title=rename?'Переименовать место':(parentId?'Место внутри «'+esc(l.name)+'»':'Новое место на складе «'+esc(w.name)+'»');
 modal('<h3>'+title+'</h3><div class=f style="margin-top:12px"><div class=w><label>Название *</label><input id=ln value="'+(rename?esc(l.name):'')+'" placeholder="1 этаж, Стеллаж 3, Полка B, A-1-3"></div></div><div class=bar><button class=btn id=lsv>'+ic('check')+'Сохранить</button></div>');
 $('#lsv').onclick=function(){var b=rename?{name:$('#ln').value}:{whId:w.id,parentId:parentId,name:$('#ln').value};api(rename?'/v2/loc/'+l.id:'/v2/loc',{body:b}).then(function(){closeModal();toast('Сохранено');drawLocs(w);drawWh()}).catch(fail)}}

// ================= Transfers =================
var TR=null;
tabs.transfers=function(){
 setHead('Перемещения между складами','Документ «Перемещение»: товар переезжает с одного склада на другой (или между местами одного склада). Остаток по магазину в целом не меняется, проводки в бухгалтерии не нужны.',priv?'<button class=btn id=tnew>'+ic('plus')+'Перемещение</button>':'');
 H.V.innerHTML='<div id=tf></div><div class=card><h3>Журнал перемещений</h3><div id=tl>'+skel(3,'t')+'</div></div>';
 if($('#tnew'))$('#tnew').onclick=function(){trForm()};loadTr()};
function loadTr(){api('/v2/transfers').then(function(r){$('#tl').innerHTML=r.rows.length?'<div class=tbl><table><tr><th>№</th><th>Дата</th><th>Откуда</th><th>Куда</th><th class=r>Позиций</th><th class=r>Штук</th><th>Комментарий</th></tr>'+r.rows.map(function(x){return'<tr style="cursor:pointer" data-t="'+x.id+'"><td><b>'+esc(x.number)+'</b></td><td>'+esc(x.at.slice(0,16))+'</td><td>'+esc(x.from_name)+'</td><td>'+esc(x.to_name)+'</td><td class=r>'+x.n+'</td><td class=r>'+n3(x.qty)+'</td><td>'+esc(x.comment||'')+(x.demo?' <span class=demo-badge>demo</span>':'')+'</td></tr>'}).join('')+'</table></div>':empty('empty-stock','Перемещений пока не было','Оформите первое: выберите склад-источник, склад-получатель и позиции.');
 $$('#tl [data-t]').forEach(function(e){e.onclick=function(){openTr(+e.dataset.t)}})}).catch(fail)}
function openTr(id){api('/v2/transfers/'+id).then(function(r){var x=r.transfer;modal('<h3>'+esc(x.number)+' · '+esc(x.from_name)+' → '+esc(x.to_name)+'</h3><div class=muted>'+esc(x.at.slice(0,16))+(x.comment?' · '+esc(x.comment):'')+'</div><div class="tbl wide" style="margin-top:12px"><table><tr><th>Позиция</th><th class=r>Кол-во</th><th>Откуда</th><th>Куда</th></tr>'+r.lines.map(function(l){return'<tr><td><b>'+esc(l.brand)+' '+esc(l.article)+'</b><div class="muted small">'+esc(l.name||'')+'</div></td><td class=r>'+l.qty+' '+esc(l.unit||'шт')+'</td><td>'+esc(l.from_path||'любое место')+'</td><td>'+esc(l.to_path||'—')+'</td></tr>'}).join('')+'</table></div>')}).catch(fail)}
function trForm(){
 var whs=window.STO_WHS.filter(function(w){return !w.archived});
 if(whs.length<2&&!confirm('Склад один. Можно перемещать между местами внутри склада — продолжить? Чтобы переместить на другой склад, сначала создайте его в разделе «Склады и места».'))return;
 TR={lines:[]};var from=window.STO_WHSEL||window.STO_WHMAIN||(whs[0]&&whs[0].id),to=(whs.filter(function(w){return w.id!==from})[0]||whs[0]||{}).id;
 $('#tf').innerHTML='<div class=card><h3>Новое перемещение</h3><div class=f><div><label>Откуда</label><select id=tfrom>'+opts(whs,from)+'</select></div><div><label>Куда</label><select id=tto>'+opts(whs,to)+'</select></div><div class=w><label>Комментарий</label><input id=tcm placeholder="Например: пополнение шиномонтажа"></div></div><div class=bar style="margin-top:14px"><input type=search id=tq class=grow placeholder="Добавить позицию: артикул, название или бренд (ищем на складе «Откуда»)"></div><div id=ts></div><div id=tr></div><div class=bar><button class=btn id=tgo>'+ic('check')+'Провести перемещение</button><button class="btn outline" id=tcx>Отмена</button></div></div>';
 $('#tfrom').onchange=function(){TR.lines=[];drawTrLines()};$('#tto').onchange=function(){loadDest()};$('#tcx').onclick=function(){$('#tf').innerHTML=''};
 var tm;$('#tq').oninput=function(){clearTimeout(tm);var q=this.value.trim();tm=setTimeout(function(){if(q.length<2){$('#ts').innerHTML='';return}
  api('/v2/stock?wh='+$('#tfrom').value+'&limit=12&q='+encodeURIComponent(q)).then(function(r){TR.found=r.rows;$('#ts').innerHTML=r.rows.length?'<div class=sugg>'+r.rows.map(function(i){return'<div data-i="'+i.id+'"><b>'+esc(i.brand)+' '+esc(i.article)+'</b> · '+esc(i.name||'')+' <span class=muted>— на складе '+i.qty+' '+esc(i.unit)+(i.reserved?', резерв '+i.reserved:'')+'</span></div>'}).join('')+'</div>':'<div class="muted small" style="margin-top:6px">На этом складе ничего не нашли.</div>';
   $$('#ts [data-i]').forEach(function(e){e.onclick=function(){var it=TR.found.filter(function(x){return x.id==e.dataset.i})[0];if(!TR.lines.some(function(l){return l.item.id===it.id}))TR.lines.push({item:it,qty:1,cell:''});$('#ts').innerHTML='';$('#tq').value='';drawTrLines()}})}).catch(fail)},250)};
 $('#tgo').onclick=function(){if(!TR.lines.length)return toast('Добавьте позиции',true);
  api('/v2/transfers',{body:{fromWh:+$('#tfrom').value,toWh:+$('#tto').value,comment:$('#tcm').value,lines:TR.lines.map(function(l){return{itemId:l.item.id,qty:l.qty,toCell:l.cell}})}}).then(function(r){toast('Проведено: '+r.number);$('#tf').innerHTML='';loadTr();loadWhs()}).catch(fail)};
 loadDest();drawTrLines()}
function loadDest(){var w=$('#tto').value;api('/v2/wh/'+w+'/loc').then(function(r){var dl=$('#tdl');if(!dl){$('#tf').insertAdjacentHTML('beforeend','<datalist id=tdl></datalist>');dl=$('#tdl')}dl.innerHTML=r.rows.map(function(l){return'<option value="'+esc(l.path)+'">'}).join('')})}
function drawTrLines(){$('#tr').innerHTML=TR.lines.length?'<div style="margin:14px 0 4px;font-weight:800">Позиции</div>'+TR.lines.map(function(l,k){return'<div class=trline><div class=nm><b>'+esc(l.item.brand)+' '+esc(l.item.article)+'</b><small>'+esc(l.item.name||'')+' · на складе '+l.item.qty+' '+esc(l.item.unit)+'</small></div><input type=number min=0.001 step=any value="'+l.qty+'" data-q="'+k+'"><input list=tdl placeholder="Место на складе «Куда» (необязательно)" value="'+esc(l.cell)+'" data-c="'+k+'"><button class="btn danger sm" data-x="'+k+'" title="Убрать" aria-label="Убрать">'+ic('x','sm')+'</button></div>'}).join(''):'<p class="muted small" style="margin:12px 0">Найдите позиции строкой поиска выше.</p>';
 $$('#tr [data-q]').forEach(function(i){i.oninput=function(){TR.lines[+i.dataset.q].qty=i.value}});$$('#tr [data-c]').forEach(function(i){i.oninput=function(){TR.lines[+i.dataset.c].cell=i.value}});$$('#tr [data-x]').forEach(function(b){b.onclick=function(){TR.lines.splice(+b.dataset.x,1);drawTrLines()}})}

// ================= Per-warehouse stock on the item card =================
window.STO_WH_ITEM=function(id,i,r){var st=r.stocks;if(!st)return;var many=st.rows.length>1;
 var k=$('#modal .kpis.sm');if(!k)return;
 k.insertAdjacentHTML('afterend','<div class="card flat"><h3>Остатки по складам и местам'+(st.total!==i.qty?' '+bd('расхождение с итогом','warn'):'')+'</h3><div class="tbl wide"><table><tr><th>Склад</th><th class=r>Остаток</th><th class=r>Резерв</th><th class=r>Свободно</th>'+(priv?'<th class=r>Мин.</th>':'')+'<th>Места</th></tr>'+st.rows.map(function(w){return'<tr><td><b>'+esc(w.name)+'</b>'+(w.is_main?' '+bd('основной','ok'):'')+'</td><td class=r>'+w.qty+(priv?' <button class="btn ghost sm" data-fix="'+w.wh_id+'" data-q="'+w.qty+'" title="Исправить остаток склада" aria-label="Исправить остаток склада">'+ic('edit','sm')+'</button>':'')+'</td><td class=r>'+(w.reserved||'')+'</td><td class=r>'+w.available+'</td>'+(priv?'<td class=r><input type=number min=0 step=any value="'+(w.min_qty||'')+'" data-min="'+w.wh_id+'" style="width:70px" title="Минимальный остаток на этом складе (для автозаказа «по складам»)"></td>':'')+'<td class="muted small">'+(w.locs.length?w.locs.map(function(l){return esc(l.path)+' — '+l.qty}).join('<br>'):'—')+'</td></tr>'}).join('')+'</table></div>'+(st.reserved_unpinned?'<div class="muted small" style="margin-top:8px">Резервы без привязки к складу: '+st.reserved_unpinned+'</div>':'')+'<div class=muted style="font-size:12px;margin-top:6px">Итого по всем складам: <b>'+st.total+' '+esc(i.unit)+'</b></div></div>');
 $$('#modal [data-fix]').forEach(function(b){b.onclick=function(){var v=prompt('Фактический остаток на складе:',b.dataset.q);if(v!=null)api('/items/'+id+'/adjust',{body:{qty:v,warehouseId:+b.dataset.fix}}).then(function(){toast('Остаток склада исправлен');closeModal();H.openItem(id)}).catch(fail)}});
 $$('#modal [data-min]').forEach(function(inp){inp.onchange=function(){api('/v2/items/'+id+'/min',{body:{whId:+inp.dataset.min,min:inp.value}}).then(function(){toast('Минимум сохранён')}).catch(fail)}});
 var wf=$('#wq');if(wf&&many){var box=wf.parentNode.parentNode;box.insertAdjacentHTML('afterbegin','<div><label>Со склада</label><select id=wwh><option value="">Авто (по умолчанию)</option>'+st.rows.filter(function(w){return w.qty>0}).map(function(w){return'<option value="'+w.wh_id+'">'+esc(w.name)+' — '+w.qty+'</option>'}).join('')+'</select></div>')}}

// ================= Warehouse filter in the stock list =================
var oStock=tabs.stock;
tabs.stock=function(){oStock();loadWhs().then(function(r){var rows=r.rows.filter(function(w){return !w.archived});if(rows.length<2)return;
 var bar=$('.bar',H.V);if(!bar||$('#whc'))return;
 bar.insertAdjacentHTML('afterend','<div class="chips scroll" id=whc><span class="chip'+(window.STO_WHSEL?'':' on')+'" data-w="0">Все склады</span>'+rows.map(function(w){return'<span class="chip'+(window.STO_WHSEL===w.id?' on':'')+'" data-w="'+w.id+'">'+ic('box','sm')+esc(w.name)+' · '+w.qty+'</span>'}).join('')+'</div>');
 $$('#whc .chip').forEach(function(c){c.onclick=function(){setSel(+c.dataset.w);tabs.stock()}})}).catch(function(){})};
// stock list before a warehouse is chosen: if a warehouse is remembered, it is substituted into load() right away (STO_WHSEL is read there)

// ================= Receipt: warehouse selection =================
var oInc=tabs.income;
tabs.income=function(){oInc();loadWhs().then(function(r){var rows=r.rows.filter(function(w){return !w.archived});if(rows.length<2)return;var f=$('.card .f',H.V);if(!f||$('#iwh'))return;
 f.insertAdjacentHTML('afterbegin','<div><label>Склад</label><select id=iwh>'+opts(rows,window.STO_WHSEL||r.main)+'</select></div>');
 var dl=document.createElement('datalist');dl.id='ilocs';H.V.appendChild(dl);
 function fill(){api('/v2/wh/'+$('#iwh').value+'/loc').then(function(x){dl.innerHTML=x.rows.map(function(l){return'<option value="'+esc(l.name)+'">'}).join('')})}
 function mark(){$$('#rows .ce').forEach(function(e){e.setAttribute('list','ilocs');e.placeholder='Место (создастся само)'})}
 $('#iwh').onchange=fill;fill();mark();new MutationObserver(mark).observe($('#rows'),{childList:true})}).catch(function(){})};

// ================= Stocktaking: warehouse =================
var oInv=tabs.inventory;
tabs.inventory=function(){oInv();loadWhs().then(function(r){var rows=r.rows.filter(function(w){return !w.archived});if(rows.length<2||!$('#is')||$('#iws'))return;
 $('#is').insertAdjacentHTML('beforebegin','<select id=iws title="Склад инвентаризации">'+opts(rows,window.STO_WHSEL||r.main)+'</select>')}).catch(function(){})};
};
