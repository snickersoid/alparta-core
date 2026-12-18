'use strict';
// STO client channels: the shop's Telegram bot (long polling) and MAX (official Bot API platform-api.max.ru, long polling).
// Tokens are stored in files <STO_SECRETS_DIR>/sto-assist-<tg|max>-<tenantId>.token (or env STO_ASSIST_<TG|MAX>_TOKEN_<tenantId>)); they never reach the DB or logs.
// Replies to clients are text only (never voice). Incoming voice messages are recognized locally (whisper, bot module).
const fs = require('fs');
const path = require('path');
const os = require('os');
const SEC = process.env.STO_SECRETS_DIR || './.secrets';
const TG_API = process.env.STO_TG_API || 'https://api.telegram.org';
const MAX_API = process.env.STO_MAX_API || 'https://platform-api.max.ru';

const tokenOf = (kind, t) => {
  const e = process.env[`STO_ASSIST_${kind.toUpperCase()}_TOKEN_${t}`]; if (e) return e.trim();
  try { return fs.readFileSync(path.join(SEC, `sto-assist-${kind}-${t}.token`), 'utf8').trim(); } catch { return ''; }
};
let stt = null; try { stt = require('../bot/stt'); } catch { }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const GREETING = name => `Здравствуйте! Я ИИ-ассистент автосервиса «${name}». Отвечаю круглосуточно: расскажу об услугах и ценах по прайсу, подскажу свободное время и запишу вас, приму заявку для мастера. Что случилось с автомобилем?`;

function createChannels({ db, store, engine, dataDir, tenantName, log = console }) {
  const running = {};   // `${kind}:${tenant}` -> {stop, send}
  const saveFile = async (buf, t, ext) => { const d = path.join(dataDir, String(t)); fs.mkdirSync(d, { recursive: true }); const n = Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + ext; fs.writeFileSync(path.join(d, n), buf); return `/sto/assist/file/${t}/${n}`; };

  // ---------- Telegram ----------
  function startTg(t) {
    const token = tokenOf('tg', t); if (!token || running['tg:' + t]) return false;
    let stopped = false, offset = 0, me = null;
    const call = async (m, body, ms = 40000) => { const r = await fetch(`${TG_API}/bot${token}/${m}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(ms) }); const j = await r.json().catch(() => ({})); if (!j.ok) throw new Error(m + ' ' + r.status + ' ' + (j.description || '')); return j.result; };
    const send = (chat, text, contactBtn) => call('sendMessage', Object.assign({ chat_id: chat, text: String(text).slice(0, 4000), disable_web_page_preview: true },
      contactBtn ? { reply_markup: { keyboard: [[{ text: '📱 Поделиться номером', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } } : { reply_markup: { remove_keyboard: true } }), 20000);
    const dl = async fileId => { const f = await call('getFile', { file_id: fileId }, 20000); const r = await fetch(`${TG_API}/file/bot${token}/${f.file_path}`, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error('dl ' + r.status); return { buf: Buffer.from(await r.arrayBuffer()), ext: path.extname(f.file_path) || '.jpg' }; };
    async function onUpdate(u) {
      const m = u.message; if (!m || !m.chat || m.chat.type !== 'private') return;
      const display = [m.from.first_name, m.from.last_name].filter(Boolean).join(' ');
      let text = m.text || m.caption || ''; const photos = []; let contact = null;
      if (/^\/start/.test(text)) { store.session(t, 'telegram', m.chat.id, display); return send(m.chat.id, GREETING(tenantName(t))); }
      if (m.contact) contact = { phone: m.contact.phone_number, verified: m.contact.user_id === m.from.id };
      if (m.photo && m.photo.length) { try { const x = await dl(m.photo[m.photo.length - 1].file_id); photos.push(await saveFile(x.buf, t, x.ext)); } catch (e) { log.error('[sto/assist/tg] photo', e.message); } }
      const v = m.voice || m.audio;
      if (v && stt) {
        let p; try { const x = await dl(v.file_id); p = path.join(os.tmpdir(), 'stoast_' + Date.now() + x.ext); fs.writeFileSync(p, x.buf); text = await stt.transcribe(p); } catch (e) { log.error('[sto/assist/tg] voice', e.message); } finally { if (p) try { fs.unlinkSync(p); } catch { } }
        if (!text) return send(m.chat.id, 'Не разобрал голосовое сообщение. Напишите, пожалуйста, текстом или запишите ещё раз.');
      }
      if (!text && !photos.length && !contact) return;
      await call('sendChatAction', { chat_id: m.chat.id, action: 'typing' }, 5000).catch(() => { });
      const r = await engine.handle(t, { channel: 'telegram', ext: m.chat.id, display, text, photos, contact });
      for (const s of r.replies) await send(m.chat.id, s, r.askContact).catch(e => log.error('[sto/assist/tg] send', e.message));
    }
    (async () => {
      try { me = await call('getMe', {}, 15000); log.log(`[sto/assist] Telegram @${me.username} подключён (тенант ${t})`); } catch (e) { log.error('[sto/assist] tg getMe', e.message); }
      await call('deleteWebhook', {}, 15000).catch(() => { });
      while (!stopped) {
        try { const ups = await call('getUpdates', { offset, timeout: 30, allowed_updates: ['message'] }, 45000); for (const u of ups) { offset = u.update_id + 1; onUpdate(u).catch(e => log.error('[sto/assist/tg] handle', e && e.message)); } }
        catch (e) { log.error('[sto/assist/tg] poll', e.message); await sleep(/409/.test(e.message) ? 30000 : 5000); }
      }
    })();
    running['tg:' + t] = { stop: () => { stopped = true; delete running['tg:' + t]; }, send: (ext, text) => send(ext, text) };
    return true;
  }

  // ---------- MAX (Bot API) ----------
  function startMax(t) {
    const token = tokenOf('max', t); if (!token || running['max:' + t]) return false;
    let stopped = false, marker = null;
    const call = async (method, p, body, ms = 40000) => { const r = await fetch(MAX_API + p, { method, headers: { Authorization: token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(ms) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(method + ' ' + p.split('?')[0] + ' ' + r.status + ' ' + (j.message || j.code || '')); return j; };
    const send = (userId, text, contactBtn) => call('POST', '/messages?user_id=' + encodeURIComponent(userId), Object.assign({ text: String(text).slice(0, 3900) },
      contactBtn ? { attachments: [{ type: 'inline_keyboard', payload: { buttons: [[{ type: 'request_contact', text: 'Поделиться номером' }]] } }] } : {}), 20000);
    const phoneFromVcf = v => { const m = String(v || '').match(/TEL[^:]*:([+\d\s()-]+)/i); return m ? m[1] : ''; };
    async function onUpdate(u) {
      if (u.update_type === 'bot_started') { const uid = u.user && u.user.user_id; if (uid) { store.session(t, 'max', uid, u.user.name || u.user.first_name || ''); await send(uid, GREETING(tenantName(t))); } return; }
      if (u.update_type !== 'message_created' || !u.message) return;
      const m = u.message, from = m.sender || {}; if (!from.user_id || from.is_bot) return;
      const body = m.body || {}; let text = body.text || ''; const photos = []; let contact = null;
      for (const a of body.attachments || []) {
        if (a.type === 'contact') { const ph = phoneFromVcf(a.payload && a.payload.vcf_info) || (a.payload && a.payload.phone); const own = a.payload && a.payload.max_info && String(a.payload.max_info.user_id) === String(from.user_id); if (ph) contact = { phone: ph, verified: !!own }; }
        else if (a.type === 'image' && a.payload && a.payload.url) { try { const r = await fetch(a.payload.url, { signal: AbortSignal.timeout(40000) }); if (r.ok) photos.push(await saveFile(Buffer.from(await r.arrayBuffer()), t, '.jpg')); } catch (e) { log.error('[sto/assist/max] photo', e.message); } }
        else if ((a.type === 'audio') && a.payload && a.payload.url && stt && !text) { let p; try { const r = await fetch(a.payload.url, { signal: AbortSignal.timeout(40000) }); p = path.join(os.tmpdir(), 'stoastm_' + Date.now() + '.ogg'); fs.writeFileSync(p, Buffer.from(await r.arrayBuffer())); text = await stt.transcribe(p); } catch (e) { log.error('[sto/assist/max] voice', e.message); } finally { if (p) try { fs.unlinkSync(p); } catch { } } }
      }
      if (/^\/start/.test(text)) return send(from.user_id, GREETING(tenantName(t)));
      if (!text && !photos.length && !contact) return;
      const r = await engine.handle(t, { channel: 'max', ext: from.user_id, display: from.name || from.first_name || '', text, photos, contact });
      for (const s of r.replies) await send(from.user_id, s, r.askContact).catch(e => log.error('[sto/assist/max] send', e.message));
    }
    (async () => {
      try { const me = await call('GET', '/me', null, 15000); log.log(`[sto/assist] MAX бот «${me.name || me.username}» подключён (тенант ${t})`); } catch (e) { log.error('[sto/assist] max /me', e.message); }
      while (!stopped) {
        try { const r = await call('GET', `/updates?timeout=30&limit=50&types=message_created,bot_started${marker ? '&marker=' + marker : ''}`, null, 45000); if (r.marker) marker = r.marker; for (const u of r.updates || []) onUpdate(u).catch(e => log.error('[sto/assist/max] handle', e && e.message)); }
        catch (e) { log.error('[sto/assist/max] poll', e.message); await sleep(/401|403/.test(e.message) ? 60000 : 5000); }
      }
    })();
    running['max:' + t] = { stop: () => { stopped = true; delete running['max:' + t]; }, send: (ext, text) => send(ext, text) };
    return true;
  }

  function startAll(tenantIds) { for (const t of tenantIds) { try { startTg(t); startMax(t); } catch (e) { log.error('[sto/assist] start', e.message); } } }
  // manager reply to the client in their channel (the widget picks it up itself via poll)
  async function sendToClient(t, channel, ext, text) { const r = running[(channel === 'telegram' ? 'tg' : channel) + ':' + t]; if (!r) return false; await r.send(ext, text); return true; }
  const status = t => ({ tg: !!running['tg:' + t], max: !!running['max:' + t], tgToken: !!tokenOf('tg', t), maxToken: !!tokenOf('max', t) });
  return { startAll, startTg, startMax, sendToClient, status, running };
}
module.exports = { createChannels, tokenOf };
