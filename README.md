# alparta-core

The core server of [ALPARTA](https://alparta.ru): services for auto parts stores and service stations (STO).

It is a single Node.js (Express 5) application with an SQLite database that provides:

- the public website (landing pages, tariffs, news, partner program, SEO catalog pages) in Russian and English;
- the customer account: registration, requests, invoices, online payments (YooKassa), a "pay as you go" balance;
- an AI parts consultant for store websites: embeddable widget, widget builder, dialogs, price check ("procenka"), price monitoring;
- integrations with ABCP-based shops, Bitrix24 Open Channels and Telegram;
- the admin panel: requests, users, outreach, promotion, product metrics, mail, notifications;
- **ALPARTA for service stations** (`sto/`): a set of modules for auto repair shops (CRM and booking, work orders and payroll, parts warehouse, simple accounting, cameras, a Telegram management bot, an AI assistant, a team app).

## Quick start

Requirements: Node.js 20+ (tested on 24), a C++ toolchain is not needed (`better-sqlite3` ships prebuilt binaries for common platforms).

```bash
npm install
cp .env.example .env     # every value is optional; empty values disable the matching feature
node server.js           # listens on PORT (default 3255)
```

The server creates `data/` (SQLite databases, a random session secret) on first start. With an empty database and the placeholders from `.env.example` it starts, serves the public pages and the account area, and creates demo data for the `sto/` modules. In production it is run under pm2 (`ecosystem.config.cjs`).

Configuration is read from environment variables; see `.env.example` for the list. Secrets, databases, logs, customer and personal data are never part of this repository.

## Repository layout

| Path | Contents |
|---|---|
| `server.js` | application entry point: wiring of all modules, routes, middleware |
| `catalog.js`, `landing.js`, `tariffs_page.js`, `news.js`, `version.js` | products and plans, home page, tariffs, news and changelog |
| `lk.js`, `pay.js`, `payg.js`, `invoices.js`, `yookassa.js` | customer account, payments, balance, invoices |
| `selfwidget.js`, `widget_builder.js`, `procenka.js`, `prices.js` | AI consultant widget and price tools |
| `seo*.js` | SEO catalog pipeline and public parts pages |
| `i18n.js`, `i18n_en.json` | Russian/English switching and the translation dictionary |
| `sto/` | modules of ALPARTA for service stations (see `sto/WORKORDERS-API.md`) |
| `public/` | static files served at the site root (logo marks); add your own fonts and assets here |
| `closed/` | stand-ins for modules that are not open-sourced (see `closed/README.md`) |
| `docs/ARCHITECTURE.md` | architecture overview |

## What is not included

- data: databases, parts catalogs and price data, exports;
- keys, tokens, accounts, bank and customer information;
- a few private modules (site analytics, bank reconciliation, the full ALPARTA Data cabinet, some internal admin tabs). They are replaced with empty stubs in `closed/` that keep the server startup contract, so the open build runs without them.

The user interface text is mostly Russian (the product targets the Russian-speaking market); English is available through `i18n_en.json`.

## License

MIT, see [LICENSE](LICENSE).
