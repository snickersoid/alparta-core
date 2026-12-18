// Two languages on alparta.ru: Russian and English. The default language comes from the browser
// (Russian if it is in the browser language list or the language is from the CIS); the RU/EN button changes it and stores it in the al_lang cookie.
// Pages are written in Russian; for English the finished HTML is translated using the i18n_en.json dictionary (phrase -> translation).
// Phrases left untranslated are written to data/i18n_missing.txt - they need to be added to the dictionary.
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');

const MAP_FILE = path.join(__dirname, 'i18n_en.json');
const MISS_FILE = path.join(__dirname, 'data', 'i18n_missing.txt');
const als = new AsyncLocalStorage();
let MAP = {}, RE = null, mapAt = 0, BUCKETS = null;
const CYR_RE = /[А-Яа-яЁё]/;
const CYR = 'А-Яа-яЁё';
function load() {
  try { const st = fs.statSync(MAP_FILE); if (st.mtimeMs === mapAt) return; mapAt = st.mtimeMs; MAP = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8')); } catch (e) { console.error('[i18n]', e.message); return; }
  const keys = Object.keys(MAP).filter(k => k.trim() && MAP[k]).sort((a, b) => b.length - a.length);
  // fast phrase lookup by first letter (same rule as the regular expression: the longest phrase from the left edge wins)
  const B = new Map();
  for (const k of keys) { const c = k[0]; if (!B.has(c)) B.set(c, []); B.get(c).push(k); }
  BUCKETS = B;
  RE = new RegExp(keys.map(k => (new RegExp('^[' + CYR + ']').test(k) ? '(?<![' + CYR + '])' : '') + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (new RegExp('[' + CYR + ']$').test(k) ? '(?![' + CYR + '])' : '')).join('|'), 'g');
}
load();
setInterval(load, 30e3).unref();

const missing = new Set();
function noteMissing(s) {
  if (missing.size > 2000) return;
  const runs = s.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').match(new RegExp('[^<>"\']*[' + CYR + ']{2,}[^<>"\']*', 'g')) || [];
  const fresh = runs.map(r => r.trim()).filter(r => r && r.length < 300 && !missing.has(r));
  if (!fresh.length) return;
  fresh.forEach(r => missing.add(r));
  fs.appendFile(MISS_FILE, fresh.join('\n') + '\n', () => {});
}
// translate a string (HTML, email text, error message)
function tr(s) {
  if (!RE || typeof s !== 'string' || !CYR_RE.test(s)) return s;
  if (!BUCKETS) return s.replace(RE, m => MAP[m]);
  // walk the string: at each position try phrases starting with that letter (longest first);
  // a phrase that starts or ends with a Cyrillic letter must not be a piece of a longer word
  let out = '', last = 0, i = 0;
  const n = s.length;
  while (i < n) {
    const list = BUCKETS.get(s[i]);
    let hit = null;
    if (list) {
      for (const k of list) {
        if (!s.startsWith(k, i)) continue;
        if (CYR_RE.test(k[0]) && i > 0 && CYR_RE.test(s[i - 1])) continue;
        if (CYR_RE.test(k[k.length - 1]) && i + k.length < n && CYR_RE.test(s[i + k.length])) continue;
        hit = k; break;
      }
    }
    if (hit) { out += s.slice(last, i) + MAP[hit]; i += hit.length; last = i; } else i++;
  }
  return out + s.slice(last);
}
// Translating a large page with a single regular expression of 1,100+ phrases took up to 3-4 s (the English home page opened in 4.8 s).
// The finished translation is cached by a fingerprint of the Russian HTML: identical pages are translated once until the dictionary changes.
const TRC = new Map(); let trcMap = 0;
function trPage(html, req) {
  if (trcMap !== mapAt) { TRC.clear(); trcMap = mapAt; }
  const key = require('crypto').createHash('sha1').update(html).digest('base64') + (req && req.enUrl ? ':en' : '');
  const hit = TRC.get(key);
  if (hit) return hit;
  const out = trPageRaw(html, req);
  if (TRC.size >= 200) TRC.delete(TRC.keys().next().value);
  TRC.set(key, out);
  return out;
}
function trPageRaw(html, req) {
  let s = tr(html).replace(/<html lang=ru>/, '<html lang=en>').replace('content=ru_RU', 'content=en_US').replace(/\/site\.js\?v=/g, '/site.js?lang=en&v=')
    .replace(/(\/widget\.js")( data-key=)/g, '$1 data-lang="en"$2')   // consultant widget in English
    .replace(/>(\d+),(\d)<\/span> million/g, '>$1.$2</span> million');   // 7,3 mln -> 7.3 million
  if (req && req.enUrl) s = enLinks(s);
  noteMissing(s);
  return s;
}

// browser language: Russian if it is in the list or a CIS language comes first; otherwise English
const RU_LIKE = ['ru', 'uk', 'be', 'kk', 'uz', 'ky', 'tg', 'hy', 'az', 'tk'];
function fromBrowser(req) {
  const al = String(req.headers['accept-language'] || '').toLowerCase();
  if (!al) return 'ru';
  const langs = al.split(',').map(x => x.trim().slice(0, 2));
  if (langs.includes('ru') || RU_LIKE.includes(langs[0]) || langs[0] === '*') return 'ru';
  return 'en';
}
const pick = req => { const c = req.cookies && req.cookies.al_lang; return c === 'en' || c === 'ru' ? c : fromBrowser(req); };

// Public landing pages have their own English addresses - /en/... (for search engines: hreflang, canonical, sitemap).
// The language of such pages is set by the address, not the cookie. The al_lang cookie and ?hl= remain only for the account area and service pages.
// /zapchasti and /data are not included here (a separate module handles them).
const PUB = /^\/(abcp|assistant|autopilot|news(\/[a-z0-9-]+)?|changelog)?$/;
const isPub = p => PUB.test(p);
// Partner pages are Russian only: no word-by-word translation, no EN switcher and no data-lang="en" on the consultant widget.
// /en/partners... leads to the Russian address, ?hl= is removed. The al_lang cookie is not changed.
const RU_ONLY = /^\/(partners(\/(blogers|oferta))?|oferta|privacy|requisites|payment|video)\/?$/;   // also /video (Russian clip); legal pages and requisites are Russian only
const isRuOnly = p => RU_ONLY.test(p);
const BOT_UA = /bot|crawl|spider|slurp|preview|lighthouse|facebookexternalhit/i;
// links inside an English public page lead to English addresses
function enLinks(html) {
  return html.replace(/(href=)(["']?)(\/(?!\/)[^"'\s>]*)/g, (m, a, q, u) => {
    const i = u.search(/[?#]/), p = i < 0 ? u : u.slice(0, i), rest = i < 0 ? '' : u.slice(i);
    if (p.startsWith('/en/') || p === '/en' || !isPub(p)) return m;
    return a + q + '/en' + (p === '/' ? '/' : p) + rest;
  });
}
const enPath = p => '/en' + (p === '/' ? '/' : p);
const withQs = req => (req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '');

// switcher: RU / EN, link ?hl=
const switcher = (lang, url, cls) => { const to = lang === 'en' ? 'ru' : 'en', u = url.replace(/([?&])hl=(ru|en)&?/, '$1').replace(/[?&]$/, ''); return `<a class="${cls}" rel=nofollow href="${u}${u.includes('?') ? '&' : '?'}hl=${to}" title="${to === 'en' ? 'English' : 'Русский'}" style="font-weight:700;letter-spacing:.04em" hreflang=${to}>${to.toUpperCase()}</a>`; };
// on a public page - a direct link to the page in the other language
const switcherPub = (lang, p, cls) => { const to = lang === 'en' ? 'ru' : 'en'; return `<a class="${cls}" href="${to === 'en' ? enPath(p) : p}" title="${to === 'en' ? 'English' : 'Русский'}" style="font-weight:700;letter-spacing:.04em" hreflang=${to} data-ev=lang_${to}>${to.toUpperCase()}</a>`; };
function addSwitcher(html, lang, url, pubPath) {
  if (pubPath && html.includes('<div class=act>')) return html.replace('<div class=act>', '<div class=act>' + switcherPub(lang, pubPath, 'btn ghost sm'));
  if (html.includes('<div class=act>')) return html.replace('<div class=act>', '<div class=act>' + switcher(lang, url, 'btn ghost sm'));
  if (html.includes('<div class=r>')) return html.replace('<div class=r>', '<div class=r>' + switcher(lang, url, 'muted'));
  if (html.includes('<div class=authcard>')) return html.replace('<div class=authcard>', '<div class=authcard><div style="text-align:right;margin:-6px -4px 0 0">' + switcher(lang, url, 'muted') + '</div>');
  return html;
}
// public page: ru, en and x-default point to clean addresses; canonical and og:url use their own language
function hreflangPub(html, p, lang, base) {
  const ru = base + p, en = base + enPath(p);
  let s = html.replace('</head>', `<link rel=alternate hreflang=ru href="${ru}"><link rel=alternate hreflang=en href="${en}"><link rel=alternate hreflang=x-default href="${ru}"></head>`);
  if (lang === 'en') s = s.replace(/<link rel=canonical href="[^"]*">/, `<link rel=canonical href="${en}">`).replace(/(<meta property=og:url content=")[^"]*(")/, `$1${en}$2`);
  return s;
}
function hreflang(html, req, base) {
  return html;   // ?hl=ru/en answer with 302 (language by cookie) - Google treated hreflang pointing at them as an error; these pages have no separate English addresses
  const u = req.originalUrl.replace(/([?&])hl=(ru|en)&?/, '$1').replace(/[?&]$/, ''), j = u.includes('?') ? '&' : '?';
  return html.replace('</head>', `<link rel=alternate hreflang=ru href="${base}${u}${j}hl=ru"><link rel=alternate hreflang=en href="${base}${u}${j}hl=en"></head>`);
}

function middleware(base) {
  return (req, res, next) => {
    const setLang = l => { if ((req.cookies && req.cookies.al_lang) !== l) res.cookie('al_lang', l, { maxAge: 365 * 864e5, sameSite: 'lax', secure: base.startsWith('https') }); };
    const qs = u => u.replace(/([?&])hl=(ru|en)&?/, '$1').replace(/[?&]$/, '');
    const get = req.method === 'GET' || req.method === 'HEAD';
    const hl = req.query && req.query.hl;
    // /ru - old short link from posts: the Russian home page; /en - the English one
    if (get && /^\/ru\/?$/.test(req.path)) { setLang('ru'); return res.redirect(301, '/'); }
    if (get && req.path === '/en') { setLang('en'); return res.redirect(301, '/en/' + withQs(req)); }
    let pubPath = null, lang, ruOnly = false;
    const enm = /^\/en(\/.*)$/.exec(req.path);
    if (isRuOnly(req.path) || (enm && isRuOnly(enm[1]))) {
      if (get && (enm || hl === 'en' || hl === 'ru')) return res.redirect(301, qs(enm ? req.originalUrl.slice(3) : req.originalUrl) || '/partners');
      ruOnly = true; lang = 'ru';
    } else if (enm && isPub(enm[1]) && !(enm[1] === '/assistant' && req.query.embed)) {
      // English address of a public page: the same page, language by address
      pubPath = enm[1]; lang = 'en'; req.enUrl = true;
      if (get && (hl === 'ru' || hl === 'en')) { setLang(hl); return res.redirect(301, hl === 'ru' ? (qs(req.originalUrl.slice(3)) || '/') : qs(req.originalUrl)); }
      if (get) setLang('en');
      req.url = req.url.slice(3) || '/';
    } else if (isPub(req.path) && !(req.path === '/assistant' && req.query.embed)) {
      pubPath = req.path; lang = 'ru';
      // old ?hl= links -> permanent addresses (301)
      if (get && (hl === 'en' || hl === 'ru')) {
        setLang(hl); const u = qs(req.originalUrl) || '/';
        return res.redirect(301, hl === 'en' ? '/en' + (u.startsWith('/?') || u === '/' ? '/' + u.slice(1) : u) : u);
      }
      // first visit with an English browser (no cookie, not a bot) -> English version
      if (get && !(req.cookies && req.cookies.al_lang) && fromBrowser(req) === 'en' && !BOT_UA.test(req.headers['user-agent'] || '')) return res.redirect(302, enPath(req.path) + withQs(req));
      if (get && req.cookies && req.cookies.al_lang === 'en') setLang('ru');
    } else if (get && enm) {
      // /en/ before a non-public address (catalog, account): the same page in English by cookie
      setLang('en'); return res.redirect(302, enm[1] + withQs(req));
    } else {
      // account and service pages: language by cookie, as before
      if ((hl === 'en' || hl === 'ru') && get) { setLang(hl); return res.redirect(302, qs(req.originalUrl) || '/'); }
      lang = pick(req);
    }
    req.lang = lang;
    res.setHeader('Vary', pubPath ? 'Cookie' : 'Accept-Language, Cookie');
    const send = res.send.bind(res), json = res.json.bind(res);
    res.send = body => {
      if (ruOnly) return send(body);
      if (typeof body === 'string' && /^\s*<!doctype html/i.test(body)) {
        // the /zapchasti and /data catalog is translated and cached on disk by itself (seo.js) and gets a marker at the end - do not translate twice
        if (lang === 'en' && !body.endsWith('<!--i18n:done-->')) body = trPage(body, req);
        body = pubPath ? hreflangPub(addSwitcher(body, lang, req.originalUrl, pubPath), pubPath, lang, base) : hreflang(addSwitcher(body, lang, req.originalUrl), req, base);
      } else if (lang === 'en' && typeof body === 'string' && /^\s*</.test(body)) body = tr(body);
      return send(body);
    };
    res.json = o => {
      if (lang === 'en' && o && typeof o === 'object') for (const k of ['error', 'message', 'msg', 'note']) if (typeof o[k] === 'string') o[k] = tr(o[k]);
      return json(o);
    };
    als.run({ lang }, next);
  };
}
// site.js in English: the same file, translated strings
function siteJs(dir) {
  let cache = null, at = 0;
  return (req, res, next) => {
    if (req.query.lang !== 'en') return next();
    const f = path.join(dir, 'site.js'), st = fs.statSync(f);
    if (!cache || st.mtimeMs !== at || mapAt !== cache.map) { cache = { body: tr(fs.readFileSync(f, 'utf8')).replace(/'ru-RU'/g, "'en-US'"), map: mapAt }; at = st.mtimeMs; }
    res.type('application/javascript').setHeader('Cache-Control', 'public, max-age=604800');
    res.send(cache.body);
  };
}
const cur = () => (als.getStore() || {}).lang || 'ru';
module.exports = { trPage, mapVer: () => mapAt, middleware, siteJs, tr, cur, isPub };
