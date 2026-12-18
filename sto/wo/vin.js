'use strict';
// ALPARTA Auto Shop · VIN and body (frame) number decoding for an order. We invent nothing: not in the databases - ok:false, "enter manually".
// Sources (in order of reliability for a given number):
//   1) vin_data.vin (exact factory VIN of several makes) - model, engine, transmission, body, year;
//   2) vin_data.vin_rule (rules: body number ranges of several makes + VIN masks of several makes);
//   3) catalog service /parts/vin (model/generation/modifications by WMI, VIN statistics and body code);
//   4) NHTSA vPIC (fallback, only for a 17-character VIN: engine, body, transmission of US-market cars).
// Access to the database is a separate read-only role (SELECT on 2 tables), parameters in data/sto_vin_db.json.
// Auto shop client data never goes there: only the VIN/body number itself leaves.
const fs = require('fs');
const path = require('path');

const ROOT = process.env.STO_ROOT || path.join(__dirname, '..', '..');
const DB_CFG = process.env.STO_VIN_DB_FILE || path.join(ROOT, 'data', 'sto_vin_db.json');
const SVC_URL = process.env.STO_VIN_URL || '';
const SVC_TOKEN_FILE = process.env.STO_VIN_TOKEN_FILE || '';
const USE_NHTSA = process.env.STO_VIN_NHTSA !== '0';

const LOOK = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', У: 'Y', Х: 'X' };
const latin = s => String(s || '').toUpperCase().replace(/[АВЕКМНОРСТУХ]/g, c => LOOK[c]);
const isVin = s => /^[A-HJ-NPR-Z0-9]{17}$/.test(s);
const FRAME_RE = /^([A-Z]{1,4}\d{1,3}[A-Z]{0,3}\d?[A-Z]?)[\s-]+(\d{4,8})$/;
// -> { kind: 'vin'|'frame', vin: as stored, norm: letters and digits only } or null
function parse(raw) {
  const s = latin(String(raw || '').trim());
  if (!s) return null;
  const compact = s.replace(/[\s-]/g, '');
  if (isVin(compact)) return { kind: 'vin', vin: compact, norm: compact };
  const m = FRAME_RE.exec(s.replace(/[_.]+/g, '-'));
  if (m) return { kind: 'frame', vin: m[1] + '-' + m[2], norm: m[1] + m[2], code: m[1], serial: m[2] };
  return null;
}
const normKey = s => latin(s).replace(/[^A-Z0-9]/g, '');

const ACR = new Set(['BMW', 'GAZ', 'UAZ', 'VAZ', 'KIA', 'MG', 'DAF', 'MAN', 'GMC', 'RAM', 'ZAZ', 'MINI', 'SEAT', 'RAV', 'CX', 'BYD', 'JAC', 'SUV']);
const titleWord = w => /\d/.test(w) && /^[A-Z0-9]+$/.test(w) && w.length <= 4 ? w : ACR.has(w) || (w.length <= 2 && /^[A-Z]+$/.test(w)) ? w : w.charAt(0) + w.slice(1).toLowerCase();
const MAKE_ALIAS = { VW: 'Volkswagen', MERCEDES: 'Mercedes-Benz', 'MERCEDES BENZ': 'Mercedes-Benz', 'HYUNDAI/KIA': 'Hyundai', LAND: 'Land Rover' };
const title = s => { s = String(s || '').trim(); if (!s) return ''; if (/[а-яё]/i.test(s) || /[a-z]/.test(s)) return s; return s.split(/(\s+|-)/).map(x => /^[\s-]+$/.test(x) ? x : titleWord(x)).join(''); };
const BODY_WORDS = /\s+(?:Saloon|Sedan|Hatchback|Hatch|Estate|Wagon|Touring|VAN|Van|Coupe|Cabrio|Cabriolet|Convertible|Liftback|универсал|седан|хэтчбек|купе)\b.*$/i;
// «MARK X II (GRX13_)» -> «MARK X»; «RAV 4 IV (_A4_)» -> «RAV 4»; «GOLF V (1K1)» -> «GOLF»; «COROLLA Saloon (_E15_)» -> «COROLLA»
function cleanModel(model, generation) {
  const m = String(model || '').trim(), g = String(generation || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  if (g && m && g.toUpperCase().startsWith(m.toUpperCase()) && g.length > m.length) {
    const t = g.replace(BODY_WORDS, '').replace(/\s+-\s*$/, '').trim().split(/\s+/), n = m.split(/\s+/).length;
    if (t.length > n && /^[IVX]{1,4}$/.test(t[t.length - 1])) t.pop();
    const x = t.join(' ');
    if (x.toUpperCase().startsWith(m.toUpperCase())) return x;
  }
  return m;
}
const BODY_RU = [[/hatch/i, 'хэтчбек'], [/saloon|sedan/i, 'седан'], [/estate|wagon|touring/i, 'универсал'], [/coupe/i, 'купе'], [/cabrio|convertible|roadster/i, 'кабриолет'], [/pick-?up|truck/i, 'пикап'], [/sport utility|suv|crossover/i, 'внедорожник / кроссовер'], [/minivan|mpv|multipurpose/i, 'минивэн'], [/^bus$|minibus/i, 'микроавтобус'], [/^van$/i, 'фургон'], [/liftback/i, 'лифтбек']];
const bodyRu = s => { s = String(s || '').trim(); if (!s) return ''; if (/[а-яё]/i.test(s)) return s.toLowerCase(); const f = BODY_RU.find(([re]) => re.test(s)); return f ? f[1] : (s.length > 2 ? s : ''); };
// transmission: "AT/4F", "Automatic U140F (A)", "MANUAL PK6 (M)", "MT", "CVT"
function gearboxRu(s) {
  s = String(s || '').trim(); if (!s || /^serial$/i.test(s)) return '';
  const x = s.toUpperCase();
  if (/CVT|ВАРИАТОР|CONTINUOUS/.test(x)) return 'вариатор';
  if (/DCT|DSG|DUAL|SEQUENTIAL|ROBOT|РОБОТ/.test(x)) return 'робот';
  if (/^AT\b|^A\/T|AUTOMATIC|^A-|АКПП|\(A\)/.test(x) || /^AT/.test(x)) return 'автомат (АКПП)';
  if (/^MT\b|^M\/T|MANUAL|МКПП|\(M\)/.test(x) || /^MT/.test(x)) return 'механика (МКПП)';
  return /^[A-Z0-9/ ().-]{1,12}$/.test(x) ? 'КПП ' + s : '';
}
const clean = s => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return /^(?:-|null|n\/a)$/i.test(s) ? '' : s; };

// ---------- database access (read-only) ----------
let pool = null, poolTried = 0;
function getPool() {
  if (pool) return pool;
  if (Date.now() - poolTried < 30000) return null; poolTried = Date.now();
  try {
    const cfg = JSON.parse(fs.readFileSync(DB_CFG, 'utf8')); const { Pool } = require('pg');
    pool = new Pool({ host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.database, max: 3, idleTimeoutMillis: 60000, connectionTimeoutMillis: 5000, statement_timeout: 8000 });
    pool.on('error', e => console.error('[sto/wo vin] pg', e.message));
  } catch (e) { pool = null; }
  return pool;
}
async function dbQuery(sql, args) { const p = getPool(); if (!p) return null; try { return (await p.query(sql, args)).rows; } catch (e) { console.error('[sto/wo vin] db:', e.message); return null; } }

async function epcExact(vin) {
  const rows = await dbQuery('SELECT brand, model, modification, engine, gearbox, body, year FROM vin_data.vin WHERE vin=$1 ORDER BY source_id LIMIT 6', [vin]);
  return rows && rows.length ? rows : null;
}
function maskRegex(mask) { return new RegExp('^' + String(mask).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/[*_?%]/g, '.')); }
async function epcRules(p) {
  const out = [];
  if (p.kind === 'frame') {   // "GD1 1500001-1699999": body code + factory number range
    const code = p.code, rows = await dbQuery('SELECT brand, vin_mask, model, modification, engine, gearbox, body, year_from, year_to FROM vin_data.vin_rule WHERE vin_mask LIKE $1 LIMIT 800', [code + ' %']);   // LIKE, not a range: en_US collation ignores the space
    const n = parseInt(p.serial, 10);
    for (const r of rows || []) { const m = /^(\S+)\s+(\d+)-(\d+)$/.exec(r.vin_mask); if (m && m[1] === code && n >= parseInt(m[2], 10) && n <= parseInt(m[3], 10)) out.push(Object.assign({ spec: 100 }, r)); }
    return rows === null ? null : out;
  }
  const wmi = p.vin.slice(0, 3), rows = await dbQuery("SELECT brand, vin_mask, model, modification, engine, gearbox, body, year_from, year_to FROM vin_data.vin_rule WHERE vin_mask LIKE $1 AND vin_mask NOT LIKE '% %' LIMIT 40000", [wmi + '%']);
  for (const r of rows || []) { let re; try { re = maskRegex(r.vin_mask); } catch { continue; } if (re.test(p.vin)) out.push(Object.assign({ spec: String(r.vin_mask).replace(/[*_?%]/g, '').length }, r)); }
  if (rows === null) return null;
  const top = out.reduce((m, r) => Math.max(m, r.spec), 0);
  return out.filter(r => r.spec >= top - 1);
}

// ---------- catalog service ----------
async function svc(p) {
  if (!SVC_URL) return null;
  let token = process.env.STO_VIN_TOKEN || ''; if (!token && SVC_TOKEN_FILE) { try { token = fs.readFileSync(SVC_TOKEN_FILE, 'utf8').trim(); } catch { } }
  if (!token) return null;
  const u = new URL(SVC_URL + '/parts/vin'); u.searchParams.set('token', token); u.searchParams.set('vin', p.vin); u.searchParams.set('limit', '0');
  try { const r = await fetch(u, { signal: AbortSignal.timeout(12000) }); const j = await r.json(); return j && j.ok ? j : null; } catch (e) { console.error('[sto/wo vin] каталог 87:', e.message); return null; }
}
// ---------- NHTSA (fallback; VIN only) ----------
async function nhtsa(vin) {
  if (!USE_NHTSA) return null;
  try {
    const r = await fetch('https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/' + encodeURIComponent(vin) + '?format=json', { signal: AbortSignal.timeout(8000) });
    const d = ((await r.json()).Results || [])[0]; if (!d || !clean(d.Make) || !clean(d.Model)) return null; return d;
  } catch (e) { return null; }
}
function nhtsaTrans(d) {
  const s = clean(d && d.TransmissionStyle), sp = clean(d && d.TransmissionSpeeds); if (!s) return '';
  const g = gearboxRu(s); return g ? g + (sp ? ', ' + sp + ' ст.' : '') : '';
}
function nhtsaEngine(d) {
  if (!d) return '';
  const l = Number(d.DisplacementL), hp = Number(d.EngineHP), fuel = { Gasoline: 'бензин', Diesel: 'дизель', Electric: 'электро', 'Flexible Fuel Vehicle (FFV)': 'бензин/этанол' }[clean(d.FuelTypePrimary)] || '';
  return [l ? l.toFixed(1) + ' л' : '', hp ? Math.round(hp) + ' л.с.' : '', fuel, clean(d.EngineModel)].filter(Boolean).join(', ');
}

const cache = new Map();
const uniq = a => [...new Set(a.filter(Boolean))];

// ---------- main function ----------
async function decode(raw, hooks) {
  const p = parse(raw);
  if (!p) return { ok: false, code: 'bad_format', error: 'Это не похоже на VIN (17 знаков латиницей и цифрами, без I, O, Q) или номер кузова (например GRX130-1234567)' };
  const ck = p.norm, hit = cache.get(ck); if (hit && Date.now() - hit.at < 6 * 3600 * 1000) return hit.v;
  const [ex, rules, sv, nh] = await Promise.all([p.kind === 'vin' ? epcExact(p.vin) : null, epcRules(p), svc(p), p.kind === 'vin' ? nhtsa(p.vin) : null]);
  const src = [], res = sv && sv.resolved && sv.resolved.model ? sv.resolved : null, e0 = ex && ex[0] || null;
  const rl = rules || [];
  // model
  const rModels = uniq(rl.map(r => clean(r.model).replace(/\s{2,}/g, ' ')).filter(m => /[A-Za-z0-9]/.test(m)));
  let make = '', model = '', generation = '', confidence = null;
  const svcMake = (res && res.make) || (sv && sv.decoded && sv.decoded.make) || '';
  if (res) { make = res.make; model = cleanModel(res.model, res.generation); generation = res.generation || ''; confidence = res.confidence; src.push('каталог ALPARTA'); }
  if ((!model || confidence < 0.8) && e0 && clean(e0.model)) { make = make || e0.brand; model = clean(e0.model); src.push('ALPARTA VIN data'); }
  else if (!model && rModels.length === 1) { make = make || rl[0].brand; model = rModels[0]; src.push('ALPARTA VIN data'); }
  else if (e0 || rl.length) src.push('ALPARTA VIN data');
  if (!make) make = svcMake || (e0 && e0.brand) || (rl[0] && rl[0].brand) || (nh && clean(nh.Make)) || '';
  if (!model && nh) { model = clean(nh.Model); }
  if (nh) src.push('NHTSA');
  if (!make && !model) {
    const out = { ok: false, code: 'not_found', kind: p.kind, vin: p.vin, error: (p.kind === 'frame' ? 'Номера кузова ' + p.vin : 'VIN ' + p.vin) + ' нет в наших базах — введите марку и модель вручную' };
    if (sv || ex || rules) cache.set(ck, { at: Date.now(), v: out });
    return out;
  }
  // engine, transmission, body
  const engines = uniq([].concat(ex ? ex.map(r => clean(r.engine)) : [], rl.map(r => clean(r.engine))));
  const mods = (sv && sv.mods) || [];
  const modEngines = uniq(mods.map(m => clean(m.engine) + (m.kw ? ', ' + Math.round(m.kw * 1.36) + ' л.с.' : '')));
  let engine = '', engineOptions = [];
  if (engines.length === 1) engine = engines[0]; else if (engines.length > 1) engineOptions = engines;
  if (!engine) { const ne = nhtsaEngine(nh); if (ne) engine = ne; }
  if (!engine && res && res.engine_hint && res.engine_hint.liters && res.engine_hint.liters.length === 1) engine = res.engine_hint.liters[0] + ' л';
  if (!engine && modEngines.length === 1) engine = modEngines[0];
  if (!engine && !engineOptions.length) engineOptions = modEngines.slice(0, 10);
  if (engine) engineOptions = [];
  if (engineOptions.length > 10) engineOptions = engineOptions.slice(0, 10);
  const gbs = uniq([].concat(ex ? ex.map(r => gearboxRu(r.gearbox)) : [], rl.map(r => gearboxRu(r.gearbox))));
  let gearbox = gbs.length === 1 ? gbs[0] : '';
  if (!gearbox) gearbox = nhtsaTrans(nh);
  const bodies = uniq([].concat(ex ? ex.map(r => bodyRu(r.body)) : [], rl.map(r => bodyRu(r.body)), mods.map(m => bodyRu(m.body))));
  let body = bodies.length === 1 ? bodies[0] : '';
  if (!body && nh) body = bodyRu(clean(nh.BodyClass));
  // year
  let year = null, yearHint = '';
  const cand = sv && sv.decoded && sv.decoded.year_candidates || [];
  if (p.kind === 'vin') {
    year = (nh && +nh.ModelYear) || (sv && sv.decoded && sv.decoded.year) || (res && res.year) || (e0 && +e0.year) || null;
    if (!year && rl.length === 1 && rl[0].year_from && rl[0].year_from === rl[0].year_to) year = rl[0].year_from;
    if (year && (year < 1950 || year > new Date().getFullYear() + 1)) year = null;
  } else {   // a body number has no year - only a guideline from the generation production years
    const yr = rl.map(r => [r.year_from, r.year_to].filter(Boolean)).filter(a => a.length);
    if (yr.length && uniq(yr.map(a => a.join('–'))).length === 1) { year = yr[0].length === 1 || yr[0][0] === yr[0][1] ? yr[0][0] : null; yearHint = yr[0].length === 2 && yr[0][0] !== yr[0][1] ? yr[0][0] + '–' + yr[0][1] : ''; }
    if (!year && !yearHint) { const m = sv && sv.models && sv.models.find(x => x.main); if (m && m.years) yearHint = m.years; }
  }
  const altSrc = [].concat(e0 && clean(e0.model) ? [title(clean(e0.model))] : [], ((sv && sv.models) || []).filter(m => m.fits && !m.main).slice(0, 5).map(m => cleanModel(String(m.model).replace(/\s*\(.*$/, ''), m.model)));
  const alt = uniq(altSrc.filter(m => m && m.toUpperCase() !== model.toUpperCase()));
  const modification = uniq([].concat(ex ? ex.map(r => clean(r.modification)) : [], rl.map(r => clean(r.modification)))).slice(0, 4);
  const notes = [];
  if (p.kind === 'frame') notes.push('В номере кузова года нет — ' + (year ? 'год взят из правил базы, проверьте по табличке' : 'введите год вручную' + (yearHint ? ' (поколение выпускалось ' + yearHint + ')' : '')));
  if (confidence != null && confidence < 0.5) notes.push('Модель определена с низкой точностью — проверьте');
  if (!model) notes.push('Модель по номеру в базе не найдена — введите вручную');
  if (!engine) notes.push(engineOptions.length ? 'Двигатель по номеру не однозначен — выберите из вариантов или впишите' : 'Двигатель в базе не найден — введите вручную');
  if (!gearbox) notes.push('КПП в базе не найдена — введите вручную');
  const carClass = hooks && hooks.carClassOf ? hooks.carClassOf(make, model) : null;
  const out = { ok: true, kind: p.kind, vin: p.vin, make: MAKE_ALIAS[String(make).toUpperCase()] || title(make), model: title(model), generation, year, yearHint, engine, engineOptions, body, gearbox, modification, carClass, alt, confidence,
    accuracy: confidence == null ? null : confidence >= 0.8 ? 'высокая' : confidence >= 0.5 ? 'средняя' : 'низкая', sources: uniq(src), notes };
  cache.set(ck, { at: Date.now(), v: out });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return out;
}

module.exports = { decode, parse, normKey, isVin, cleanModel, gearboxRu, bodyRu, title, _cache: cache };
