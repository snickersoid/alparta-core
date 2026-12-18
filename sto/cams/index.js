'use strict';
// ALPARTA STO - CAMS module: shop cameras (option). Connecting IP cameras (RTSP/ONVIF), HLS/cloud sources,
// binding to a post, a "watch your car" link for the client (token, lifetime), snapshots into the work order on status change.
// Video is NOT recorded: ffmpeg streams only while someone is watching. Cameras are not exposed outwards:
// either we pull RTSP (the camera is reachable by the server), or an agent in the shop pushes the stream to us (edge/push.sh, kind=push).
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const migrate = require('./schema'), stream = require('./stream'), onvif = require('./onvif');

const DATA = process.env.STO_CAMS_DATA || path.join(__dirname, 'data');
const SNAP_DAYS = +process.env.STO_CAMS_SNAP_DAYS || 60;
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const KINDS = ['rtsp', 'onvif', 'hls', 'push', 'test'];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let CTX = null, db = null, KEY = null;

function enc(txt) { if (!txt) return ''; const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv); const b = Buffer.concat([c.update(String(txt), 'utf8'), c.final()]); return [iv, c.getAuthTag(), b].map(x => x.toString('base64url')).join('.'); }
function dec(s) { if (!s) return ''; try { const [iv, tag, b] = s.split('.').map(x => Buffer.from(x, 'base64url')); const d = crypto.createDecipheriv('aes-256-gcm', KEY, iv); d.setAuthTag(tag); return Buffer.concat([d.update(b), d.final()]).toString('utf8'); } catch { return ''; } }
const mask = u => String(u || '').replace(/\/\/([^:@/]+):([^@/]*)@/, '//$1:***@');

// SSRF protection: only rtsp(s)/http(s), no loopback/link-local/metadata. LAN cameras of the shop - via the push agent.
function checkSource(u) {
  let x; try { x = new URL(u); } catch { return 'Некорректный адрес'; }
  if (!/^(rtsps?|https?):$/.test(x.protocol)) return 'Разрешены адреса rtsp://, rtsps://, http(s)://';
  const h = x.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || /^(127\.|0\.|169\.254\.|::1$|::$|fe80:|fd00:ec2)/.test(h) || h.endsWith('.internal') || h.endsWith('.local')) return 'Этот адрес запрещён (локальный хост сервера)';
  return null;
}
const camSrc = c => dec(c.url_enc);
function pubCam(c) { return { id: c.id, name: c.name, postId: c.post_id, kind: c.kind, source: c.kind === 'test' ? 'тестовый поток' : c.kind === 'push' ? 'агент в цеху (push)' : mask(camSrc(c)), transcode: !!c.transcode, active: !!c.active, demo: !!c.demo, lastOk: c.last_ok, lastError: c.last_error || '' }; }
const getCam = (t, id) => db.prepare('SELECT * FROM sto_cams_cameras WHERE id=? AND tenant_id=?').get(+id, +t);
const postName = (t, id) => { try { const r = db.prepare('SELECT name FROM sto_crm_posts WHERE id=? AND tenant_id=?').get(+id, +t); return r ? r.name : ''; } catch { return ''; } };

// ---------- links ----------
function createLink(t, { postId, cameraIds, workorderId, clientName, hours, userId }) {
  let ids = (cameraIds || []).map(Number).filter(Boolean);
  if (!ids.length && postId) ids = db.prepare('SELECT id FROM sto_cams_cameras WHERE tenant_id=? AND post_id=? AND active=1').all(+t, +postId).map(r => r.id);
  ids = ids.filter(id => { const c = getCam(t, id); return c && c.active; });
  if (!ids.length) throw new Error('К этому посту не привязано ни одной камеры');
  const h = Math.max(1, Math.min(72, +hours || 8));
  const token = crypto.randomBytes(24).toString('base64url'), exp = Date.now() + h * 3600 * 1000;
  const r = db.prepare('INSERT INTO sto_cams_links(tenant_id,token_hash,post_id,camera_ids,workorder_id,client_name,created_by,expires_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(+t, sha(token), postId ? +postId : null, JSON.stringify(ids), String(workorderId || '').slice(0, 60), String(clientName || '').slice(0, 80), userId || null, exp);
  return { id: Number(r.lastInsertRowid), url: ((CTX.BASE_URL || '').replace(/\/$/, '')) + '/sto/cams/watch/' + token, token, expiresAt: exp, cameraIds: ids };
}
const linkByToken = tok => { if (!tok || tok.length < 20 || tok.length > 80) return null; const l = db.prepare('SELECT * FROM sto_cams_links WHERE token_hash=?').get(sha(tok)); return l && !l.revoked && l.expires_at > Date.now() ? l : null; };
const revokeByWorkorder = (t, wo) => db.prepare('UPDATE sto_cams_links SET revoked=1 WHERE tenant_id=? AND workorder_id=? AND revoked=0').run(+t, String(wo)).changes;

// ---------- snapshots ----------
async function takeSnapshot(t, camId, { workorderId, reason } = {}) {
  const c = getCam(t, camId); if (!c || !c.active) return { ok: false, error: 'камера не найдена' };
  const ts = Date.now(), rel = `${+t}/${c.id}-${ts}.jpg`, out = path.join(DATA, 'snaps', rel);
  const r = await stream.snapshot(c, camSrc(c), out);
  if (!r.ok) { db.prepare('UPDATE sto_cams_cameras SET last_error=? WHERE id=?').run(String(r.error).slice(0, 200), c.id); return r; }
  db.prepare("UPDATE sto_cams_cameras SET last_ok=datetime('now'), last_error='' WHERE id=?").run(c.id);
  const x = db.prepare('INSERT INTO sto_cams_snaps(tenant_id,camera_id,workorder_id,reason,file,size,ts) VALUES(?,?,?,?,?,?,?)').run(+t, c.id, String(workorderId || ''), String(reason || '').slice(0, 80), rel, r.size, ts);
  return { ok: true, id: Number(x.lastInsertRowid), url: `/sto/cams/snap/${x.lastInsertRowid}`, cameraId: c.id, ts };
}
// Called by the work-order core on status change: a snapshot from each camera of the post; when the order closes, client links are revoked.
async function onStatusChange(t, { workorderId, status, postId } = {}) {
  const snaps = [];
  if (postId) {
    const cams = db.prepare('SELECT id FROM sto_cams_cameras WHERE tenant_id=? AND post_id=? AND active=1').all(+t, +postId);
    for (const c of cams) { try { const s = await takeSnapshot(t, c.id, { workorderId, reason: 'статус: ' + (status || '') }); if (s.ok) snaps.push(s); } catch (e) { console.error('[sto-cams] snap', e.message); } }
  }
  if (/^(done|closed|issued|cancel|готов|выдан|закрыт|отмен)/i.test(String(status || '')) && workorderId) revokeByWorkorder(t, workorderId);
  return { ok: true, snaps };
}
const listSnaps = (t, workorderId) => db.prepare("SELECT s.id,s.camera_id AS cameraId,s.workorder_id AS workorderId,s.reason,s.ts,c.name AS camera FROM sto_cams_snaps s LEFT JOIN sto_cams_cameras c ON c.id=s.camera_id WHERE s.tenant_id=? AND (?='' OR s.workorder_id=?) ORDER BY s.ts DESC LIMIT 100").all(+t, String(workorderId || ''), String(workorderId || '')).map(r => ({ ...r, url: '/sto/cams/snap/' + r.id }));
function purgeSnaps() { try { const lim = Date.now() - SNAP_DAYS * 864e5, old = db.prepare('SELECT id,file FROM sto_cams_snaps WHERE ts<?').all(lim); for (const o of old) { try { fs.unlinkSync(path.join(DATA, 'snaps', o.file)); } catch { } } db.prepare('DELETE FROM sto_cams_snaps WHERE ts<?').run(lim); } catch (e) { console.error('[sto-cams] purge', e.message); } }

function seedDemo(t) {
  if (db.prepare('SELECT 1 FROM sto_cams_cameras WHERE tenant_id=?').get(+t)) return { skipped: true };
  const posts = (() => { try { return db.prepare('SELECT id,name FROM sto_crm_posts WHERE tenant_id=? AND active=1 ORDER BY sort,id LIMIT 2').all(+t); } catch { return []; } })();
  const mk = (name, postId) => db.prepare("INSERT INTO sto_cams_cameras(tenant_id,name,post_id,kind,demo) VALUES(?,?,?, 'test',1)").run(+t, name, postId || null).lastInsertRowid;
  const ids = posts.length ? posts.map(p => mk('Камера: ' + p.name + ' (демо)', p.id)) : [mk('Камера 1 (демо)', null)];
  return { cameras: ids.length };
}

function mount(app, ctx) {
  CTX = ctx; db = ctx.db; migrate(db);
  KEY = crypto.createHash('sha256').update('sto-cams|' + (process.env.STO_CAMS_SECRET || (ctx.sign ? ctx.sign({ k: 'cams' }) : 'dev-only'))).digest();
  fs.mkdirSync(path.join(DATA, 'snaps'), { recursive: true });
  purgeSnaps(); setInterval(purgeSnaps, 6 * 3600 * 1000).unref();
  stream.ensure.onFail = (camId, err) => { try { db.prepare('UPDATE sto_cams_cameras SET last_error=? WHERE id=?').run(String(err || 'ffmpeg завершился').slice(0, 200), camId); } catch { } };
  const express = require('express'), json = express.json({ limit: '50kb' });
  const mgr = (req, res, next) => ['owner', 'admin', 'staff'].includes(req.sto.role) ? next() : res.status(403).json({ ok: false, error: 'Только владелец СТО' });
  const T = req => req.sto.tenantId;
  const A = '/sto/api/cams';
  const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(400).json({ ok: false, error: e.message }); } };

  // ---- camera management ----
  app.get(A + '/cameras', ctx.requireSto, (req, res) => {
    const rows = db.prepare('SELECT * FROM sto_cams_cameras WHERE tenant_id=? ORDER BY id').all(T(req));
    res.json({ ok: true, cameras: rows.map(c => ({ ...pubCam(c), postName: postName(T(req), c.post_id) })), limits: stream.limits, running: stream.status().filter(s => s.tenantId === T(req)).length });
  });
  app.post(A + '/cameras', ctx.requireSto, mgr, json, wrap((req, res) => {
    const b = req.body || {}, kind = KINDS.includes(b.kind) ? b.kind : 'rtsp', name = String(b.name || '').trim().slice(0, 80);
    if (!name) throw new Error('Укажите название камеры');
    const url = String(b.url || '').trim();
    if (kind !== 'test' && kind !== 'push') { const e = checkSource(url); if (e) throw new Error(e); }
    if (b.postId && !postName(T(req), b.postId)) throw new Error('Пост не найден');
    if (db.prepare('SELECT COUNT(*) n FROM sto_cams_cameras WHERE tenant_id=? AND active=1').get(T(req)).n >= 12) throw new Error('Не больше 12 камер на кабинет');
    const r = db.prepare('INSERT INTO sto_cams_cameras(tenant_id,name,post_id,kind,url_enc,transcode) VALUES(?,?,?,?,?,?)')
      .run(T(req), name, b.postId ? +b.postId : null, kind === 'onvif' ? 'rtsp' : kind, enc(kind === 'test' || kind === 'push' ? '' : url), b.transcode === false || b.transcode === 0 ? 0 : 1);
    const id = Number(r.lastInsertRowid), out = { ok: true, id };
    if (kind === 'push') { const k = id + '.' + crypto.randomBytes(18).toString('base64url'); db.prepare('UPDATE sto_cams_cameras SET push_key_hash=? WHERE id=?').run(sha(k), id); out.pushKey = k; out.pushUrl = ((ctx.BASE_URL || '').replace(/\/$/, '')) + '/sto/cams/ingest/' + k + '/'; }
    res.json(out);
  }));
  app.post(A + '/cameras/:id', ctx.requireSto, mgr, json, wrap((req, res) => {
    const c = getCam(T(req), req.params.id); if (!c) return res.status(404).json({ ok: false, error: 'нет такой камеры' });
    const b = req.body || {};
    if (b.postId !== undefined) { if (b.postId && !postName(T(req), b.postId)) throw new Error('Пост не найден'); db.prepare('UPDATE sto_cams_cameras SET post_id=? WHERE id=?').run(b.postId ? +b.postId : null, c.id); }
    if (b.name) db.prepare('UPDATE sto_cams_cameras SET name=? WHERE id=?').run(String(b.name).slice(0, 80), c.id);
    if (b.active !== undefined) { db.prepare('UPDATE sto_cams_cameras SET active=? WHERE id=?').run(b.active ? 1 : 0, c.id); if (!b.active) stream.stop(c.id); }
    res.json({ ok: true });
  }));
  app.post(A + '/cameras/:id/delete', ctx.requireSto, mgr, (req, res) => {
    const c = getCam(T(req), req.params.id); if (!c) return res.status(404).json({ ok: false, error: 'нет такой камеры' });
    stream.stop(c.id);
    for (const l of db.prepare('SELECT id,camera_ids FROM sto_cams_links WHERE tenant_id=? AND revoked=0').all(T(req))) if (JSON.parse(l.camera_ids).includes(c.id)) db.prepare('UPDATE sto_cams_links SET revoked=1 WHERE id=?').run(l.id);
    db.prepare('DELETE FROM sto_cams_cameras WHERE id=?').run(c.id); res.json({ ok: true });
  });
  app.post(A + '/onvif/probe', ctx.requireSto, mgr, json, wrap(async (req, res) => {
    const b = req.body || {}; const e = checkSource('rtsp://' + String(b.host || '')); if (e) throw new Error(e);
    res.json({ ok: true, streams: (await onvif.probe({ host: String(b.host), port: +b.port || 80, user: b.user, pass: b.pass })).map(s => ({ profile: s.profile, uri: s.uri })) });
  }));
  app.post(A + '/cameras/:id/snapshot', ctx.requireSto, json, wrap(async (req, res) => res.json(await takeSnapshot(T(req), req.params.id, { workorderId: (req.body || {}).workorderId, reason: (req.body || {}).reason || 'вручную' }))));
  app.get(A + '/snapshots', ctx.requireSto, (req, res) => res.json({ ok: true, snaps: listSnaps(T(req), req.query.workorderId || '') }));
  app.get('/sto/cams/snap/:id', ctx.requireSto, (req, res) => {
    const s = db.prepare('SELECT * FROM sto_cams_snaps WHERE id=? AND tenant_id=?').get(+req.params.id, T(req)); if (!s) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=3600'); res.sendFile(path.join(DATA, 'snaps', s.file));
  });
  // ---- client links ----
  app.get(A + '/links', ctx.requireSto, (req, res) => res.json({ ok: true, links: db.prepare('SELECT id,post_id AS postId,camera_ids,workorder_id AS workorderId,client_name AS clientName,expires_at AS expiresAt,revoked,views,last_view AS lastView FROM sto_cams_links WHERE tenant_id=? ORDER BY id DESC LIMIT 50').all(T(req)).map(l => ({ ...l, cameraIds: JSON.parse(l.camera_ids), active: !l.revoked && l.expiresAt > Date.now() })) }));
  app.post(A + '/links', ctx.requireSto, json, wrap((req, res) => { const l = createLink(T(req), { ...(req.body || {}), userId: req.sto.userId }); res.json({ ok: true, url: l.url, expiresAt: l.expiresAt, id: l.id }); }));
  app.post(A + '/links/:id/revoke', ctx.requireSto, (req, res) => res.json({ ok: true, n: db.prepare('UPDATE sto_cams_links SET revoked=1 WHERE id=? AND tenant_id=?').run(+req.params.id, T(req)).changes }));

  // ---- HLS serving ----
  const serveHls = async (req, res, cam, file) => {
    if (!/^[\w.-]{1,40}$/.test(file) || !/\.(m3u8|ts)$/.test(file)) return res.status(404).end();
    const full = path.join(stream.dirOf(cam.id), file);
    if (file === 'index.m3u8') {
      const st = stream.ensure(cam, camSrc(cam)); if (!st.ok) return res.status(st.busy ? 429 : 502).set('Retry-After', '20').json({ ok: false, error: st.error });
      for (let i = 0; i < 40 && !(fs.existsSync(full) && Date.now() - fs.statSync(full).mtimeMs < 25000); i++) await new Promise(r => setTimeout(r, 300));
    }
    if (!fs.existsSync(full)) return res.status(404).set('Retry-After', '3').end();
    stream.touch(cam.id);
    res.set({ 'Cache-Control': 'no-store', 'Content-Type': file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t', 'X-Content-Type-Options': 'nosniff' }); res.sendFile(full);
  };
  app.get('/sto/cams/preview/:camId/:file', ctx.requireSto, async (req, res) => { const c = getCam(T(req), req.params.camId); if (!c || !c.active) return res.status(404).end(); await serveHls(req, res, c, req.params.file); });

  // ---- public client link ----
  app.use('/sto/cams/static', express.static(path.join(__dirname, 'public'), { maxAge: 0, etag: true }));   // watch.css/js, img/ (public folder only)
  app.get('/sto/cams/static/hls.min.js', (req, res) => { res.set('Cache-Control', 'public, max-age=86400'); res.sendFile(path.join(__dirname, 'public', 'hls.min.js')); });
  const seen = new Map();   // link.id -> Map(ip->ts); no more than 4 distinct IPs per minute per link
  const abuse = (l, req) => { const m = seen.get(l.id) || new Map(), now = Date.now(); for (const [ip, t] of m) if (now - t > 60000) m.delete(ip); m.set(String(req.headers['x-real-ip'] || req.ip), now);   /* audit: real IP from nginx (X-Real-IP), not an arbitrary XFF element that the client can forge */ seen.set(l.id, m); return m.size > 4; };
  app.get('/sto/cams/watch/:token', (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
    const l = linkByToken(req.params.token);
    if (!l) return res.status(404).send(gonePage());
    if (abuse(l, req)) return res.status(429).send(gonePage('Слишком много устройств смотрят по этой ссылке.', 'busy'));
    db.prepare('UPDATE sto_cams_links SET views=views+1,last_view=? WHERE id=?').run(Date.now(), l.id);
    const t = ctx.getTenant ? ctx.getTenant(l.tenant_id) : null, cams = JSON.parse(l.camera_ids).map(id => getCam(l.tenant_id, id)).filter(c => c && c.active);
    res.send(watchPage(req.params.token, t, l, cams));
  });
  app.get('/sto/cams/hls/:token/:camId/:file', async (req, res) => {
    const l = linkByToken(req.params.token); if (!l) return res.status(404).end();
    if (!JSON.parse(l.camera_ids).includes(+req.params.camId)) return res.status(404).end();
    if (req.params.file === 'index.m3u8' && abuse(l, req)) return res.status(429).end();
    const c = getCam(l.tenant_id, req.params.camId); if (!c || !c.active) return res.status(404).end();
    await serveHls(req, res, c, req.params.file);
  });

  // ---- stream intake from the shop agent (kind=push) ----
  const camByKey = key => { const id = +String(key).split('.')[0]; const c = id ? db.prepare("SELECT * FROM sto_cams_cameras WHERE id=? AND kind='push' AND active=1").get(id) : null; if (!c) return null; const a = Buffer.from(sha(key)), b = Buffer.from(c.push_key_hash || ''); return a.length === b.length && crypto.timingSafeEqual(a, b) ? c : null; };
  app.get('/sto/cams/ingest/:key/want', (req, res) => { const c = camByKey(req.params.key); if (!c) return res.status(404).end(); res.set('Cache-Control', 'no-store').json({ want: stream.isWanted(c.id) }); });
  app.put('/sto/cams/ingest/:key/:file', express.raw({ type: () => true, limit: '4mb' }), (req, res) => {
    const c = camByKey(req.params.key); if (!c) return res.status(404).end();
    if (!/^[\w.-]{1,40}$/.test(req.params.file) || !/\.(m3u8|ts)$/.test(req.params.file) || !Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).end();
    const dir = stream.dirOf(c.id); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, req.params.file), req.body); res.status(201).end();
  });
  app.delete('/sto/cams/ingest/:key/:file', (req, res) => { const c = camByKey(req.params.key); if (!c) return res.status(404).end(); if (/^[\w.-]{1,40}\.ts$/.test(req.params.file)) try { fs.unlinkSync(path.join(stream.dirOf(c.id), req.params.file)); } catch { } res.status(200).end(); });

  // ---- pages ----
  app.get('/sto/cams/', ctx.requireSto, (req, res) => {
    if (req.sto.role === 'master') return res.redirect('/sto/app/');
    res.send(ctx.shell(req, { title: 'Камеры', active: 'cams', head: '<script src="/sto/cams/static/hls.min.js"></script>', body: cabinetBody(req.sto.role) }));
  });
  // competitor comparison page (document docs/COMPETITORS-PRICING.md, page docs/compare.html) - STO admins only
  if (ctx.requireAdmin) app.get('/admin/sto/compare', ctx.requireAdmin, (req, res) => { res.set('X-Robots-Tag', 'noindex'); res.sendFile(path.join(__dirname, '..', 'docs', 'compare.html')); });
  if (ctx.requireAdmin) app.get('/admin/sto/cams', ctx.requireAdmin, (req, res) => {
    const rows = db.prepare('SELECT t.id,t.name,(SELECT COUNT(*) FROM sto_cams_cameras c WHERE c.tenant_id=t.id) cams,(SELECT COUNT(*) FROM sto_cams_links l WHERE l.tenant_id=t.id AND l.revoked=0 AND l.expires_at>?) links FROM sto_core_tenants t ORDER BY t.id').all(Date.now());
    const st = stream.status();
    res.send(ctx.layout('СТО · камеры', `<p style="margin:0 0 8px"><a href=/admin/sto>← Все кабинеты</a></p><h1 style="margin:0 0 8px">Камеры цеха</h1><div class=card><p>Сейчас идёт трансляций: <b>${st.length}</b> из ${stream.limits.MAX_TOTAL} (на кабинет до ${stream.limits.MAX_TENANT}). Без зрителей ${stream.limits.IDLE_MS / 1000} с поток гасится. Видео не записывается.</p>${st.map(s => `<p class=muted>камера ${s.camId}, кабинет ${s.tenantId}: ${s.sec} с, без зрителя ${s.idleSec} с</p>`).join('')}</div><div class=card><div class=tw><table><tr><th>№</th><th>Кабинет</th><th>Камер</th><th>Активных ссылок</th></tr>${rows.map(r => `<tr><td>${r.id}</td><td>${esc(r.name)}</td><td>${r.cams}</td><td>${r.links}</td></tr>`).join('')}</table></div></div>`, req.user, '/admin/sto'));
  });
}

const PB = require('../core/pubbrand');
const PUBV = f => { try { return fs.statSync(path.join(__dirname, 'public', f)).mtimeMs | 0; } catch { return 1; } };
const DEF_BRAND = { name: 'ALPARTA', color: '#1f4e8c', color2: '#18b0f5', logo: '', on: '#ffffff' };

// "link unavailable / too many viewers" page (platform brand: the shop cannot be determined from the token)
function gonePage(msg, kind) {
  const b = DEF_BRAND, busy = kind === 'busy';
  return `<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name=robots content="noindex"><meta name=theme-color content="#0a101d"><title>${busy ? 'Много зрителей' : 'Ссылка недоступна'}</title><link rel=icon href=/mark.png>
<link rel=stylesheet href="/sto/cams/static/watch.css?v=${PUBV('watch.css')}"></head><body style="${PB.vars(b)}"><main class=gone><div class=gc>
<img src="/sto/cams/static/img/gone.webp" alt="" width=200 height=200 onerror="this.style.display='none';this.nextElementSibling.style.display=''"><div class=gi style="display:none">${PB.icon(busy ? 'users' : 'ban')}</div>
<h1>${esc(msg || 'Ссылка больше не действует')}</h1>
<p>${busy ? 'Подождите минуту и откройте ссылку снова.' : 'Просмотр доступен только на время работ над автомобилем. Если нужна новая ссылка, попросите её в автосервисе.'}</p>
${busy ? '<a class=btn href="" onclick="location.reload();return false">' + PB.icon('refresh') + 'Обновить</a>' : ''}
</div></main><div class=ft style="position:fixed;left:0;right:0;bottom:calc(14px + env(safe-area-inset-bottom))">на платформе <b>ALPARTA</b></div></body></html>`;
}

function watchPage(token, tenant, link, cams) {
  const b = PB.brandOf(db, link.tenant_id), I = PB.icon;
  const exp = new Date(link.expires_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
  const svg = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${PB.ICONS[n]}</svg>`;
  const data = JSON.stringify({ cams: cams.map(c => ({ id: c.id, name: c.name })), token, exp: +link.expires_at, cam: PB.ICONS.video, icMute: svg('mute'), icVol: svg('volume'), icExpand: svg('expand'), icShrink: svg('shrink') }).replace(/</g, '\\u003c');
  return `<!doctype html><html lang=ru translate=no><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name=robots content="noindex,nofollow"><meta name=theme-color content="#0a101d"><meta name=google content=notranslate><title>Ваш автомобиль — ${esc(b.name)}</title><link rel=icon href=/mark.png>
<link rel=stylesheet href="/sto/cams/static/watch.css?v=${PUBV('watch.css')}"></head><body style="${PB.vars(b)}"><div class=w>
<header class=hd>${PB.mark(b)}<div class=t><b>${esc(b.name)}</b><span>Ваш автомобиль в работе</span></div><span class=pill>${I('clock')}<span id=left>…</span></span></header>
<section class=stage id=stage style="--poster:url(/sto/cams/static/img/cams-hero.webp)"><video id=v playsinline webkit-playsinline muted autoplay></video>
<span class=live id=live hidden><i></i>LIVE</span><span class=cn id=cn></span>
<div class="state on load" id=state><div class="si si-load spin"></div><div class=si-ic><span class="si si-off">${I('wifi')}</span><span class="si si-busy">${I('users')}</span><span class="si si-gone">${I('ban')}</span></div><h2 id=st-t>Подключаемся к камере</h2><p id=st-p>Обычно это занимает несколько секунд</p><button class=btn id=st-btn type=button style="display:none">${I('refresh')}Повторить</button></div>
<div class=ctl><button class=ib id=b-re type=button aria-label="Обновить">${I('refresh')}</button><button class=ib id=b-mu type=button aria-label="Включить звук">${I('mute')}</button><button class=ib id=b-fs type=button aria-label="На весь экран">${I('expand')}</button></div></section>
<nav class=tabs id=tabs aria-label="Камеры"></nav>
<div class=meta><span class=pill>${I('lock')}Ссылка личная · до <b>${esc(exp)} МСК</b></span></div>
<section class=cards>
<div class=cd><div class=ci>${I('shield')}</div><div><b>Запись не ведётся</b><span>Вы видите прямой эфир, видео нигде не сохраняется.</span></div></div>
<div class=cd><div class=ci>${I('car')}</div><div><b>Только ваш пост</b><span>Камера показывает место, где стоит ваш автомобиль.</span></div></div>
<div class=cd><div class=ci>${I('lock')}</div><div><b>Не пересылайте ссылку</b><span>Она работает только на время ремонта.</span></div></div>
</section>
<div class=ft>${b.phone ? esc(b.phone) + ' · ' : ''}на платформе <b>ALPARTA</b></div></div>
<script id=w-data type=application/json>${data}</script>
<script src="/sto/cams/static/hls.min.js"></script><script src="/sto/cams/static/watch.js?v=${PUBV('watch.js')}"></script></body></html>`;
}

function cabinetBody(role) {
  const mgr = role === 'owner' || role === 'admin' || role === 'staff';
  return `<style>
.cm-card{display:flex;flex-direction:column;gap:12px;padding:12px;box-shadow:none;background:var(--surface2)}@media(max-width:560px){.cm-thumb{aspect-ratio:21/9}}.cm-card+.cm-card{margin-top:0}
.cm-thumb{position:relative;aspect-ratio:16/9;border-radius:var(--r-md);background:var(--surface3);border:1px solid var(--line);display:grid;place-items:center;color:var(--faint);overflow:hidden}.cm-thumb .i{width:34px;height:34px}.cm-thumb .bd{position:absolute;top:8px;left:8px}
.cm-name{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.cm-name b{font-size:16px;overflow-wrap:anywhere}
.cm-meta{color:var(--muted);font-size:var(--fs-sm);overflow-wrap:anywhere;margin-top:2px}.cm-err{color:var(--danger-ink)}
.cm-act{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto}.cm-act .btn{flex:1 1 auto}
.cm-sec{margin-bottom:18px}.cm-sec h2{display:flex;align-items:center;gap:8px}.cm-sec h2 .i{color:var(--blue)}
.cm-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:0 14px}
.cm-pv{background:#000;border-radius:var(--r-lg);overflow:hidden;aspect-ratio:16/9;max-width:640px;width:100%;margin-top:14px}.cm-pv video{width:100%;height:100%;display:block}
.cm-snaps{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px}.cm-snaps img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:var(--r-md);display:block;border:1px solid var(--line);background:var(--surface3)}.cm-snaps small{color:var(--muted);font-size:12px;display:block;margin-top:4px}
.cm-lk{word-break:break-all;background:var(--info-bg);border:1px solid var(--info-bd);color:var(--info-ink);border-radius:var(--r-md);padding:12px 14px;margin-top:12px}.cm-lk b{display:block;margin:4px 0 8px;color:var(--ink)}
.cm-msg{margin-bottom:16px}.cm-msg:empty{display:none}
.cm-skg{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:16px}
.cm-card .cm-pvbox{margin:0}
</style>
<div class=pagehead><div><h1>Камеры цеха</h1><p>Клиент смотрит свой автомобиль по личной ссылке на время работ. Видео не записываем, только снимки в наряд.</p></div></div>
<div id=m class=cm-msg></div>
<section class="card cm-sec"><h2><svg class="i"><use href="#i-camera"/></svg>Камеры</h2><div id=cams><div class=cm-skg><div class=sk style="height:220px"></div><div class=sk style="height:220px"></div></div></div><div id=pv></div></section>
${mgr ? `<section class="card cm-sec"><h2><svg class="i"><use href="#i-plus"/></svg>Добавить камеру</h2><div class=cm-form><div><label>Название</label><input id=n placeholder="Подъёмник 1"></div><div><label>Пост</label><select id=p><option value="">— без поста —</option></select></div><div><label>Тип</label><select id=k><option value=rtsp>IP-камера по RTSP</option><option value=onvif>ONVIF (найти RTSP-адрес)</option><option value=hls>Облако / HLS-адрес (Ivideon и др.)</option><option value=push>Агент в цеху (камера не открывается наружу)</option><option value=test>Тестовый поток (демо)</option></select></div></div>
<div id=src><label>Адрес потока</label><input id=u placeholder="rtsp://логин:пароль@192.168.1.20:554/stream1"></div>
<div id=ov style="display:none"><div class=cm-form><div><label>IP камеры</label><input id=oh placeholder=192.168.1.20></div><div><label>Порт</label><input id=op value=80></div><div><label>Логин</label><input id=ou></div><div><label>Пароль</label><input id=ow type=password></div></div><p style="margin-top:12px"><button class="btn ghost sm" onclick=probe()><svg class="i"><use href="#i-search"/></svg>Найти поток</button> <span id=pr class=hint></span></p></div>
<p style="margin-top:14px"><button class=btn onclick=add()><svg class="i"><use href="#i-plus"/></svg>Добавить</button></p><div class="hint">Камера должна быть доступна серверу ALPARTA. Если она стоит за роутером в цеху, выберите «Агент в цеху»: маленький скрипт на мини-ПК сам отправляет видео к нам, только пока клиент смотрит. Порты наружу открывать не нужно.</div></section>` : ''}
<section class="card cm-sec" id=lsec><h2><svg class="i"><use href="#i-link"/></svg>Ссылка для клиента</h2><div class=cm-form><div><label>Пост</label><select id=lp></select></div><div><label>Имя клиента</label><input id=lc placeholder="Иван, Camry"></div><div><label>№ наряда</label><input id=lw></div><div><label>Срок, часов</label><input id=lh type=number value=8 min=1 max=72></div></div><p style="margin-top:14px"><button class=btn onclick=mkLink()><svg class="i"><use href="#i-link"/></svg>Создать ссылку</button></p><div id=lres></div><div class=tw id=links style="margin-top:8px"></div></section>
<section class="card cm-sec"><h2><svg class="i"><use href="#i-video"/></svg>Снимки</h2><div class=cm-snaps id=snaps><div class=sk style="height:100px"></div><div class=sk style="height:100px"></div><div class=sk style="height:100px"></div></div><div class=hint style="margin-top:12px">Снимки делаются при смене статуса наряда и вручную. Хранятся 60 дней.</div></section>
<script>
var posts=[];function $(i){return document.getElementById(i)}function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
var IC=function(n){return '<svg class="i"><use href="#i-'+n+'"/></svg>'};
function api(u,b){return fetch(u,b?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}:{}).then(function(r){return r.json()})}
function note(t,e){if(window.stoToast)stoToast(String(t).replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"'),e?'err':'ok')}
function load(){api('/sto/api/cams/cameras').then(function(d){var c=d.cameras||[];$('cams').innerHTML=c.length?'<div class=grid>'+c.map(function(x){var st=!x.active?'<span class="bd neutral">Выключена</span>':x.lastError?'<span class="bd danger dot">Нет сигнала</span>':x.lastOk?'<span class="bd ok dot">Онлайн</span>':'<span class="bd neutral">Ожидание</span>';return '<div class="card cm-card"><div class=cm-thumb>'+IC('camera')+st+'</div><div><div class=cm-name><b>'+esc(x.name)+'</b>'+(x.demo?'<span class="bd info">демо</span>':'')+'</div><div class=cm-meta>'+esc(x.postName||'без поста')+' · '+esc(x.source)+'</div>'+(x.lastError?'<div class="cm-meta cm-err">'+esc(x.lastError)+'</div>':'')+'</div><div class=cm-act><button class="btn sm" onclick="view('+x.id+')">'+IC('eye')+'Смотреть</button><button class="btn ghost sm" onclick="snap('+x.id+')">'+IC('camera')+'Снимок</button><button class="btn outline sm" onclick="lnk('+(x.postId||0)+')">'+IC('link')+'Ссылка</button>'+(${mgr}?'<button class="btn outline sm" title="Удалить" onclick="del('+x.id+')">'+IC('trash')+'</button>':'')+'</div></div>'}).join('')+'</div>':'<div class=empty><img src="/sto/design/img/empty-cams.webp" alt=""><h3>Камер пока нет</h3><p>'+(${mgr}?'Добавьте первую камеру в форме ниже.':'Камеры добавляет администратор.')+'</p></div>'});
api('/sto/api/crm/posts').then(function(d){var ps=d.posts||d||[];if(!Array.isArray(ps))ps=[];var o=ps.map(function(p){return '<option value='+p.id+'>'+esc(p.name)+'</option>'}).join('');if($('p'))$('p').innerHTML='<option value="">— без поста —</option>'+o;$('lp').innerHTML=o||'<option value="">нет постов</option>'}).catch(function(){});
api('/sto/api/cams/links').then(function(d){var L=d.links||[];$('links').innerHTML=L.length?'<table><tr><th>Клиент</th><th>Наряд</th><th>До</th><th>Просмотров</th><th></th></tr>'+L.map(function(l){return '<tr style="'+(l.active?'':'opacity:.5')+'"><td>'+esc(l.clientName||'—')+'</td><td>'+esc(l.workorderId||'—')+'</td><td>'+new Date(l.expiresAt).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'})+'</td><td>'+l.views+'</td><td>'+(l.active?'<button class="btn outline sm" onclick="rev('+l.id+')">Отозвать</button>':'<span class="bd neutral">Отозвана</span>')+'</td></tr>'}).join('')+'</table>':'<div class=hint>Ссылок пока нет.</div>'});
api('/sto/api/cams/snapshots').then(function(d){var s=d.snaps||[];$('snaps').innerHTML=s.length?s.map(function(x){return '<div><a href="'+x.url+'" target=_blank><img loading=lazy src="'+x.url+'" alt=""></a><small>'+esc(x.camera||'')+' · '+new Date(x.ts).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'})+(x.reason?'<br>'+esc(x.reason):'')+(x.workorderId?' · наряд '+esc(x.workorderId):'')+'</small></div>'}).join(''):'<div class=hint>Снимков пока нет.</div>'})}
function lnk(pid){if(pid&&$('lp'))$('lp').value=pid;$('lsec').scrollIntoView({behavior:'smooth',block:'start'});if($('lc'))$('lc').focus()}
var hh=null;function view(id){$('pv').innerHTML='<div class=cm-pv><video id=pvv playsinline muted autoplay controls></video></div><p class=hint id=pvm>Подключаемся…</p>';var v=$('pvv'),u='/sto/cams/preview/'+id+'/index.m3u8';if(hh){hh.destroy();hh=null}
if(window.Hls&&Hls.isSupported()){hh=new Hls({manifestLoadingMaxRetry:3});hh.loadSource(u);hh.attachMedia(v);hh.on(Hls.Events.MANIFEST_PARSED,function(){v.play();$('pvm').textContent='Прямой эфир. Закроете страницу — трансляция сама остановится.'});hh.on(Hls.Events.ERROR,function(e,d){if(d.fatal){$('pvm').textContent='Камера недоступна или превышен лимит трансляций.';note('Камера недоступна или превышен лимит трансляций',1)}})}else{v.src=u;v.play()}}
function snap(id){note('Делаем снимок…');api('/sto/api/cams/cameras/'+id+'/snapshot',{reason:'вручную'}).then(function(d){d.ok?(note('Снимок сохранён'),load()):note('Не вышло: '+esc(d.error||''),1)})}
function del(id){if(confirm('Удалить камеру?'))api('/sto/api/cams/cameras/'+id+'/delete',{}).then(load)}
function rev(id){api('/sto/api/cams/links/'+id+'/revoke',{}).then(load)}
function mkLink(){api('/sto/api/cams/links',{postId:$('lp').value||null,clientName:$('lc').value,workorderId:$('lw').value,hours:+$('lh').value}).then(function(d){if(!d.ok)return note(esc(d.error),1);note('Ссылка создана');$('lres').innerHTML='<div class=cm-lk>Ссылка для клиента (показывается один раз):<b id=lurl>'+esc(d.url)+'</b><button class="btn ghost sm" onclick="navigator.clipboard.writeText($(\\'lurl\\').textContent);note(\\'Скопировано\\')">'+IC('copy')+'Копировать</button></div>';load()})}
function probe(){$('pr').textContent='Ищем…';api('/sto/api/cams/onvif/probe',{host:$('oh').value,port:$('op').value,user:$('ou').value,pass:$('ow').value}).then(function(d){if(!d.ok){note('Ошибка: '+esc(d.error),1);return $('pr').textContent='Ошибка: '+d.error}$('pr').textContent='Найдено потоков: '+d.streams.length;$('u').value=d.streams[0].uri;$('k').value='rtsp';sw()})}
function add(){var k=$('k').value;if(k==='onvif')return note('Сначала нажмите «Найти поток»',1);api('/sto/api/cams/cameras',{name:$('n').value,postId:$('p').value||null,kind:k,url:$('u').value}).then(function(d){if(!d.ok)return note(esc(d.error),1);note('Камера добавлена');if(d.pushKey){$('m').innerHTML='<div class="card note">Для агента (показывается один раз): <b>'+esc(d.pushUrl)+'</b><br>Скрипт: sto/cams/edge/push.sh</div>'}load()})}
function sw(){var k=$('k').value;$('src').style.display=(k==='push'||k==='test')?'none':'';$('ov').style.display=k==='onvif'?'':'none'}
if($('k'))$('k').onchange=sw;load();
</script>`;
}

module.exports = { name: 'cams', mount, api: { createLink, takeSnapshot, onStatusChange, listSnaps, revokeByWorkorder, seedDemo, stream, checkSource, camCount: t => db.prepare('SELECT COUNT(*) n FROM sto_cams_cameras WHERE tenant_id=?').get(+t).n } };
