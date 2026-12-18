'use strict';
// Bot test run without Telegram.
// Usage: node test/run.js            - full scenario
//        node test/run.js "text"    - a single phrase from the owner
//        node test/run.js voice file.ogg - voice message from the owner
// Demo data (fictional) and module stubs: STO_BOT_STUBS=1. LLMs and whisper are real.
process.env.STO_BOT_STUBS = '1';
const path = require('path');
const Database = require(require.resolve('better-sqlite3', { paths: [process.cwd(), __dirname] }));
const migrate = require('../schema');
const { getApis } = require('../apis');
const { createBrain } = require('../brain');
const stt = require('../stt');

const db = new Database(':memory:'); migrate(db);
const brain = createBrain({ db, apis: getApis({}, { stubs: true }) });
const show = (who, replies) => { for (const r of replies) { console.log('BOT> ' + r.text.replace(/\n/g, '\n     ')); if (r.buttons) console.log('     [' + r.buttons.map(row => row.map(b => b.text).join(' | ')).join(']\n     [') + ']'); } return replies; };
let last = [];
async function say(tg, text) { console.log(`\n[${tg === 1 ? 'ВЛАДЕЛЕЦ' : 'МАСТЕР'}] ${text}`); last = show(tg, await brain.onText(tg, text, { name: 'Тест' })); }
async function voice(tg, file) { console.log(`\n[${tg === 1 ? 'ВЛАДЕЛЕЦ' : 'МАСТЕР'}] 🎙 голосовое ${path.basename(file)}`); const t = await stt.transcribe(file); console.log('BOT> 🎙 Распознал: «' + t + '»'); last = show(tg, await brain.onText(tg, t, { name: 'Тест' })); }
async function press(tg, label) {
  const b = [].concat(...last.map(r => (r.buttons || []).flat())).find(x => x.text.includes(label));
  if (!b) { console.log('   (кнопка «' + label + '» не найдена)'); return; }
  console.log(`\n[${tg === 1 ? 'ВЛАДЕЛЕЦ' : 'МАСТЕР'}] нажал «${b.text}»`); last = show(tg, await brain.onCallback(tg, b.data));
}

(async () => {
  const a = process.argv.slice(2);
  if (a[0] === 'voice') { await say(1, '111111'); return voice(1, a[1]); }
  await say(1, '111111');   // login by code
  if (a.length) return say(1, a.join(' '));
  await say(1, 'Привет');
  console.log('\n=== 1. Запись голосом (диктовка на русском -> whisper -> нейросеть) ===');
  const dir = path.join(__dirname, '..', 'test');
  const fs = require('fs');
  const v1 = path.join(dir, 'voice_book.ogg');
  if (fs.existsSync(v1)) { await voice(1, v1); await press(1, 'Подтвердить'); }
  for (const [f, btn] of [['voice_book2.ogg', 'Подтвердить'], ['voice_stock.ogg', null], ['voice_money.ogg', 'Записать']]) {
    const vf = path.join(dir, f); if (!fs.existsSync(vf)) continue;
    await voice(1, vf); if (btn) await press(1, btn);
  }
  console.log('\n=== 2. Запись текстом ===');
  await say(1, 'на 23 декабря на 9 утра запиши Ford Focus на замену масла, полтора часа, клиент Иван +7 978 111-22-33');
  await press(1, 'Другой пост'); await press(1, 'Пост 2');
  await press(1, 'Подтвердить');
  console.log('\n=== 3. Пересечение: на завтра пост 1 занят 10:00-12:00 ===');
  await say(1, 'завтра в 10:30 запиши Toyota Camry на диагностику подвески, час, пост 1, клиент Олег 89781234567');
  await press(1, ' в ');
  await press(1, 'Подтвердить');
  console.log('\n=== 4. Не хватает данных -> уточнение ===');
  await say(1, 'запиши Kia Rio на ТО в пятницу');
  await say(1, 'в 14:00, клиент Мария');
  await press(1, 'Подтвердить');
  console.log('\n=== 5. Расписание ===');
  await say(1, 'Что у меня завтра?');
  await say(1, 'запись на пост 2 на неделю');
  console.log('\n=== 6. Склад ===');
  await say(1, 'есть фильтр MANN W 712/75?');
  await say(1, 'приход: 10 фильтров MANN W 712/75 по 450 рублей от поставщика АвтоЛидер и 4 колодки TRW GDB1330 по 2500');
  await press(1, 'Оприходовать');
  await say(1, 'есть фильтр W 712/75?');
  console.log('\n=== 7. Деньги ===');
  await say(1, 'расход 5000 аренда');
  await press(1, 'Записать');
  await say(1, 'приход 3500 Иванов за ТО');
  await press(1, 'Записать');
  await say(1, 'кто нам должен');
  await say(1, 'баланс');
  console.log('\n=== 8. Сводка и автопилот ===');
  await say(1, 'сводка');
  await say(1, '/auto');
  await say(1, 'включи напоминания');
  await say(1, '/auto сводка 08:00');
  console.log('\n=== 9. Мастер (пост 2): только свой пост, без денег ===');
  await say(2, '222222');
  await say(2, 'что у меня завтра?');
  await say(2, 'расход 100 на кофе');
  await say(2, 'кто нам должен');
  await say(2, 'есть фильтр OC 90?');
})().catch(e => { console.error('TEST FAIL', e); process.exit(1); });
