'use strict';
// Minimal ONVIF client: find out the stream RTSP address (GetProfiles + GetStreamUri). Read only.
// Not verified on a live camera (no access) - verified by parsing test SOAP responses in test/unit.js.
const crypto = require('crypto');
const NS = 'xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:trt="http://www.onvif.org/ver10/media/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd" xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd"';
function header(user, pass) {
  if (!user) return '';
  const nonce = crypto.randomBytes(16), created = new Date().toISOString();
  const digest = crypto.createHash('sha1').update(Buffer.concat([nonce, Buffer.from(created), Buffer.from(pass || '')])).digest('base64');
  return `<s:Header><wsse:Security><wsse:UsernameToken><wsse:Username>${esc(user)}</wsse:Username><wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">${digest}</wsse:Password><wsse:Nonce>${nonce.toString('base64')}</wsse:Nonce><wsu:Created>${created}</wsu:Created></wsse:UsernameToken></wsse:Security></s:Header>`;
}
const esc = s => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const env = (h, body) => `<?xml version="1.0"?><s:Envelope ${NS}>${h}<s:Body>${body}</s:Body></s:Envelope>`;
async function soap(url, xml) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/soap+xml; charset=utf-8' }, body: xml, signal: AbortSignal.timeout(8000) });
  const t = await r.text(); if (!r.ok && !/<[^>]*Envelope/.test(t)) throw new Error('ONVIF HTTP ' + r.status); return t;
}
const parseProfiles = x => [...x.matchAll(/<[\w]*:?Profiles[^>]*\btoken="([^"]+)"/g)].map(m => m[1]);
const parseUri = x => { const m = /<[\w]*:?Uri>([^<]+)<\/[\w]*:?Uri>/.exec(x); return m ? m[1].replace(/&amp;/g, '&') : null; };
async function probe({ host, port = 80, user, pass }) {
  const h = header(user, pass), base = `http://${host}:${port}`;
  let lastErr;
  for (const path of ['/onvif/media_service', '/onvif/Media', '/onvif/device_service']) {
    try {
      const px = await soap(base + path, env(h, '<trt:GetProfiles/>'));
      const tokens = parseProfiles(px); if (!tokens.length) { lastErr = new Error('нет профилей (проверьте логин/пароль ONVIF)'); continue; }
      const out = [];
      for (const tk of tokens.slice(0, 4)) {
        const ux = await soap(base + path, env(h, `<trt:GetStreamUri><trt:StreamSetup><tt:Stream>RTP-Unicast</tt:Stream><tt:Transport><tt:Protocol>RTSP</tt:Protocol></tt:Transport></trt:StreamSetup><trt:ProfileToken>${esc(tk)}</trt:ProfileToken></trt:GetStreamUri>`));
        const uri = parseUri(ux); if (uri) out.push({ profile: tk, uri: withAuth(uri, user, pass) });
      }
      if (out.length) return out;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('ONVIF не ответил');
}
function withAuth(uri, user, pass) { if (!user || /@/.test(uri.split('/')[2] || '')) return uri; return uri.replace('rtsp://', `rtsp://${encodeURIComponent(user)}:${encodeURIComponent(pass || '')}@`); }
module.exports = { probe, parseProfiles, parseUri, header };
