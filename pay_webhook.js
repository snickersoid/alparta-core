'use strict';
// Validation helpers for the gateway notification endpoint. No I/O here, so the rules are unit-testable.
// The notification body is never trusted: only the event name and the object id are used, and the object is re-fetched by pay.js.
const ID_RE = /^[\w-]{8,64}$/, EVENT_RE = /^(payment|refund)\./;
// Notes written to yk_events once an event was fully processed; only these make a later repeat skippable.
const SETTLED = ['succeeded', 'canceled', 'refunded'];

function parse(body) {
  const b = body && typeof body === 'object' ? body : {};
  return { ev: String(b.event || '').slice(0, 40), id: String(b.object && b.object.id || '').slice(0, 64) };
}

// -> { ok: true, ev, id } or { ok: false, status, note, ev, id }
function check({ body, ip, local, ipCheck, ipAllowed }) {
  const { ev, id } = parse(body);
  if (!local && ipCheck && !ipAllowed(ip)) return { ok: false, status: 403, note: 'source IP not allowed', ev, id };
  if (!ID_RE.test(id) || !EVENT_RE.test(ev)) return { ok: false, status: 400, note: 'malformed notification', ev, id };
  return { ok: true, ev, id };
}

// True when the same event for the same object was already settled recently (YK_WEBHOOK_DEDUP=1, window YK_WEBHOOK_DEDUP_SEC).
// The skip only saves a gateway round trip: applying a payment is idempotent anyway.
function isReplay(db, ev, id, env) {
  env = env || process.env;
  if (env.YK_WEBHOOK_DEDUP !== '1') return false;
  const sec = Math.max(5, Math.min(86400, Number(env.YK_WEBHOOK_DEDUP_SEC) || 600));
  const marks = SETTLED.map(() => '?').join(',');
  try {
    return !!db.prepare("SELECT 1 FROM yk_events WHERE event=? AND obj_id=? AND ok=1 AND note IN (" + marks + ") AND at > datetime('now', ?) LIMIT 1").get(ev, id, ...SETTLED, '-' + sec + ' seconds');
  } catch { return false; }
}

module.exports = { parse, check, isReplay, SETTLED };
