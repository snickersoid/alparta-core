// English catalog texts: an LLM translates card and section texts (and the part name) -> column txt_en.
// Russian stays primary; the English page version uses txt_en, the rest is translated via the i18n_en.json dictionary.
// Run: node seo_en.js [how many per run=800]
const fs = require('fs'), path = require('path');
const Database = require('better-sqlite3');
const H = require('./seo_hubs');
const { deepseek } = require('./seo_build');
const db = new Database(path.join(__dirname, 'data', 'alparta.db'), { timeout: 30000 });
H.initHubs(db);
const MAX = Number(process.argv[2] || 800);
const log = (...a) => console.log('[en]', new Date().toISOString().slice(11, 19), ...a);

const prompt = obj => `Translate this JSON from Russian into natural English for an auto parts catalog (ALPARTA). Keep part numbers, brand and car model names as they are.
Use standard English auto parts terms (oil filter, brake pads, spark plug, timing belt kit, wiper blade...). Keep the same JSON keys and structure. Return only JSON.
${JSON.stringify(obj)}`;

(async () => {
  const jobs = [
    ...db.prepare(`SELECT 'p' k, slug, name, txt FROM seo_parts WHERE status='published' AND txt_en IS NULL`).all(),
    ...db.prepare(`SELECT 'h' k, kind, slug, txt FROM seo_hubs WHERE status='published' AND txt IS NOT NULL AND txt_en IS NULL`).all(),
  ].slice(0, MAX);
  let done = 0, fail = 0;
  const work = async () => {
    for (let j; (j = jobs.shift());) {
      const t = JSON.parse(j.txt || '{}');
      const src = { ...(j.k === 'p' ? { name: j.name } : {}), intro: t.intro, usage: t.usage, tips: t.tips, body: t.body, faq: t.faq, meta: t.meta };
      for (const k of Object.keys(src)) if (src[k] == null) delete src[k];
      try {
        const en = await deepseek(prompt(src), 0.3);
        if (!en.intro || /[а-яё]{4}/i.test(JSON.stringify(en).replace(/"name":"[^"]*"/, ''))) throw new Error('перевод неполный');
        if (j.k === 'p') db.prepare(`UPDATE seo_parts SET txt_en=? WHERE slug=?`).run(JSON.stringify(en), j.slug);
        else db.prepare(`UPDATE seo_hubs SET txt_en=? WHERE kind=? AND slug=?`).run(JSON.stringify(en), j.kind, j.slug);
        done++;
      } catch (e) { fail++; if (fail < 10) log('ошибка', j.slug, e.message.slice(0, 100)); }
    }
  };
  await Promise.all([1, 2, 3, 4, 5, 6].map(work));
  log('переведено:', done, '| ошибок:', fail);
})();
