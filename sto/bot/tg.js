'use strict';
// Telegram transport: long polling, text + incoming voice, replies as text only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const stt = require('./stt');

function createTg({ token, brain, db, log = console }) {
  const API = 'https://api.telegram.org/bot' + token;
  const FILE = 'https://api.telegram.org/file/bot' + token;
  let stopped = false, offset = 0;

  async function call(method, body, ms = 40000) {
    const r = await fetch(API + '/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(ms) });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(method + ' ' + r.status + ' ' + (j.description || ''));
    return j.result;
  }
  async function send(chatId, reply) {
    const body = { chat_id: chatId, text: String(reply.text).slice(0, 4000), disable_web_page_preview: true };
    if (reply.buttons && reply.buttons.length) body.reply_markup = { inline_keyboard: reply.buttons.map(r => r.map(b => ({ text: b.text, callback_data: b.data }))) };
    return call('sendMessage', body, 20000);
  }
  async function sendAll(chatId, replies) { for (const r of replies || []) { try { await send(chatId, r); } catch (e) { log.error('[sto-bot] send', e.message); } } }

  async function downloadVoice(fileId) {
    const f = await call('getFile', { file_id: fileId }, 20000);
    const r = await fetch(FILE + '/' + f.file_path, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error('download ' + r.status);
    const p = path.join(os.tmpdir(), 'stobot_in_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6) + path.extname(f.file_path || '.oga'));
    fs.writeFileSync(p, Buffer.from(await r.arrayBuffer()));
    return p;
  }

  async function handle(u) {
    if (u.callback_query) {
      const q = u.callback_query, chat = q.message && q.message.chat.id;
      call('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
      if (q.message) call('editMessageReplyMarkup', { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      return sendAll(chat, await brain.onCallback(q.from.id, q.data));
    }
    const m = u.message; if (!m || !m.chat || m.chat.type !== 'private') return;
    const from = { name: [m.from.first_name, m.from.last_name].filter(Boolean).join(' '), username: m.from.username };
    let text = m.text;
    const v = m.voice || m.audio;
    if (v) {
      if (v.file_size && v.file_size > 8e6) return sendAll(m.chat.id, [{ text: 'Голосовое слишком длинное. Запишите покороче или напишите текстом.' }]);
      let p;
      try {
        p = await downloadVoice(v.file_id);
        text = await stt.transcribe(p);
      } catch (e) { log.error('[sto-bot] voice', e.message); text = ''; } finally { if (p) try { fs.unlinkSync(p); } catch {} }
      if (!text) return sendAll(m.chat.id, [{ text: 'Не разобрал голосовое. Запишите ещё раз поближе к микрофону или напишите текстом.' }]);
      await sendAll(m.chat.id, [{ text: '🎙 Распознал: «' + text + '»' }]);
    }
    if (!text) return;
    return sendAll(m.chat.id, await brain.onText(m.from.id, text, from));
  }

  async function loop() {
    log.log('[sto-bot] polling started');
    while (!stopped) {
      try {
        const ups = await call('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] }, 45000);
        for (const u of ups) { offset = u.update_id + 1; handle(u).catch(e => log.error('[sto-bot] handle', e && e.stack || e)); }
      } catch (e) {
        log.error('[sto-bot] poll', e.message);
        await new Promise(r => setTimeout(r, /409/.test(e.message) ? 30000 : 5000));   // 409 - a second instance with the same token
      }
    }
  }
  return { start: () => { call('deleteWebhook', { drop_pending_updates: false }).catch(() => {}).then(loop); }, stop: () => { stopped = true; }, send, sendAll, call };
}

module.exports = { createTg };
