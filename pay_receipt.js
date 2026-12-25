'use strict';
// Data for the receipt page in the cabinet, built from what the payment row stored when the gateway payment was created.
function maskContact(c) {
  c = String(c || '');
  if (c.includes('@')) { const [n, d] = c.split('@'); return n.slice(0, 1) + '***@' + d; }
  const digits = c.replace(/\D/g, '');
  return digits ? '***' + digits.slice(-4) : '';
}

function view(row) {
  let rc = {};
  try { rc = JSON.parse(row.receipt_json || '{}') || {}; } catch { rc = {}; }
  const cust = rc.customer || {};
  const items = (rc.items || []).map(i => ({ name: String(i.description || ''), qty: Number(i.quantity || 1), sum: Number(i.amount && i.amount.value || 0) }));
  return {
    number: row.id, uid: row.uid, date: row.paid_at || row.created_at, total: Number(row.amount), refunded: Number(row.refunded || 0),
    method: row.method_title || '', fiscal: row.receipt_status || null, customer: maskContact(cust.email || cust.phone), items,
  };
}

// A receipt exists only for a paid order (also after a refund); the owner and admins may open it.
function canView(row, user, isAdmin) {
  return !!row && ['succeeded', 'refunded'].includes(row.status) && (row.user_id === user.id || !!isAdmin);
}

module.exports = { maskContact, view, canView };
