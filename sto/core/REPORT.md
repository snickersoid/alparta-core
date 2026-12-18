# CORE - ALPARTA for auto shops (STO)

Wiring: `sto/loader.js` (one line in server.js before the 404 handler; rollback - remove that line and restart the process).
Platform administrators with the "STO" tab: set via env `STO_ADMINS` (comma-separated logins). Disable a module: `sto/disabled.json {"crm":true}`.
Pages: `/admin/sto` (cabinets), `/admin/sto/t/<id>`, `/admin/sto/as/<id>` (open as owner), `/sto/login` (code/link), `/sto/app/` (cabinet), `/sto/app/staff`, `/sto/bot/` (bot binding code).
Tables: sto_core_tenants/staff/logins/botcodes. core.api: getTenant, listStaff, findTenantByTelegram, issueLogin, issueBotCode, redeemBotCode, createTenant, addStaff, syncCrm.
Glue in the loader: parts receipt -> acc.onPartsIncome; acc act -> parts.writeOff; parts.lowStock (shim); sync of staff-masters with sto_crm_masters; demo data of all modules in the demo shop.
