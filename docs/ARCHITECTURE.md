# Architecture notes

This document explains how the pieces of alparta-core fit together. For setup and the file map see the [README](../README.md).

## Process model

alparta-core is one Node.js process (Express 5, SQLite through `better-sqlite3`). `server.js` creates the app, loads configuration from environment variables, registers feature modules from the repository root, and finally mounts the service-station modules (`sto/`) before the 404 handler. Most root files export a function that receives the app and the shared helpers and adds its own routes, so a feature can be read in isolation.

## Request flow

1. Static assets and the public pages are served first (landing, tariffs, news, SEO catalog pages).
2. Language is resolved by `i18n.js`; English strings come from `i18n_en.json`.
3. Account routes (`lk.js`, `pay.js`, `invoices.js`) use signed session cookies. The session secret is generated on first start and stored under `data/`.
4. Admin routes are limited to e-mail addresses listed in `ADMIN_EMAILS`.
5. JSON APIs of the service-station modules live under `/sto/api/<module>/...`.

## Service-station modules (`sto/`)

`sto/loader.js` is the only place that knows the module list and their load order (`core`, `crm`, `parts`, `acc`, `wo`, `cat`, `book`, `bot`, `assist`, `team`, `cams`, `landing`, `beta`). Its job is isolation:

- every module is loaded inside its own try/catch, so a broken module is recorded in the status table instead of taking the application down;
- a module can be disabled with `sto/disabled.json` (`{"crm": true}`) or `STO_DISABLE=crm,bot`;
- `sto/core` builds the shared context (`ctx`): the database handle, tenant and admin middleware, and a notification helper.

A module exports `{ name, mount(app, ctx), api }`. `mount` registers routes and creates its tables; `api` is the set of functions other modules may call (for example the bot calls `crm.api.createBooking`). Rules that keep modules independent:

- tables are prefixed with the module name (`sto_crm_*`, `sto_parts_*`, ...);
- every row carries a `tenant_id`, and queries always filter by the tenant from the session;
- schema changes are `CREATE TABLE IF NOT EXISTS` statements run from `mount`.

Cross-module links are wired in the loader through small hooks: receiving a supplier order in `parts` posts a receipt and a supplier debt in `acc`, and a completed work order writes parts off the stock.

## Data

SQLite files live in `data/` and are never committed. There is no external database requirement; heavier read-only catalogs are reached through HTTP APIs configured in the environment.

## Integrations

| Integration | Where | Notes |
| --- | --- | --- |
| YooKassa | `yookassa.js`, `pay.js` | payments and webhooks |
| ABCP shops | `abcp*.js` | per-shop connection checked on widget install |
| Bitrix24 | `b24bridge.js` | Open Channels bridge |
| Telegram | `sto/bot`, notifications | management bot and owner notices |
| LLM providers | assistant and consultant modules | provider chain set by `LLM_CHAIN`, with fallback between providers |

## Closed-source stand-ins

`closed/` contains placeholders for modules that are not published. They keep the application bootable without those modules; see `closed/README.md`.
