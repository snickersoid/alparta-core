# Architecture

## Overview

`alparta-core` is a monolithic Express application. `server.js` creates the Express app and the main SQLite database (`data/alparta.db`, `better-sqlite3`), then mounts feature modules. Every module is a plain CommonJS file that exports a function receiving the app and a dependency object, for example:

```js
require('./prices')(app, { db, layout, requireUser, requireAdmin, esc, mail });
```

Shared helpers (HTML `layout`, `esc`, `requireUser`, `requireAdmin`, `tgNotify`, `mail`, `BASE_URL`, `SECRET`) are passed explicitly; there is no global container. There is no build step: pages are server-rendered HTML strings.

## Request flow

1. Express middleware: canonical host redirect, cookies, optional analytics snippet injection, language detection (`i18n.js`).
2. Public routes: landing, tariffs, news, partners, `/data`, the SEO catalog (`/zapchasti`, `/stati`), legal pages.
3. Authenticated routes: the customer account `/lk/*` (`lk.js` and feature modules), the admin panel `/admin/*` (guarded by `ADMIN_EMAILS`).
4. API routes for the widget, the browser extension, payment webhooks and bots.
5. A 404 handler; `seo_articles.js` is mounted last so top-level landing slugs do not shadow service routes.

## Main modules

- **Account and billing**: `lk.js` (dashboard, onboarding, billing), `pay.js` + `yookassa.js` (online payments), `payg.js`/`payg_cfg.js` (prepaid balance charged per consultant dialog), `invoices.js` (PDF invoices with payment QR), `trials.js` (trial periods), `billing_ctl.js` (plan switching and reminders), `requisites.js` (legal entity details from environment variables).
- **AI consultant**: `selfwidget.js` (self-service connection), `widget_builder.js` (widget appearance), `livetab.js` (dialogs), `antibot_card.js`, `human_contact.js`, integrations `abcp.js`, `abcp_autoconnect.js`, `b24bridge.js`.
- **Price tools**: `procenka.js` (bulk price check), `prices.js` (price monitoring), `cenoskop_api.js` (browser extension history intake).
- **Growth and content**: `partners*.js` (referral program), `ads.js`, `metrics.js`, `news.js`, `seo*.js` (an LLM-assisted pipeline that builds part pages, with uniqueness and watermark checks), `mail.js` (branded service e-mails with unsubscribe links).
- **Localization**: `i18n.js` translates server-rendered HTML through a dictionary (`i18n_en.json`) and caches the translated pages.
- **Notifications**: owner notifications go to Telegram (`tgNotify`, de-duplicated and debounced); e-mail goes through an SMTP relay service (`MAIL_RELAY_URL`).

## ALPARTA for service stations (`sto/`)

`sto/loader.js` loads sub-modules, each with the contract `{ name, mount(app, ctx), api }`, so modules call each other through `ctx.api` rather than by direct imports:

`core` (tenants, staff, login) - `crm` (posts, services, bookings) - `book` (online booking, reminders) - `wo` (work orders, standard hours, payroll; see `WORKORDERS-API.md`) - `parts` (warehouse, suppliers, orders) - `cat` (goods and works catalogs) - `acc` (simple accounting) - `cams` (camera streams) - `bot` (Telegram management bot) - `assist` (AI assistant and lead list) - `team` (mechanic app) - `landing` and `beta` (marketing pages).

Every table is namespaced `sto_<module>_*` and carries a `tenant_id`. With an empty database the loader seeds demo data for a fictional shop.

## Closed modules

Modules that depend on private data sources or infrastructure are replaced by stubs in `closed/` (see `closed/README.md`). A stub keeps the same function signature and registers no routes, so the rest of the application is unaffected.

## Data and secrets

SQLite files, uploaded files and the session secret live in `data/` (git-ignored). External services (mail relay, YooKassa, Telegram, LLM providers, the parts data API) are configured only through environment variables; with empty values the matching feature is disabled and the server logs a notice.
