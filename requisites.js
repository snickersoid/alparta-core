// Legal entity details of ALPARTA: the single source for offers, footer, the /requisites page, invoices and the account area.
// All values come from environment variables (empty by default); nothing personal is stored in the repository.
const E = k => process.env[k] || '';
const REQ = {
  full: E('REQ_FULL'),
  short: E('REQ_SHORT'),
  shortEn: E('REQ_SHORT_EN'),
  fio: E('REQ_FIO'),
  inn: E('REQ_INN'),
  ogrnip: E('REQ_OGRNIP'),
  address: E('REQ_ADDRESS'),
  phone: E('REQ_PHONE'),
  email: E('REQ_EMAIL'),
  rs: E('REQ_RS'),
  bik: E('REQ_BIK'),
  ks: E('REQ_KS'),
  bank: E('REQ_BANK'),
  site: 'alparta.ru',
  support: 'info@alparta.ru',
  vat: 'без НДС',   // simplified tax system, VAT is not charged
};
// line for the site footer
REQ.footerLine = `${REQ.short}, ИНН ${REQ.inn}, ОГРНИП ${REQ.ogrnip}`;
REQ.footerLineEn = `${REQ.shortEn}, INN ${REQ.inn}, OGRNIP ${REQ.ogrnip}`;
// rows of the details table: [label, value]
REQ.rows = () => [
  ['Полное наименование', REQ.full],
  ['ИНН', REQ.inn],
  ['ОГРНИП', REQ.ogrnip],
  ['Юридический адрес', REQ.address],
  ['Расчётный счёт', REQ.rs],
  ['Банк', REQ.bank],
  ['БИК', REQ.bik],
  ['Корреспондентский счёт', REQ.ks],
  ['Телефон', REQ.phone],
  ['Электронная почта', REQ.email],
  ['Налогообложение', 'НДС не облагается'],
];
// single line for offers
REQ.inline = () => `${REQ.full}, ИНН ${REQ.inn}, ОГРНИП ${REQ.ogrnip}, адрес: ${REQ.address}`;
module.exports = REQ;
