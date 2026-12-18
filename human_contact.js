// "Live human" rule for all channels where the AI talks to stores.
// If the other side asks for a live person, asks who is behind the service / who really does the work, whom to talk to
// or negotiate with, does not want to talk to a bot/AI, or asks whether this is a bot, we answer honestly, briefly and
// politely. We do not pretend to be a human, do not argue, and do not sell in that message.
// Used by: the e-mail outreach reply module and the MAX outreach module.

const CONTACTS = {
  name: process.env.CONTACT_NAME || '',
  tg: process.env.CONTACT_TG || '',
  tgUrl: process.env.CONTACT_TG_URL || '',
  email: 'info@alparta.ru',
  phone: process.env.CONTACT_PHONE || '',
  phoneTg: process.env.CONTACT_TG_URL || '',
  maxUrl: process.env.CONTACT_MAX_URL || '',
  site: 'alparta.ru',
};

// (\b does not work with Cyrillic in JS, so word boundaries use [^а-яё])
const ASK = new RegExp([
  'жив(ой|ого|ым|ому)\\s+(человек|людь|менеджер|сотрудник)',
  'с\\s+(живым|реальным|настоящим)\\s+',
  'реальн(ый|ого|ым)\\s+(человек|людь)',
  'настоящ(ий|его|им)\\s+(человек)',
  '(не|без)\\s+(хочу|буду|желаю|собираюсь|люблю)[^.?!]{0,30}(бот|робот|нейросет|ии|ai|искусствен|автоответ|машин)',
  '(вы|ты|это)\\s*[-—,]?\\s*(бот|робот|нейросеть|ии|ai|автоответчик|chatgpt|gpt)\\s*[?)]',
  '(вы|ты|это)\\s+(не\\s+)?(бот|робот|нейросеть|автоответчик)([^а-яё]|$)',
  'бот\\s+(или|ли)\\s',
  '(с\\s+кем|кому)\\s+(можно\\s+|могу\\s+|мне\\s+)?(поговорить|обсудить|договорить|связаться|созвониться|написать|пообщаться)',
  'кто\\s+(стоит\\s+)?за\\s+(этим|вами|сервисом|проектом|alparta|альпарт)',
  'кто\\s+(реально|на\\s+самом\\s+деле|конкретно)\\s+(делает|стоит|занимается|разрабатывает|отвечает)',
  'кто\\s+(вы|ты)\\s+(такие|такой)',
  'дайте\\s+(контакт|номер|телефон)\\s+(человека|руководител|директор|менеджер)',
  'руководител[а-яё]*\\s+(контакт|номер|телефон)|контакт[а-яё]*\\s+(руководител|человека|директор)',
  '(real|live|actual)\\s+(person|human)', 'are\\s+you\\s+(a\\s+)?(bot|robot|ai|human)', "(don'?t|do\\s+not)\\s+want\\s+to\\s+talk\\s+to\\s+(a\\s+)?(bot|robot|ai|machine)",
  'who\\s+(is\\s+)?(behind|runs|owns|makes)', 'talk\\s+to\\s+(a\\s+)?(human|person|someone|manager)',
].join('|'), 'i');

const asks = text => ASK.test(String(text || ''));

// Policy: do not refer clients to a specific person and do not give personal contacts instead of an answer; technical questions are handled by the team (support queue).
const PROMPT_RULE = `ПРАВИЛО «ЖИВОЙ ЧЕЛОВЕК» (важнее остальных правил):
Если собеседник спрашивает, бот ли это или ИИ, просит живого человека, менеджера, руководителя, или не хочет общаться с ботом, — ответь честно и коротко: на вопросы отвечает ИИ-помощник команды ALPARTA, технические вещи (подбор, VIN, склад, цены, подключение) разбирает команда, ответ придёт сюда же. Если в переписке есть нерешённый вопрос или жалоба — скажи, что его уже разбирают и ответим здесь по существу.
НЕ отсылай к конкретному человеку, НЕ давай личные контакты (Telegram, телефон) и не проси писать кому-то ещё. Если собеседник прямо просит телефон или почту компании — можно дать служебные: ${CONTACTS.phone ? CONTACTS.phone + ', ' : ''}${CONTACTS.email}.
Никогда не выдавай себя за человека и не утверждай, что пишет сам человек. В этом сообщении не спорь, не уговаривай, ничего не продавай. 1–3 коротких предложения, деловой тон, на «вы», на языке собеседника. Если в переписке уже обещали месяц (30 дней) — не противоречь этому.
Пример по-русски (перефразируй): «Честно: на вопросы отвечает ИИ-помощник команды ALPARTA. Технические вещи разбирает команда — ваш вопрос уже в работе, результат напишем здесь.»`;

// fallback text if the model did not answer
const fallback = (lang = 'ru') => lang === 'en'
  ? 'To be honest, questions here are answered by the ALPARTA team AI assistant. Technical issues are handled by our team: your question is already being looked into, and we will reply here with the result.'
  : 'Честно: на вопросы отвечает ИИ-помощник команды ALPARTA. Технические вещи разбирает наша команда — ваш вопрос уже в работе, результат напишем здесь.';

// the reply is acceptable: it honestly names the AI/assistant and does not refer to a person or personal contacts
const hasContact = text => /(ИИ|помощник|assistant|AI)/i.test(String(text || '')) && !/напишите\s+Алексе|Алексе[юя]\s+Зар|с\s+Алексеем/i.test(String(text || '')) && !(CONTACTS.tg && String(text || '').includes(CONTACTS.tg.replace('@', '')));

// the user writes in Latin without Cyrillic but the reply is in Russian: replace it with the English fallback
const wrongLang = (inText, outText) => !/[а-яё]/i.test(String(inText || '')) && /[a-z]{3}/i.test(String(inText || '')) && /[а-яё]/i.test(String(outText || ''));

module.exports = { CONTACTS, ASK, asks, PROMPT_RULE, fallback, hasContact, wrongLang };
