'use strict';
// Retry safety for crediting a paid order. When activation is run again for the same gateway payment
// (admin re-sync, a crash between the ledger insert and the final update), the ledger must not get a second row.
// Enabled with PAY_CREDIT_GUARD=1; with the flag off the call is a plain pass-through.
function findRecorded(db, row) {
  if (!row || !row.yk_id) return null;
  return db.prepare('SELECT id FROM client_payments WHERE user_id=? AND note LIKE ? ORDER BY id LIMIT 1').get(row.user_id, '%' + row.yk_id + '%') || null;
}

// partners must expose recordPayment(fields, by); returns the ledger record, or { id, dup: true } for an existing one.
function recordOnce({ db, partners, row, args, by, enabled }) {
  if (enabled) {
    const ex = findRecorded(db, row);
    if (ex) return { id: ex.id, dup: true };
  }
  return partners.recordPayment(args, by);
}

module.exports = { findRecorded, recordOnce };
