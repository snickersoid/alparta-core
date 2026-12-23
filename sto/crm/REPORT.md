# CRM module report

## Staff auto-sync

Core staff (`core.listStaff`) is mirrored into CRM masters (`sto_crm_masters`).

- Source: `staff-sync.js` reads tenant staff through `core.listStaff`, with a table fallback when core is not mounted.
- Roles: `master` becomes a CRM master with the position label `Mechanic`; `owner` and `staff` are not masters. Labels can be overridden per tenant with the `staff_role_posts` setting (JSON).
- Sync: insert and update only, never delete. A hand-made master with the same name and no user is linked instead of duplicated. Existing speciality and phone are kept; empty ones are filled. Inactive staff deactivate the master (flag only).
- Dry run: `crm.api.planStaffSync(tenantId)` or `crm.api.syncStaff(tenantId, { dry: true })` return the plan without writing.
- Background job: off by default. Set `STO_STAFF_SYNC=1` (optional `STO_STAFF_SYNC_MS`, default 60000) and restart; unset the flag and restart to roll back. Only tenants whose staff changed are processed.
- Tests: `node test/staff-sync.js`.
