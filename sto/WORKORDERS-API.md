# ALPARTA STO · Work orders, standard hours, payroll — API (module `sto/wo`)

Version 1.0. Code: `sto/wo/`. Tables `sto_wo_*` (every row has a `tenant_id`). Stable contract: the fields and routes below are never renamed; new ones are only added.

Using it from other modules (in `mount(app, ctx)` or lazily):
```js
const wo = (ctx.api && ctx.api.wo) || require('../wo').api;   // the first argument of every function is tenantId
wo.createOrder(t, {...});
```
All functions are synchronous and return `{ok:true,...}` or `{ok:false, code, error}` (codes: `not_found, locked, no_client, no_car, no_works, pending, too_early, bad_amount, overpay, acc_failed, forbidden ...`). Error messages are user-facing text (Russian UI) and are suitable for display.

## Work order statuses
`request` Request → `accepted` Intake → `diagnostics` Diagnostics → `approval` Approval → `in_work` In work → `ready` Ready → `issued` Issued; plus `cancelled`.
- `issued` is final: an act is created in accounting (`acc.createAct`: revenue Dr62 Cr90.1.1/90.1.2, cost of sales Dr90.2 Cr41, parts written off stock via `parts.writeOff`). After issue the work order is no longer editable (only payments).
- Work/part lines have an `approval` field: `approved` (agreed, counted in the total) | `draft` (proposed, not yet sent to the client) | `pending` (sent to the client via link) | `rejected`.
  In statuses `request/accepted` new lines are `approved` immediately; later they are `draft` (client consent required), or explicitly `approval:'approved'`.

## JS API (`ctx.api.wo`)
Reference data and rates
- `searchNorms(t,{q,grp,make,model,carClass,limit})` → array of `{id,grp,name,baseHours,hours,rate,price,approx,source}` (hours/price already recalculated for the car class).
- `calcWork(t,{normId,make,model,carClass})` → `{ok,normId,name,hours,rate,price,approx,carClass}`.
- `catalog(t)` → `{groups,classes,classK,rates}`; `rateFor(t,grp,carClass)` → `{rate}`; `carClassOf(make,model)` → `econ|mid|premium|suv|lcv`.

Work orders
- `createOrder(t,{clientName,clientPhone,make,model,year,plate,vin,mileage,complaint,mechanicId,postId,bookingId,status,discountPct,works:[{normId|name,hours,rate,price,mechanicId,approval}],parts:[{name,article,brand,qty,price,cost,itemId,source,approval}]}, user?)` → `{ok,id,order}`.
  A client (name or phone) and a car (make/model/plate) are required. `bookingId` (CRM) pulls in the client, car, service and mechanic.
- `createFromBooking(t, bookingId, extra?)` — the same, from a CRM booking.
- `getOrder(t,id)` → work order object: `{id,number,status,statusRu,clientName,clientPhone,make,model,year,plate,vin,mileage,carClass,complaint,diagnosis,comment,mechanicId,mechanicName,discountPct,totalWorks,totalParts,total,paid,due,payStatus,pendingCount,hoursTotal,actId,actNumber,actUrl,pdfUrl,works[],parts[],payments[],history[],signatures[],approvals[],next[]}`.
  `works[]`: `{id,normId,grp,name,hours,rate,price,mechanicId,approval,done,factMin,extra}`; `parts[]`: `{id,itemId,article,brand,name,qty,price,cost,sum,source,approval}` (`source`: `stock`|`order`|`client`|`other`).
- `listOrders(t,{status:'in_work,ready',active:1,mechanicId,plate,q,unpaid:1,from,to,limit,offset})` → `{ok,total,orders[]}`; `summary(t,from?,to?)` → revenue/debts/counters by status.
- `updateOrder(t,id,{clientName,clientPhone,make,model,year,plate,vin,mileage,carClass,complaint,diagnosis,comment,mechanicId,postId,discountPct})`.
- `addWork(t,id,{normId?,name?,hours?,rate?,price?,mechanicId?,approval?,note?})`, `updateWork(t,id,workId,{...,done,factMin})`, `deleteWork(t,id,workId)`.
- `addPart(t,id,{name,article,brand,qty,price,cost,itemId,source,supplier,supplierOrderId,approval})`, `updatePart`, `deletePart`.
  For stock/price comparison (the parts module): pass `itemId` and/or `article`+`brand` — on issue, `acc.createAct` (via the loader link) will write off the stock balance by these fields. A part ordered from a supplier: `source:'order'`, `supplier`, `supplierOrderId`; after it arrives in stock, the write-off works by article number.
- `setStatus(t,id,status,user?,{force?,note?,date?})`. Issuing requires: at least "In work", no unapproved lines (or `force`), total > 0.
- `requestApproval(t,id,{message?,ttlHours?},user?,baseUrl?)` → `{ok,url,token,clientText}`: all `draft` lines become `pending`, link `/sto/wo/a/<token>` (72 h). In the browser the client selects items and signs with a finger; lines become `approved/rejected`, status `approval` → `in_work`, and `ctx.notify` notifies the owner.
- `addPayment(t,id,{method:'cash'|'card'|'bank',amount,date?,comment?})`: before issue it is an advance (posting "Client advance", Dr50/51/57 Cr62); after issue it is payment of the act (Dr cash Cr62, linked via `doc_type=act`). Overpaying after issue is not allowed. `deletePayment(t,id,paymentId)` — storno (reversal).
- `addSignature(t,id,{kind:'intake'|'approval'|'issue',png:'data:image/png;base64,…',name})`.
- `vehicleHistory(t,{plate|vin|carId|orderId})` → `{visits,spent,lastMileage,lastVisit,orders[{...,works[],parts[]}]}`; `vehicles(t,q)` — list of cars from work orders.

Payroll and the mechanic's personal report (mechanic id = `sto_crm_masters.id`)
- `masterByUser(t, userId)` → mechanic by account login (`req.sto.userId`).
- `mechanicJobs(t, masterId)` → the mechanic's active work orders.
- `mechanicReport(t, masterId, {from,to})` → `{scheme, totals:{orders,hours,worksBase,earnWorks,salary,bonus,fine,estimate}, balance:{accruedInStatements,paidTotal,owed}, works[], adjustments[], currentOrders[], payouts[]}` — for the mechanic app.
- `listSchemes`, `saveScheme(t,{masterId,kind,percent,partsPercent,hourlyRate,salary})`; `kind`: `percent | hourly | salary | salary_percent | salary_hourly`.
- `addAdjustment(t,{masterId,kind:'bonus'|'fine',amount,date,comment})`.
- `payrollPreview(t,from,to)`, `createStatement(t,{from,to,force?})`, `approveStatement(t,id)` (posting Dr26.5 Cr70), `addPayout(t,{masterId,statementId?,amount,method,date})` (posting Dr70 Cr50/51/57), `getStatement`, `listStatements`.

## HTTP (`/sto/api/wo/…`, requires a service-station account login; JSON; responses `{ok:…}`)
Roles: `owner/admin` — everything; `master` — only their own work orders (where they are the lead or a line assignee); can change status to diagnostics/in_work/ready, mark jobs `done/factMin`, propose extra work/parts (always as `draft`), request approval, sign, and view their own report. Money, rates and payroll are not available to them.

| Method and path | What it does |
|---|---|
| GET `/bootstrap` | reference data for the UI: statuses, rates, mechanics, role |
| GET `/norms?q=&grp=&make=&model=` · POST `/norms` · DELETE `/norms/:id` | work reference |
| GET `/norms/calc?normId=&make=&model=` | hours and price for a car |
| GET/POST `/rates`, DELETE `/rates/:id`, POST `/class-k` | standard-hour rate, class coefficients |
| GET `/orders?status=&q=&mechanicId=&active=1` · POST `/orders` | list, create |
| GET/PUT `/orders/:id` | card, edit header |
| POST `/orders/:id/status` `{status,force?,note?}` | change status |
| POST `/orders/:id/works` · PUT/DELETE `/orders/:id/works/:wid` | works |
| POST `/orders/:id/parts` · PUT/DELETE `/orders/:id/parts/:pid` | parts |
| GET `/parts/search?q=` | stock/price-comparison search via `parts.searchStock` |
| POST `/orders/:id/approval` | approval link for the client |
| POST `/orders/:id/payments` · DELETE `/orders/:id/payments/:pid` | payment |
| POST `/orders/:id/signature` `{kind,png,name}` · GET `/orders/:id/signature/:sid` | signature |
| GET `/orders/:id/pdf` (`?type=act` — act) | PDF of the work order / act of completed work with signature |
| GET `/vehicles/history?plate=&vin=` · GET `/vehicles?q=` | vehicle history |
| GET `/me/report?from=&to=` · GET `/me/jobs` | mechanic's personal report and jobs (for owner — `&masterId=`) |
| GET/POST `/payroll/schemes`, `/payroll/adjustments`, GET `/payroll/preview?from=&to=`, GET/POST `/payroll/statements`, POST `/payroll/statements/:id/approve`, GET `/payroll/statements/:id/pdf`, GET/POST `/payroll/payouts` | payroll |
| GET `/summary` | summary |

Public, no login (via a random link): page `/sto/wo/a/:token`, JSON `GET/POST /sto/api/wo-public/a/:token` (`{approveWorks:[ids],approveParts:[ids],comment,png,name}`).
Account page: `/sto/wo/`.

## How the module interacts with others
- **crm**: takes mechanics from `sto_crm_masters`; `createOrder({bookingId})` pulls in the booking; on `in_work/ready/issued` it sets the booking status (`crm.updateBookingStatus`).
- **parts**: `GET /parts/search` and the `itemId/article` fields in parts; stock write-off goes through `acc.createAct` (loader link → `parts.writeOff`).
- **acc**: the accounting module was extended with `api.ledgerPost`, `ledgerStorno`, `accounts`, `getAct`, `deleteOperation`. Payroll postings: accrual Dr26.5 Cr70 (`doc_type=wo_payroll`), payout Dr70 Cr50/51/57 (`doc_type=wo_payout`), storno via `ledgerStorno`.
- **bot / mechanic app**: `mechanicJobs`, `mechanicReport`, `setStatus`, `addWork`, `requestApproval`, `addSignature`.

## Standard hours: how they are calculated
The base reference holds **approximate** standard hours for a typical passenger car (marked "guideline", not factory norms). For a make/model: a car-class coefficient (`econ 1.0, mid 1.1, premium 1.35, suv 1.25, lcv 1.25`, editable under "Rates") or an exact norm — a reference row with `make/model` filled in and the same job name. Job price = hours × standard-hour rate; the rate is chosen by job group and car class (the most specific row wins); a line's price can always be set manually.

## Full work order editing, custom fields, VIN/body number, vehicle history
- PUT /api/wo/orders/:id — any fields (client, phone, car, VIN/body number, engine, body, gearbox, mileage, diagnosis, comment, mechanic, discount, fields:{<field id>:value}, reason). Every change is written to the `sto_wo_changes` log (before, after, who, reason). Issued/cancelled: discount, totals, lines and payments are locked; everything else requires a `reason` (otherwise code=reason).
- PUT /orders/:id/works/:wid and /parts/:pid — edit any line field (hours/price/mechanic/name/quantity/article...), logged; a job already in a payroll statement has hours/price/mechanic locked; the part source "stock/order" does not change (the reservation is recreated when quantity/price changes).
- GET/POST /fields, POST /fields/order, POST /fields/std, DELETE /fields/:id (archive), POST /fields/:id/restore — custom fields (text/textarea/number/date/list), required flag, order; standard fields can be hidden/made required. Required fields are checked on creation and before issue.
- GET /vin/decode?vin= — VIN (17 characters) or body number (GRX130-1234567): make, model, year, engine, body, gearbox, variants. Sources: local VIN datasets, an external catalog source, and a public VIN API as a fallback. If not found in any source — ok:false, code=not_found.
- GET /vehicles/lookup?vin=&plate= — car + owner + work order history (works, parts, mileage); GET /clients/search?q= — clients with their cars.
- Tests: `node wo/test/dbserver.js 3962` (DB copy) and `node wo/test/edit.js 3962`.
