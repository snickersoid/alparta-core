'use strict';
// Payment provider registry. pay.js talks to the gateway only through the object returned by get().
// PAY_PROVIDER selects the implementation (default: yookassa). To add a gateway, register a factory
// that returns an object implementing every method listed in REQUIRED.
const REQUIRED = ['createPayment', 'getPayment', 'createRefund', 'getRefund', 'receipt', 'ipAllowed', 'methodTitle'];
const providers = { yookassa: () => require('./yookassa') };

function assertProvider(name, impl) {
  const missing = REQUIRED.filter(k => !impl || typeof impl[k] !== 'function');
  if (missing.length) throw new Error('payment provider ' + name + ' lacks: ' + missing.join(', '));
  return impl;
}

function register(name, factory) { providers[String(name)] = factory; }

function get(name) {
  name = String(name || process.env.PAY_PROVIDER || 'yookassa');
  if (!providers[name]) throw new Error('unknown payment provider: ' + name);
  return assertProvider(name, providers[name]());
}

module.exports = { REQUIRED, get, register, assertProvider };
