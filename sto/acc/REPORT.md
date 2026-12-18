# ACC - simple accounting for auto shops

Module: `sto/acc/index.js` (`{ name:'acc', mount, api }`). Pages: `/sto/acc/` (cabinet, shop owner/admin; masters get 403), `/admin/sto/acc` (admin: cabinets with data, demo loading). JSON: `/sto/api/acc/...`.
Works standalone (can be sold separately): stock and CRM are stubs/bridges.

## Five functions
1. Money: income/expense, accounts (cash/bank/card, opening balances), categories, counterparty, comment, date, filters, Excel.
2. Settlements: clients (debt by acts) and suppliers (debt by receipt invoices), one-click payment, reconciliation act for a period (PDF + Excel + preview).
3. Work completion acts and payment invoices: works + parts (from stock), shop and client details, numbering A-YYYY-NNNN / S-YYYY-NNNN, PDF, invoice from an act, act payment.
4. Goods: receipt from a supplier = debt + stock balance; stock search. If the parts module is not in ctx, balances live in the stub `sto_acc_stock`.
5. Reports: income/expenses/profit, revenue of works and parts by acts, categories, daily chart, who owes us / whom we owe, Excel for the accountant (6 sheets).
Tax reporting and e-document exchange are not implemented. VAT: "no VAT" or 20% (settings).

## api for other modules (per SPEC)
`api.addOperation(t,{type,amount,counterparty,category,comment,date,account?})`, `api.balance(t)`, `api.settlements(t)`, `api.createAct(t,{bookingId?,client,works,parts})` -> `{id,number,total,url}`; plus `api.onPartsIncome(t,{supplier,number,date,items,paid?})` (called by parts on receipt: a supplier debt is created, parts keeps the stock) and `api.seedDemo(t)`.

## What is needed from CORE / others
- Mount: `require('./sto/acc').mount(app, ctx)`; requires ctx.db (better-sqlite3), ctx.requireSto (req.sto.tenantId/role), ctx.requireAdmin, ctx.base. Express 5 (no regex in paths).
- Bridges to neighbours are looked up in `ctx.modules.parts.api` / `ctx.api.parts` (and crm). TODO: CORE - how neighbour apis are exposed; CRM - `getBooking(t,id)` is needed (not in SPEC; currently the "pick a booking" button uses `crm.api.listBookings`).
- parts.api: searchStock(t,q) and addIncome are needed (in SPEC); write-off on an act is a TODO (parts.api.writeOff), for now only the stub is decreased.
- The "Accounting" menu button is added by CORE.
- Tables: sto_acc_settings/accounts/categories/counterparties/ops/acts/supplies/stock, all with tenant_id, migration in schema.js on mount.

## Demo and testing
Demo shop: fictional details, 8 acts + invoice, 4 goods receipts, ~25 operations; marked demo; the "Delete demo data" button is in settings. Test server: `node test-server.js 3987` (stub ctx, DB out/test.db; master role - header x-role: master).

## Rollback
Remove the mount in server.js (done by core); the sto_acc_* tables may stay.

## DOUBLE ENTRY
Files: `ledger.js` (chart of accounts, postings, storno, trial balance/card/analysis/balance sheet/P&L/settlements 60-62, verify), `schema.js` (tables `sto_acc_coa`, `sto_acc_entries` + columns posted/opening_posted/gl, triggers forbidding DELETE/UPDATE of postings), `service.js` (operations, acts, invoices are posted automatically; deletion = red storno), `test-ledger.js` (21 tests, `node test-ledger.js`), client: "Postings" and "Trial balance" sections.
- Chart of accounts (configurable in "Postings -> Chart of accounts", categories are bound to accounts): 50, 51, 57, 41, 60, 62, 68.1, 68.2, 70, 76, 80, 84, 99, 90.1.1, 90.1.2, 90.2, 91.1, 91.2, 44.1, 26.1/2/3/5/6/9.
- Postings: income Dr 50/51/57 Cr 62|90.1.x|80|91.1; expense Dr 26.x|44.1|60 Cr 50/51/57 (payroll and taxes: accrual + payout via 70 / 68.1); goods receipt Dr 41 Cr 60; act Dr 62 Cr 90.1.1/90.1.2 (+Cr 68.2 with VAT) and Dr 90.2 Cr 41 at purchase price; account opening balance Dr cash Cr 80; a payment invoice makes no postings.
- Storno: postings are never deleted or edited (DB triggers); deleting a document = the same postings with a minus sign (original date). Manual postings (accountant) are reversed by storno as well.
- Migration: on mount all documents with posted=0 are posted (idempotent). Reconciliation `/sto/api/acc/ledger/verify` (and the "Postings -> Reconciliation" tab): account balances, income/expense, accrued by acts, supplies, 60/62 by counterparties - all matched the old calculations.
- Simple mode also computes cash balances and settlements from postings (the old formulas remain as a reference in verify).
- API: /coa, /categories/gl, /ops/preview, /entries (GET/POST), /entries/:id/storno, /ledger/{osv,card,analysis,balance,pnl,settle,verify}, all with .xlsx, /ledger/pack.xlsx (all sheets for the accountant).
- Limitations: period closing (99/84) is not implemented, the balance sheet shows the result as a single line; simplified-tax calculation is not implemented; cost is based on the last receipt price.
