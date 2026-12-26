'use strict';
// One status vocabulary for every product that goes through the online payment path.
// Gateway payment statuses and invoice statuses are mapped to: created, pending, paid, canceled, refunded, failed.
const MAPS = {
  payments: { new: 'created', pending: 'pending', waiting_for_capture: 'pending', succeeded: 'paid', canceled: 'canceled', refunded: 'refunded', error: 'failed' },
  invoices: { issued: 'pending', paid: 'paid', cancelled: 'canceled' },
};
const FINAL = ['paid', 'canceled', 'refunded'];
// Allowed moves between unified statuses; a refund is only reachable from paid, nothing leaves refunded or canceled.
const NEXT = { created: ['pending', 'paid', 'canceled', 'failed'], pending: ['paid', 'canceled', 'failed'], paid: ['refunded'], canceled: [], refunded: [], failed: ['pending', 'paid', 'canceled'] };

// kind: 'payments' (default) or 'invoices'; returns null for an unknown status.
function unify(status, kind) {
  const m = MAPS[kind || 'payments'];
  return m && Object.prototype.hasOwnProperty.call(m, status) ? m[status] : null;
}
function isFinal(status, kind) { return FINAL.includes(unify(status, kind)); }
function canMove(from, to) { const a = NEXT[from]; return !!a && (from === to || a.includes(to)); }

module.exports = { MAPS, FINAL, NEXT, unify, isFinal, canMove };
