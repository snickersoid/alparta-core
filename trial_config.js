'use strict';
// Single source of truth for trial lengths across products.
// A trial that started before UNIFIED_FROM keeps its legacy length (grandfathering):
// nobody is cut off or re-opened by the change. Set TRIAL_UNIFIED=0 to restore legacy lengths for new trials.
const DAY = 864e5;
const DAYS = Math.max(1, Math.round(Number(process.env.TRIAL_DAYS) || 3));
const LEGACY = { consultant: 3, data: 3, catalog: 7 };
const FROM = Date.parse(process.env.TRIAL_UNIFIED_FROM || '2026-12-18T12:30:00Z');
const ENABLED = process.env.TRIAL_UNIFIED !== '0';
const UNIFIED = ['consultant', 'data', 'catalog'];   // products already switched to the unified length

// Trial length in days for a product; startedAt (ms) is optional, absent means "starting now".
function daysFor(product, startedAt) {
  if (!ENABLED || !UNIFIED.includes(product)) return LEGACY[product];
  if (startedAt != null && startedAt < FROM) return LEGACY[product];
  return DAYS;
}

// How many days before the end the reminder is sent: 1 day for every trial (3-day trials: reminder on the last day, then the end notice).
function soonLeadDays() { return 1; }

module.exports = { DAY, DAYS, LEGACY, FROM, daysFor, soonLeadDays };
